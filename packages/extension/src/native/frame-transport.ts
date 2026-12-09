/// <reference types="chrome" />

/**
 * The `chrome.debugger` transport for one tab or one of its out-of-process
 * frames, and the collection of the frame sessions a tab announces. Split out
 * of `debugger-session.ts`; the two are mutually recursive, so they live here
 * together.
 */

import type { CdpTransport, FrameSession } from "./native-core.js";

/** How long a caller waits for the frames it expects to be announced. */
const FRAME_ANNOUNCE_WAIT_MS = 300;
interface FrameAnnouncements {
  sessions(
    until?: (frameIds: readonly string[]) => boolean,
    waitMs?: number,
  ): Promise<FrameSession[]>;
  dispose(): void;
}

/** Whether `sessionId` really is the frame `frameId` it was announced as. */
function verifyFrame(
  transport: CdpTransport,
  frameId: string,
  sessionId: string,
): Promise<FrameSession | undefined> {
  return transport
    .send<{ frameTree?: { frame?: { id?: string; loaderId?: string } } }>(
      "Page.getFrameTree",
    )
    .then((tree) => {
      const frame = tree.frameTree?.frame;
      return frame?.id === frameId
        ? {
            frameId,
            sessionId,
            ...(frame.loaderId ? { documentId: frame.loaderId } : {}),
            transport,
          }
        : undefined;
    })
    .catch(() => undefined);
}

/** Wait until `until` holds for the announced frames, or `waitMs` passes. */
function waitForFrames(
  waiters: Set<() => void>,
  until: (frameIds: readonly string[]) => boolean,
  frameIds: () => string[],
  waitMs: number,
): Promise<void> {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      waiters.delete(check);
      resolve();
    };
    const check = () => {
      if (until(frameIds())) done();
    };
    const timer = setTimeout(done, waitMs);
    waiters.add(check);
  });
}

/**
 * The child sessions of a document's out-of-process frames.
 * `Target.setAutoAttach` with `flatten` attaches to them inside the tab's
 * own debugger connection, so they end with it — nothing to detach, and no
 * second notice. (`Target.getTargets` and `Target.attachToTarget` are
 * refused over chrome.debugger.)
 *
 * Each frame is announced by a `Target.attachedToTarget` event, and over
 * chrome.debugger an event can arrive just after the command's answer, so
 * the announcements are collected until the operation ends (`dispose`) and
 * `sessions(until)` waits, briefly, for the ones its caller expects.
 *
 * Each session is checked to be the frame it was announced as before it is
 * used: on a Chrome too old for child sessions, a command meant for one
 * would run in the tab's own session instead, where the same backend id
 * names some other element.
 */
async function announceFrames(
  tabId: number,
  parentSessionId: string | undefined,
  send: CdpTransport["send"],
): Promise<FrameAnnouncements | undefined> {
  const announced: { frameId: string; sessionId: string }[] = [];
  const waiters = new Set<() => void>();
  const onEvent = (
    source: chrome.debugger.DebuggerSession,
    method: string,
    params?: object,
  ) => {
    if (method !== "Target.attachedToTarget" || source.tabId !== tabId) return;
    if (source.sessionId !== parentSessionId) return;
    const p = params as {
      sessionId?: string;
      targetInfo?: { type?: string; targetId?: string };
    };
    if (p.targetInfo?.type !== "iframe") return;
    if (!p.sessionId || !p.targetInfo.targetId) return;
    announced.push({ frameId: p.targetInfo.targetId, sessionId: p.sessionId });
    for (const wake of waiters) wake();
  };
  chrome.debugger.onEvent.addListener(onEvent);
  try {
    await send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });
  } catch {
    chrome.debugger.onEvent.removeListener(onEvent);
    return undefined;
  }

  const frameIds = () => announced.map((a) => a.frameId);
  const verified = new Map<string, Promise<FrameSession | undefined>>();
  const children: { dispose(): void }[] = [];
  const verify = ({
    frameId,
    sessionId,
  }: {
    frameId: string;
    sessionId: string;
  }) => {
    let session = verified.get(sessionId);
    if (!session) {
      const transport = transportFor(tabId, sessionId);
      children.push(transport);
      session = verifyFrame(transport, frameId, sessionId);
      verified.set(sessionId, session);
    }
    return session;
  };

  return {
    async sessions(until, waitMs = FRAME_ANNOUNCE_WAIT_MS) {
      if (until && !until(frameIds())) {
        await waitForFrames(waiters, until, frameIds, waitMs);
      }
      const sessions = await Promise.all(announced.map(verify));
      return sessions.filter((s): s is FrameSession => s !== undefined);
    },
    dispose() {
      chrome.debugger.onEvent.removeListener(onEvent);
      for (const child of children) child.dispose();
    },
  };
}

/**
 * chrome.debugger.sendCommand for one tab, as a transport — or, with
 * `sessionId`, for one of its out-of-process frames' child sessions, which
 * the tab's own attach reaches (Chrome 125+) without attaching anything else.
 */
export function transportFor(
  tabId: number,
  sessionId?: string,
): CdpTransport & { dispose(): void } {
  const debuggee: chrome.debugger.DebuggerSession = sessionId
    ? { tabId, sessionId }
    : { tabId };
  const send = <T>(method: string, params?: object) =>
    chrome.debugger.sendCommand(
      debuggee,
      method,
      params as Record<string, unknown> | undefined,
    ) as unknown as Promise<T>;
  // Auto-attach once per transport: asked again, it announces nothing new.
  let frames: Promise<FrameAnnouncements | undefined> | undefined;
  return {
    send,
    frameSessions: async (until, waitMs) => {
      frames ??= announceFrames(tabId, sessionId, send);
      // None at all when the auto-attach was refused: see the contract.
      return (await frames)?.sessions(until, waitMs);
    },
    // Stop listening for this document's frames, and its frames' frames:
    // the operation that asked is over.
    dispose: () => void frames?.then((f) => f?.dispose()),
  };
}
