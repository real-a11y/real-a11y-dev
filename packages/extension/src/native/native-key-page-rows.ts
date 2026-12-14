/**
 * Numbering a native read's rows by the page's own walk (`pageKey`), moved out
 * of `native-core.ts`: {@link keyPageRows} matches each document the debugger
 * read to the frame whose content script numbered the same elements. The
 * matching is the original's step for step, split into small helpers that
 * share one {@link Matching} record. `frameByMark` spends `given`, and
 * `matchDocuments` reads `frameOf` while it fills it, so keep their order.
 */

import { isConnectionLost } from "./connection-lost.js";
import type { EnrichedNativeNode } from "./native-core-types.js";
import { applyPageKeys, numberDocuments } from "./native-page-key-numbering.js";
import type { NumberedDocument, ReadSession } from "./native-read-shapes.js";
import {
  type CdpDomNode,
  type FrameAnswers,
  type FramePageKeyDigest,
  type PageKeyDigest,
  type PageKeysRead,
  withoutFragment,
} from "./page-keys.js";

/** What a numbering the content scripts never answered comes to. */
const NO_ANSWERS: FrameAnswers = { answered: [], unanswered: [] };

/** What the matching of documents to frames reads, and the one thing it spends. */
interface Matching {
  top: NumberedDocument | undefined;
  /** Which frame numbered each document. */
  frameOf: Map<NumberedDocument, number>;
  /** How many frames show each URL, answered or not. */
  shownAt: Map<string, number>;
  /** The frames that answered with each mark. */
  answeredWith: Map<string, FramePageKeyDigest[]>;
  /** How many elements bear each mark over every walk. */
  borneBy: Map<string, number>;
  /** Each frame's marked elements by number. */
  marksOf: Map<number, Map<number, string>>;
  framesByKey: Map<string, FramePageKeyDigest[]>;
  documentsByKey: Map<string, NumberedDocument[]>;
  /** How many documents of each session are at each URL. */
  documentsAt: Map<string, number>;
  /** How many frames' documents inside each document are at each URL. */
  framedAt: Map<NumberedDocument, Map<string, number>>;
  /** A frame shows one document, so it is given no second one. */
  given: Set<number>;
}

function agree(document: NumberedDocument, frame: FramePageKeyDigest): boolean {
  return (
    document.digest.count === frame.count && document.digest.hash === frame.hash
  );
}

// By URL, without its fragment, as `shownAt` counts it: a frame whose hash
// moved between the two walks still shows the same document.
function matchKey(url: string, digest: PageKeyDigest): string {
  return `${digest.count} ${digest.hash} ${withoutFragment(url)}`;
}

function urlInSession(document: NumberedDocument): string {
  return `${document.session} ${withoutFragment(document.url)}`;
}

/** Walk every session's document, alongside the content scripts' own walks. */
async function walkDocuments(
  sessions: readonly ReadSession[],
  frameUrls: readonly string[],
  contentWalk: (read: PageKeysRead) => Promise<FrameAnswers>,
): Promise<{ answers: FrameAnswers; roots: (CdpDomNode | undefined)[] }> {
  const walks = Promise.all(
    sessions.map((session, index) =>
      session.transport
        .send<{ root?: CdpDomNode }>("DOM.getDocument", {
          depth: -1,
          pierce: true,
        })
        .then(
          (dom) => dom.root,
          (err: unknown) => {
            // A dropped connection fails the read, as it fails any other
            // command: this is the read's last, so nothing after it would
            // notice. The top frame's only: a frame's session drops when
            // the frame goes away, which leaves that frame unnumbered and
            // the rest as they are. A command that merely failed leaves its
            // documents unnumbered.
            const message = err instanceof Error ? err.message : String(err);
            if (index === 0 && isConnectionLost(message)) throw err;
            return undefined;
          },
        ),
    ),
  );
  const [answers, roots] = await Promise.all([
    contentWalk({ walked: walks, frameUrls }).catch(() => NO_ANSWERS),
    walks,
  ]);
  return { answers, roots };
}

/** How many frames show each URL, answered or not. */
function countShownUrls(
  withUrl: readonly FramePageKeyDigest[],
  unanswered: readonly string[],
): Map<string, number> {
  const shownAt = new Map<string, number>();
  for (const url of [...withUrl.map((f) => f.url), ...unanswered]) {
    const at = withoutFragment(url);
    shownAt.set(at, (shownAt.get(at) ?? 0) + 1);
  }
  return shownAt;
}

/** By mark: the frames that answered with each, how many elements bear each
 *  over every walk, and each frame's marked elements by number. */
