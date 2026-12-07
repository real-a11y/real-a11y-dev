/**
 * The shapes and limits `native-core.ts` reads documents and frames with: the
 * sessions a read went through, the documents it numbered and the frames it
 * followed, and the bounds on following them. Types and constants only.
 */

import type { CdpTransport, EnrichedNativeNode } from "./native-core-types.js";
import type { PageKeyDigest } from "./page-keys.js";

/** A session a read went through: the top frame's, or an out-of-process
 *  frame's, with the suffix its rows' ids carry and, for a frame's, the row
 *  the frame is grafted under. */
export interface ReadSession {
  transport: CdpTransport;
  suffix: string;
  ownerId?: string;
}

/** A document numbered over CDP, in the read's session `session`. */
export interface NumberedDocument {
  session: number;
  keys: Map<number, number>;
  digest: PageKeyDigest;
  url: string;
  /** The row it is grafted under; absent for the top document. */
  ownerId?: string;
  /** For a frame sharing its parent's renderer: the numbered document the
   *  element holding the frame is in, and that element's number there. */
  within?: { document: NumberedDocument; key: number };
  /** It was found under an `<iframe>` of another document of its session:
   *  its frame shares that document's renderer. */
  framed: boolean;
  /** That document, when the walk numbered it. */
  inside?: NumberedDocument;
}

/** One frame's document, enriched and with its ids final, and the id of the
 *  `html-iframe` row it belongs under. */
export interface FrameDocument {
  ownerId: string;
  nodes: EnrichedNativeNode[];
  rawCount: number;
  /** For an out-of-process frame's document: the session it was read
   *  through, and the suffix its rows' ids carry. A same-process frame's is
   *  its owner's. */
  session?: { transport: CdpTransport; suffix: string };
  /** The frame's URL, as its frame tree has it. */
  url?: string;
}

export interface FrameTreeNode {
  frame: { id: string; loaderId?: string; url?: string };
  childFrames?: FrameTreeNode[];
}

/** The most frames one read follows, however they nest: a page of dozens of
 *  ad frames costs a full read of each, on every read, automatic ones
 *  included. Rows past it show as embedded. */
export const MAX_FRAMES_PER_READ = 20;

/** How many times a read asks again for out-of-process frames still
 *  missing, while new ones keep being announced. */
export const FRAME_ANNOUNCE_ROUNDS = 3;

/** How long a read gives frames to be announced when every row it could
 *  fill is one an earlier read of the document waited for in vain: each read
 *  attaches afresh, and even a frame that is there by now is announced just
 *  after the attach is answered, so asking at once would never fill it. */
export const FRAME_SETTLE_MS = 50;

/**
 * Frame rows a read waited for and never got a session for, by the document
 * they are in (its loader id): another extension's frame, one a host policy
 * blocks, or one that hadn't loaded yet. A later read of that document
 * waits for them only briefly ({@link FRAME_SETTLE_MS}), and still fills any
 * announced by then; so a frame that can never be attached costs the full
 * wait once per document, not on every read. A few documents' worth, oldest
 * dropped.
 */
export const unfillableFrames = new Map<string, ReadonlySet<string>>();
export const UNFILLABLE_DOCUMENTS_KEPT = 16;
