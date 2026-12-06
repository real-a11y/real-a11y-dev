/**
 * Numbering a tab's frames for a native read, split out of `index.ts`: ask the
 * content script in every frame to number its own document (see
 * `page-keys.ts`) and collect what each answered.
 *
 * Chrome-API calls only, no module-scope state; `index.ts` imports
 * {@link numberFrames}.
 */

import {
  asFramePageKeyDigest,
  type FrameAnswers,
  type FramePageKeyDigest,
  type PageKeysRead,
  withoutFragment,
} from "./page-keys.js";

/** How long a read waits for the content scripts to number the page. A walk
 *  takes milliseconds; a script that hasn't answered by now never will (a
 *  hung page), and the read goes on without its frame's keys rather than
 *  wait on it. */
const PAGE_KEYS_TIMEOUT_MS = 2000;

/** How much longer a frame the read didn't put in the tree gets, once the
 *  top frame has answered, the read's own walks are in and the frames are
 *  listed. One still walking by then is busy (a hidden ad frame in a long
 *  task, say), and waiting on it would hold up every read of the page for a
 *  frame with no rows to follow focus to. A frame in the tree gets as long
 *  as the top frame: a big one sharing the top frame's renderer walks only
 *  once the read's own walk is done. */
const FRAME_GRACE_MS = 250;

/** The most frames a read asks to number their document: a page of dozens
 *  of ad frames costs a walk of each. The top frame is always among them,
 *  and the frames the read put in the tree come before the rest. */
const MAX_NUMBERED_FRAMES = 32;

/**
 * The schemes of the frames the content script runs in: the manifest's
 * `<all_urls>`, and with its `match_about_blank` the `about:blank` and
 * `srcdoc` frames of a page it runs in. Some `about:` frame has none all the
 * same (a sandboxed one, whose origin is its own), and answers nothing. A
 * frame showing anything else (`data:`, `blob:`) has none to ask.
 */
const NUMBERED_SCHEMES = new Set(["http:", "https:", "file:", "about:"]);

function schemeOf(url: string): string {
  try {
    return new URL(url).protocol;
  } catch {
    return "";
  }
}

/** What the tab lists of a frame it asks about. */
interface ListedFrame {
  frameId: number;
  parentFrameId: number;
  url: string;
  documentLifecycle?: string;
  errorOccurred?: boolean;
}

/** Ask one frame's content script to number its document, answering what it
 *  sent, or nothing when it errors or `until` comes first. */
function askFrame(
  read: { tabId: number; readId: string },
  frameId: number,
  until: Promise<undefined>,
  listed: { blank?: boolean; parent?: number } = {},
) {
  return Promise.race([
    chrome.tabs
      .sendMessage(
        read.tabId,
        { type: "NATIVE_PAGE_KEYS", payload: { readId: read.readId } },
        { frameId },
      )
      .then(
        (reply: unknown) => {
          // What the tab's list says of the frame, never the frame itself.
          const answer = asFramePageKeyDigest(reply, frameId);
          return (
            answer && {
              ...answer,
              ...(listed.blank ? { blank: true } : {}),
              ...(listed.parent !== undefined ? { parent: listed.parent } : {}),
            }
          );
        },
        () => undefined,
      ),
    until,
  ]);
}

/** The frames of a tab's list that show a document: not the top frame, and
 *  not a prerendered or cached document or an error page. */
function shownFrames(
  listed: readonly ListedFrame[] | null | undefined,
): ListedFrame[] {
  return (listed ?? []).filter(
    (f) =>
      f.frameId !== 0 &&
      // A prerendered or cached document isn't the one on screen, and an
      // error page shows none at the URL it failed to load.
      (f.documentLifecycle === undefined || f.documentLifecycle === "active") &&
      !f.errorOccurred,
  );
}

/** Which of `shown` to ask, in order, and how to tell each one's place. */
function framesToAsk(
  shown: readonly ListedFrame[],
  frameUrls: readonly string[],
) {
  // The frames the read put in the tree first: the rest (hidden ones, ones
  // past what a read follows) have no rows to follow focus to. A frame
  // with no URL of its own can't be told to be in the tree by it: every
  // `about:blank` frame shares one, and CDP has a frame a script wrote
  // into at the URL of the document that wrote it. So those come after
  // the frames known to be in the tree, which none of them can crowd out,
  // and ahead of the ones known not to be.
  const inTree = new Set(frameUrls.map(withoutFragment));
  const isInTree = (f: { url: string }) => inTree.has(withoutFragment(f.url));
  const isBlank = (f: { url: string }) => schemeOf(f.url) === "about:";
  const askable = shown.filter((f) => NUMBERED_SCHEMES.has(schemeOf(f.url)));
  const asked = [
    ...askable.filter((f) => !isBlank(f) && isInTree(f)),
    ...askable.filter((f) => isBlank(f) && isInTree(f)),
    ...askable.filter((f) => isBlank(f) && !isInTree(f)),
    ...askable.filter((f) => !isBlank(f) && !isInTree(f)),
  ].slice(0, MAX_NUMBERED_FRAMES - 1);
  return { asked, isInTree, isBlank };
}

/**
 * Ask the content script in every frame of the tab to number its own
 * document for read `readId` (see `page-keys.ts`), and answer with what the
 * frames answered: each one's digest, and its mark and its document's URL,
 * which its document is matched to CDP's by, and the URL of each frame that
 * gave none. A frame with no content script to ask (a sandboxed or `data:`
 * frame, an error page, one orphaned by an extension reload), or one that
 * didn't answer in time, goes unnumbered, and the native tree doesn't follow
 * focus inside it until a read that numbers it.
 */
export async function numberFrames(
  tabId: number,
  readId: string,
  { walked, frameUrls }: PageKeysRead,
): Promise<FrameAnswers> {
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  let settled = false;
  const after = (ms: number) =>
    new Promise<undefined>((resolve) => {
      if (!settled) timers.push(setTimeout(resolve, ms, undefined));
    });
  const timeout = after(PAGE_KEYS_TIMEOUT_MS);
  const ask = (
    frameId: number,
    until: Promise<undefined>,
    listed: { blank?: boolean; parent?: number } = {},
  ) => askFrame({ tabId, readId }, frameId, until, listed);
  try {
    // The top frame at once, as the read's own walk starts: its page is the
    // one most worth numbering alike. The other frames once they're listed.
    const top = ask(0, timeout);
    const listed = await Promise.race([
      chrome.webNavigation.getAllFrames({ tabId }).catch(() => null),
      timeout,
    ]);
    const grace = Promise.all([top, walked.catch(() => undefined)]).then(() =>
      after(FRAME_GRACE_MS),
    );
    const shown = shownFrames(listed);
    const { asked, isInTree, isBlank } = framesToAsk(shown, frameUrls);
    const until = Promise.race([timeout, grace]);
    const answers = await Promise.all([
      top,
      ...asked.map((f) =>
        ask(f.frameId, isInTree(f) ? timeout : until, {
          blank: isBlank(f),
          parent: f.parentFrameId,
        }),
      ),
    ]);
    const answered = answers.filter(
      (a): a is FramePageKeyDigest => a !== undefined,
    );
    const numbered = new Set(answered.map((a) => a.frameId));
    return {
      answered,
      unanswered: shown
        .filter((f) => !numbered.has(f.frameId))
        .map((f) => f.url),
    };
  } finally {
    settled = true;
    for (const timer of timers) clearTimeout(timer);
  }
}