function indexMarks(
  frames: readonly FramePageKeyDigest[],
): Pick<Matching, "answeredWith" | "borneBy" | "marksOf"> {
  const answeredWith = new Map<string, FramePageKeyDigest[]>();
  const borneBy = new Map<string, number>();
  const marksOf = new Map<number, Map<number, string>>();
  for (const frame of frames) {
    if (frame.frameId !== 0 && frame.owner !== undefined) {
      answeredWith.set(frame.owner, [
        ...(answeredWith.get(frame.owner) ?? []),
        frame,
      ]);
    }
    for (const [, mark] of frame.embeds ?? []) {
      borneBy.set(mark, (borneBy.get(mark) ?? 0) + 1);
    }
    marksOf.set(frame.frameId, new Map(frame.embeds ?? []));
  }
  return { answeredWith, borneBy, marksOf };
}

function indexByKey(
  withUrl: readonly FramePageKeyDigest[],
  documents: readonly NumberedDocument[],
  top: NumberedDocument | undefined,
): Pick<Matching, "framesByKey" | "documentsByKey"> {
  const framesByKey = new Map<string, FramePageKeyDigest[]>();
  for (const frame of withUrl) {
    const key = matchKey(frame.url, frame);
    framesByKey.set(key, [...(framesByKey.get(key) ?? []), frame]);
  }
  const documentsByKey = new Map<string, NumberedDocument[]>();
  for (const document of documents) {
    if (document === top) continue;
    const key = matchKey(document.url, document.digest);
    documentsByKey.set(key, [...(documentsByKey.get(key) ?? []), document]);
  }
  return { framesByKey, documentsByKey };
}

/** How many documents of each session are at each URL, the session's own
 *  root among them, and how many frames' documents inside each document are
 *  at each URL. */
function indexUrlsInSession(
  documents: readonly NumberedDocument[],
): Pick<Matching, "documentsAt" | "framedAt"> {
  const documentsAt = new Map<string, number>();
  const framedAt = new Map<NumberedDocument, Map<string, number>>();
  for (const document of documents) {
    const at = urlInSession(document);
    documentsAt.set(at, (documentsAt.get(at) ?? 0) + 1);
    if (!document.inside) continue;
    const inside = framedAt.get(document.inside) ?? new Map<string, number>();
    framedAt.set(document.inside, inside);
    inside.set(at, (inside.get(at) ?? 0) + 1);
  }
  return { documentsAt, framedAt };
}

/** The frame a document carrying `mark` belongs to. Spends `given` when the
 *  frame's walks disagree. */
function frameByMark(
  document: NumberedDocument,
  mark: string,
  m: Matching,
): FramePageKeyDigest | undefined {
  // Marked: its frame is the one that answered with the mark, when one
  // alone did and one element alone bears it. Never by URL, which would
  // hand it to another frame when its own kept silent.
  const marked = m.answeredWith.get(mark);
  if (marked?.length !== 1 || m.borneBy.get(mark) !== 1) return undefined;
  if (agree(document, marked[0]!)) return marked[0];
  // Its walks disagree: unnumbered, and still this frame's document,
  // so the frame is given no other.
  m.given.add(marked[0]!.frameId);
  return undefined;
}

/** Whether a document at a URL another one shares is a frame's at it. */
function framedAtSharedUrl(
  document: NumberedDocument,
  frame: FramePageKeyDigest,
  m: Matching,
): boolean {
  const around =
    document.inside === undefined
      ? undefined
      : document.inside === m.top
        ? 0
        : m.frameOf.get(document.inside);
  // And only when it is the one document there at that URL: of two,
  // either could be the written one, whichever the frame answered as.
  const alone =
    document.inside !== undefined &&
    m.framedAt.get(document.inside)?.get(urlInSession(document)) === 1;
  return around !== undefined && frame.parent === around && alone;
}

/** The frame a document with no mark belongs to, by its URL. */
function frameByUrl(
  document: NumberedDocument,
  m: Matching,
): FramePageKeyDigest | undefined {
  // A document at an `about:` URL is the one of a frame with no URL of
  // its own, which is matched by its mark alone: no frame is given it
  // for answering that it shows that URL.
  if (document.url.startsWith("about:")) return undefined;
  const key = matchKey(document.url, document.digest);
  const answered = m.framesByKey.get(key);
  let frame: FramePageKeyDigest | undefined;
  if (
    m.documentsByKey.get(key)?.length === 1 &&
    answered?.length === 1 &&
    m.shownAt.get(withoutFragment(document.url)) === 1
  ) {
    frame = answered[0];
  }
  // One that has the URL of another document in its renderer may be a
  // frame's a script wrote into, listed at `about:blank`: it is a frame's
  // at that URL only when the tab lists that frame under the frame
  // around this document. The top document's frame is the top frame,
  // whether its walks agree or not.
  if (
    frame &&
    document.framed &&
    m.documentsAt.get(urlInSession(document))! > 1 &&
    !framedAtSharedUrl(document, frame, m)
  ) {
    return undefined;
  }
  return frame;
}

