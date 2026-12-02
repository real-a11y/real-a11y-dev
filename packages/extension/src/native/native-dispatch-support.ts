/**
 * What `dispatchNative` needs short of the page call itself: the actions it
 * accepts, how a native node id maps back to a backend node, and how a frame's
 * transport and a node's remote object are found. Transport-only: nothing here
 * runs in the page, so nothing here is serialized.
 */
import {
  NATIVE_MAX_FRAME_DEPTH,
  type NativeFrameRef,
} from "@real-a11y-dev/core";

import type { CdpTransport, FrameSession } from "./native-core-types.js";

/** `transport`'s out-of-process frames, or none when it can't say. */
export async function frameSessionsOf(
  transport: CdpTransport,
  until: (frameIds: readonly string[]) => boolean,
  waitMs?: number,
): Promise<FrameSession[]> {
  if (!transport.frameSessions) return [];
  return (await transport.frameSessions(until, waitMs).catch(() => [])) ?? [];
}

/** Actions the native backend can dispatch. Others are refused, not guessed. */
export type NativeAction =
  | "click"
  | "type"
  | "focus"
  | "reveal"
  | "preview"
  | "increment"
  | "decrement"
  | "select";

export interface NativeDispatchResult {
  success: boolean;
  /** Content-free reason string only — never page text (R1/R6 invariant). */
  error?: string;
}

/**
 * A normalized native node's id encodes its Chromium `backendDOMNodeId`
 * (`ax-dom-<n>`) when a DOM element backs it. Parse it back, or `null` for
 * `ax-<n>` (no backing DOM element — a synthesized root or UA-internal node).
 * Kept identical to `@real-a11y-dev/browser`'s `backendNodeIdFrom`.
 */
export function backendNodeIdFrom(nodeId: string): number | null {
  const m = /^ax-dom-(\d+)$/.exec(nodeId);
  return m ? Number(m[1]) : null;
}

export const SUPPORTED = new Set<NativeAction>([
  "click",
  "type",
  "focus",
  "reveal",
  "preview",
  "increment",
  "decrement",
  "select",
]);

/**
 * The session of the out-of-process frame `frame`, found under `transport`
 * however deeply it nests; undefined once it is gone, and `"navigated"` once
 * it shows another document than the one read. A frame keeps its id across a
 * navigation, and a cross-site one starts a fresh process whose backend ids
 * name unrelated elements — the top frame's `expectUrl` check, for a frame.
 */
export async function transportForFrame(
  transport: CdpTransport,
  frame: NativeFrameRef,
  depth = 0,
): Promise<CdpTransport | "navigated" | undefined> {
  if (depth >= NATIVE_MAX_FRAME_DEPTH) return undefined;
  const sessions = await frameSessionsOf(transport, (ids) =>
    ids.includes(frame.frameId),
  );
  const own = sessions.find((s) => s.frameId === frame.frameId);
  if (own) {
    return frame.documentId === undefined || own.documentId === frame.documentId
      ? own.transport
      : "navigated";
  }
  // Deeper, every branch at once: a branch without the frame waits out its
  // announcements before it can say so.
  const found = await Promise.all(
    sessions.map((session) =>
      transportForFrame(session.transport, frame, depth + 1),
    ),
  );
  return found.find((t) => t !== undefined);
}

/** A failed dispatch, carrying only a static reason string. */
export function failure(error: string): NativeDispatchResult {
  return { success: false, error };
}

/** The remote object id of a backend node, or undefined when it won't resolve. */
export async function resolveObjectId(
  target: CdpTransport,
  backendNodeId: number,
): Promise<string | undefined> {
  try {
    await target.send("DOM.enable");
    const resolved = await target.send<{ object?: { objectId?: string } }>(
      "DOM.resolveNode",
      { backendNodeId },
    );
    return resolved.object?.objectId;
  } catch {
    return undefined;
  }
}