/** Match every document but the top one to the frame that numbered it. */
function matchDocuments(
  documents: readonly NumberedDocument[],
  m: Matching,
): void {
  for (const document of documents) {
    if (document === m.top) continue;
    const around =
      document.within && m.frameOf.get(document.within.document) !== undefined
        ? m.marksOf.get(m.frameOf.get(document.within.document)!)
        : undefined;
    const mark = around?.get(document.within!.key);
    const frame =
      mark !== undefined
        ? frameByMark(document, mark, m)
        : frameByUrl(document, m);
    if (frame && !m.given.has(frame.frameId)) {
      m.given.add(frame.frameId);
      m.frameOf.set(document, frame.frameId);
    }
  }
}

/**
 * Give each row its element's number in its document's walk (`pageKey`, see
 * `page-keys.ts`), so the panel can find the row for an element a content
 * script reports focus on, with no debugger attached. Each document is
 * walked twice: over `DOM.getDocument` in the session it is read through,
 * and by the content script in its frame, over the live DOM. All the walks
 * start together, to leave the page as little time as possible to change
 * between them.
 *
 * The top document is the top frame's. Any other is its frame's by one of
 * two ways, and only when its two walks agree: a document whose walks
 * disagree changed between them, its numbers can't be trusted to name the
 * same elements, and none of its rows gets one.
 *
 * By the mark on the element holding it (`frame-owner.ts`). When that
 * element is in a document already matched to a frame, and that frame's
 * script found a mark on it, the document is the one of the frame that
 * answered with the mark: that frame's or nobody's. This is the only way a
 * frame with no URL of its own is matched (`blank`), as an `about:blank` or
 * `srcdoc` frame shares its URL with every other, and one a script wrote
 * into has the URL of the document that wrote it.
 *
 * Or else by URL: to the frame whose script numbered a document at the same
 * URL to the same digest, when that frame is the only one showing the URL.
 * Of two frames showing the same page, either could be showing a document
 * read at it, and neither is numbered this way. A frame's document that has
 * the URL of another document in its renderer may be one a script wrote: a
 * frame written into takes the URL of the document that wrote it, and is
 * listed at `about:blank`, whichever frame answered at that URL. Such a
 * document is matched by URL only to a frame the tab lists as a child of
 * the frame around it, and only when it is the one document at that URL
 * inside the document around it: a child at that URL shares the renderer,
 * so its own document is among those read, and of two neither is matched.
 *
 * A frame's numbers name elements of its own document only, so its rows
 * also carry the frame (`pageFrame`), and its `html-iframe` row the frame it
 * shows (`embedsPageFrame`). True when any document was numbered.
 *
 * Only a document's shape is used: which element sits where, its local
 * name, and whether its `id` marks it as one of the extension's own
 * (`isOwnElementId`), with its URL to match it by. `DOM.getDocument` sends
 * every attribute and text node as well; nothing else of it is read, and
 * none of it is kept, or leaves this function.
 */
export async function keyPageRows(
  sessions: readonly ReadSession[],
  nodes: EnrichedNativeNode[],
  frameUrls: readonly string[],
  contentWalk: (read: PageKeysRead) => Promise<FrameAnswers>,
): Promise<boolean> {
  const { answers, roots } = await walkDocuments(
    sessions,
    frameUrls,
    contentWalk,
  );
  const frames = answers.answered;
  // The frames with a URL of their own, which a document can be matched by.
  const withUrl = frames.filter((f) => f.frameId !== 0 && !f.blank);
  const shownAt = countShownUrls(withUrl, answers.unanswered);

  const documents = numberDocuments(roots, sessions);

  const frameOf = new Map<NumberedDocument, number>();
  const top = documents.find((d) => d.session === 0 && d.ownerId === undefined);
  const topFrame = frames.find((f) => f.frameId === 0);
  if (top && topFrame && agree(top, topFrame)) frameOf.set(top, 0);

  matchDocuments(documents, {
    top,
    frameOf,
    shownAt,
    ...indexMarks(frames),
    ...indexByKey(withUrl, documents, top),
    ...indexUrlsInSession(documents),
    given: new Set<number>(),
  });
  if (frameOf.size === 0) return false;

  applyPageKeys(frameOf, sessions, nodes);
  return true;
}
