/**
 * Pure routing helpers for the Chrome extension background script.
 *
 * Extracted into their own module so they can be unit-tested without
 * pulling in the Chrome APIs that the background uses elsewhere.
 */

import type { FieldState } from "./field-state.js";
import type { TreeRequest } from "./types.js";

// ---- Node ID prefixing to avoid collisions between frames ----

/**
 * Prefix a node id with its owning frame id.  Frame 0 (the top frame) gets
 * no prefix — its ids are used as-is — so the tree of a single-frame page
 * reads identically to how it was extracted.
 */
export function prefixNodeId(frameId: number, nodeId: string): string {
  return frameId === 0 ? nodeId : `f${frameId}-${nodeId}`;
}

/**
 * Inverse of `prefixNodeId`.  A bare `"abc"` parses as frame 0; `"f5-abc"`
 * parses as frame 5 with local id `"abc"`.  Local ids are allowed to
 * contain hyphens (`"f5-abc-def"` → `{frameId:5, localId:"abc-def"}`).
 */
export function parseNodeId(prefixedId: string): {
  frameId: number;
  localId: string;
} {
  const match = prefixedId.match(/^f(\d+)-(.+)$/);
  if (match) return { frameId: parseInt(match[1], 10), localId: match[2] };
  return { frameId: 0, localId: prefixedId };
}

// ---- URL comparison for iframe → frame association ----

/**
 * Normalize a URL for comparison.  Strips the hash, the search, and any
 * trailing slash so two references to the same document compare equal.
 * Returns the input unchanged when it can't be meaningfully normalized
 * (non-http(s) schemes like `about:blank`, `chrome:`, or non-URL strings).
 *
 * `keepQuery` retains the search string. Dropping the query is what lets a
 * `src` match a frame url the page rewrote with cache-busting or tracking
 * params, but it also makes `/embed?id=1` and `/embed?id=2` — the usual shape
 * of the same widget embedded twice — indistinguishable. Callers that need to
 * tell such siblings apart compare with the query first and only then fall
 * back to the lenient form.
 */
export function normalizeUrl(
  url: string,
  opts: { keepQuery?: boolean } = {},
): string {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return url;
    const base = (u.origin + u.pathname).replace(/\/$/, "");
    return opts.keepQuery ? base + u.search : base;
  } catch {
    return url;
  }
}

/**
 * True if an `<iframe src>` refers to the same document as a frame whose
 * url we already know.  Handles relative-to-parent `src` attributes when
 * `parentUrl` is supplied.
 *
 * With `matchQuery`, the search string is part of the comparison — a strict
 * pass for telling apart embeds that differ only by query.
 */
export function urlsMatch(
  iframeSrc: string,
  frameUrl: string,
  parentUrl?: string,
  opts: { matchQuery?: boolean } = {},
): boolean {
  if (!iframeSrc || iframeSrc === "about:blank") return false;

  const norm = (u: string) => normalizeUrl(u, { keepQuery: opts.matchQuery });

  try {
    const resolvedSrc = parentUrl
      ? new URL(iframeSrc, parentUrl).href
      : iframeSrc;
    return norm(resolvedSrc) === norm(frameUrl);
  } catch {
    return norm(iframeSrc) === norm(frameUrl);
  }
}

// ---- Frame-announcement response planning ----

/**
 * A single chrome.tabs.sendMessage call the background intends to make.
 * Expressed as data so `planFrameAnnouncementResponse` can be unit-tested
 * without mocking the Chrome APIs.
 */
export interface PlannedTabMessage {
  tabId: number;
  /** Omit for tab-wide broadcasts (only the top frame needs the message). */
  frameId?: number;
  body: { type: string; payload?: unknown };
}

/** Tell a frame to observe, sending `tree`, if given. */
function observe(
  tabId: number,
  frameId: number,
  tree: TreeRequest | undefined,
): PlannedTabMessage {
  return {
    tabId,
    frameId,
    body: {
      type: "SET_OBSERVING",
      payload: { enabled: true, ...(tree ? { tree } : {}) },
    },
  };
}

/**
 * Decide what the background should send to a content script that just
 * announced itself via `FRAME_TREE_DATA`.
 *
 * Two decisions live here:
 *
 *   1. **Re-apply the curtain** if the tab's top frame just navigated and
 *      the curtain was on. The new top frame wouldn't have it otherwise.
 *
 *   2. **Re-assert the focus tracker** to the announcing frame if the
 *      side panel is currently open. Closes the cold-start race where the
 *      panel's one-shot `SET_FOCUS_TRACKER` could land before the content
 *      script was listening. Tying the signal to "content script announced
 *      itself" sets the tracker the moment the frame is reachable — and every
 *      subframe or new navigation gets the current state automatically.
 *      `focusTracker` is that state: the Focus sync toggle as the panel last
 *      set it for this tab. Re-asserting `true` regardless turned a tracker
 *      the user had switched off back on with the page's next update.
 */
export function planFrameAnnouncementResponse(opts: {
  tabId: number;
  frameId: number;
  isNewTopFrame: boolean;
  sidepanelConnected: boolean;
  curtainOn: boolean;
  focusTracker: boolean;
  /** The tree the panel last asked the tab for, if it has. */
  tree?: TreeRequest;
}): PlannedTabMessage[] {
  const out: PlannedTabMessage[] = [];

  if (opts.isNewTopFrame && opts.curtainOn) {
    out.push({
      tabId: opts.tabId,
      body: { type: "TOGGLE_CURTAIN", payload: { visible: true } },
    });
  }

  if (opts.sidepanelConnected) {
    // Re-assert observation (idempotent — content's startObserving() early-
    // returns if already observing) so a frame that keeps announcing after a
    // service-worker revival stays armed, and re-assert the focus tracker.
    // With the tree the panel asked for: a frame that sent another, having
    // missed the request, sends this one.
    out.push(observe(opts.tabId, opts.frameId, opts.tree));
    out.push({
      tabId: opts.tabId,
      frameId: opts.frameId,
      body: {
        type: "SET_FOCUS_TRACKER",
        payload: { enabled: opts.focusTracker },
      },
    });
  }

  return out;
}

/**
 * Decide what to send a frame that just sent a lightweight `FRAME_HELLO`
 * (content-script load announce — it is NOT yet observing). If a panel is
 * connected for the tab, tell the frame to start observing and set the
 * focus tracker as the panel last set it for the tab (`focusTracker`). When
 * no panel is connected this returns nothing, so a page whose panel was never
 * opened does zero extraction.
 *
 * Curtain re-application is intentionally NOT handled here — it rides the
 * `FRAME_TREE_DATA` path (planFrameAnnouncementResponse), which the frame
 * reaches as soon as it starts observing.
 */
export function planFrameHello(opts: {
  tabId: number;
  frameId: number;
  sidepanelConnected: boolean;
  focusTracker: boolean;
  /** The tree the panel last asked the tab for, if it has: the one a frame
   *  loading after the request sends. */
  tree?: TreeRequest;
}): PlannedTabMessage[] {
  if (!opts.sidepanelConnected) return [];
  return [
    observe(opts.tabId, opts.frameId, opts.tree),
    {
      tabId: opts.tabId,
      frameId: opts.frameId,
      body: {
        type: "SET_FOCUS_TRACKER",
        payload: { enabled: opts.focusTracker },
      },
    },
  ];
}

/**
 * Decide what the background should broadcast to one tab when the side panel
 * closes. Three things need teardown:
 *
 *   1. **Focus tracker**: turn it off so the `focusin` listener in the
 *      content script stops redrawing the highlight overlay on tab keystrokes
 *      with no panel to receive the focus updates.
 *   2. **Highlight overlay**: clear any lingering highlight so the page
 *      doesn't keep a stale focus ring after the user closed the panel.
 *   3. **Screen curtain**: lift it. Leaving the curtain up after the panel
 *      closed strands the user staring at a black overlay with no UI to
 *      dismiss it. Only emitted when the curtain was actually on.
 *
 * Callers should also reset their per-tab curtain state to `false` after
 * dispatching, since the curtain is no longer on the page.
 */
export function planPanelDisconnectCleanup(opts: {
  tabId: number;
  curtainOn: boolean;
}): PlannedTabMessage[] {
  const out: PlannedTabMessage[] = [
    {
      tabId: opts.tabId,
      body: { type: "SET_OBSERVING", payload: { enabled: false } },
    },
    {
      tabId: opts.tabId,
      body: { type: "SET_FOCUS_TRACKER", payload: { enabled: false } },
    },
    { tabId: opts.tabId, body: { type: "CLEAR_HIGHLIGHT" } },
  ];

  if (opts.curtainOn) {
    out.push({
      tabId: opts.tabId,
      body: { type: "TOGGLE_CURTAIN", payload: { visible: false } },
    });
  }

  return out;
}

/**
 * Expand {@link planPanelDisconnectCleanup} across EVERY tab the panel drove,
 * not just the active one. The focus tracker is enabled on any tab whose
 * frames announce while the panel is connected, and the curtain is tracked per
 * tab — so on disconnect a background tab would otherwise keep its black
 * curtain (with no UI to lift it) and keep drawing focus overlays. `tabIds` is
 * the full set to clean (deduped); the curtain teardown is emitted only for
 * tabs in `curtainTabs`.
 */
export function planPanelDisconnectCleanupAllTabs(opts: {
  tabIds: Iterable<number>;
  curtainTabs: ReadonlySet<number>;
}): PlannedTabMessage[] {
  const seen = new Set<number>();
  const out: PlannedTabMessage[] = [];
  for (const tabId of opts.tabIds) {
    if (seen.has(tabId)) continue;
    seen.add(tabId);
    out.push(
      ...planPanelDisconnectCleanup({
        tabId,
        curtainOn: opts.curtainTabs.has(tabId),
      }),
    );
  }
  return out;
}

/**
 * Group a plan's message bodies by tab, in plan order, so each tab's frames are
 * enumerated once rather than once per message.
 */
export function groupPlanByTab(
  plan: PlannedTabMessage[],
): Map<number, unknown[]> {
  const byTab = new Map<number, unknown[]>();
  for (const item of plan) {
    const list = byTab.get(item.tabId) ?? [];
    list.push(item.body);
    byTab.set(item.tabId, list);
  }
  return byTab;
}

// ---- Message-sender trust boundary ----

/**
 * True only when a runtime message originated from THIS extension's own
 * contexts (the background, the side panel, or one of our content scripts).
 *
 * Chrome already scopes `chrome.runtime.onMessage` to the same extension, so
 * under current routing this check is effectively a no-op — `sender.id` is
 * always `chrome.runtime.id`. Its value is to make that trust boundary
 * explicit and self-documenting at each listener (the content-script handlers
 * dispatch clicks/keystrokes and read live field state) rather than silently
 * acting on whatever arrives.
 *
 * It does NOT cover an external surface: messages from other extensions or
 * from `externally_connectable` pages arrive on the separate
 * `onMessageExternal` / `onConnectExternal` listeners, never on the guarded
 * `onMessage`. Adding such a surface later would require its own guard there —
 * this one would never see those messages.
 *
 * `ownExtensionId` is `chrome.runtime.id` at the call site — taking it as an
 * argument (rather than reading `chrome` here) keeps this pure and
 * unit-testable without a Chrome mock. `Boolean(ownExtensionId)` guards the
 * `undefined === undefined` case so an unavailable id never reads as trusted.
 */
export function isTrustedSender(
  sender: { id?: string } | undefined,
  ownExtensionId: string | undefined,
): boolean {
  return Boolean(ownExtensionId) && sender?.id === ownExtensionId;
}

/**
 * Whether a message is for a listener of its own rather than the service
 * worker's main router: native mode's `NATIVE_*` (`native/index.ts`) and the
 * TIMELINE view's `TIMELINE_*` (`timeline-relay.ts`). Pure, so the router's
 * skip is tested without a Chrome mock.
 *
 * @internal Extension-only. Not a stability promise.
 */
export function handledByOwnListener(message: unknown): boolean {
  const type = (message as { type?: unknown } | null)?.type;
  return typeof type === "string" && /^(NATIVE|TIMELINE)_/.test(type);
}

/**
 * True only when a message came from one of THIS extension's own pages — the
 * side panel or the background — and not from a content script.
 *
 * {@link isTrustedSender} accepts content scripts too, because they carry the
 * extension's id. That is right for the handlers content scripts are meant to
 * reach, and wrong for anything that drives `chrome.debugger`: a content
 * script runs in the page's renderer process, so a compromised renderer could
 * otherwise read and act on any tab through the debugger.
 * Chrome sets `sender.url` from the frame that
 * sent the message, and a content script never runs in an extension page, so
 * an extension-origin URL is what tells the two apart. `sender.tab` is not
 * the test: the panel opened as a tab (the e2e harness does this) has one.
 *
 * `extensionOrigin` is `chrome.runtime.getURL("")` at the call site, e.g.
 * `chrome-extension://<id>/`.
 */
export function isExtensionPageSender(
  sender: { id?: string; url?: string } | undefined,
  ownExtensionId: string | undefined,
  extensionOrigin: string | undefined,
): boolean {
  return (
    isTrustedSender(sender, ownExtensionId) &&
    Boolean(extensionOrigin) &&
    typeof sender?.url === "string" &&
    sender.url.startsWith(extensionOrigin!)
  );
}

// ---- Side-panel inbound message filtering ----

/**
 * Message types whose payload is **frame-local**, and which the background
 * therefore re-sends with the frame it came from: a focus report's page keys
 * number its own frame's document.
 *
 * A content script's `chrome.runtime.sendMessage` fans out to every extension
 * context, so each of these reaches the panel twice: once directly from the
 * frame, naming no frame, and once relayed by the background, naming it. Only
 * the relayed copy finds its rows — see {@link shouldPanelAcceptMessage}.
 */
const BACKGROUND_RELAYED_TYPES: ReadonlySet<string> = new Set([
  "FOCUS_CHANGED",
]);

/**
 * Whether the side panel should act on an inbound runtime message.
 *
 * Two independent rules:
 *
 *   1. **Frame-scoped events must come via the background.** `FOCUS_CHANGED`
 *      is sent by the content script with page keys that number its own
 *      frame's document, and the content script's `sendMessage` reaches the
 *      panel directly as well as the background. For a subframe's report the
 *      direct copy names no frame, so the panel would read its numbers as the
 *      top frame's and follow focus to an unrelated row. Requiring the
 *      background's `tabId` stamp drops the direct copy — the same shape as
 *      the earlier `LIVE_REGION` fix, which no-opped the *forward* because
 *      there the direct copy is the correct one (its payload is text, not
 *      numbers).
 *
 *   2. **Tab scoping.** Drop broadcasts belonging to another tab. Relayed
 *      messages carry an explicit `tabId`; content-direct ones (`LIVE_REGION`)
 *      carry theirs in `sender.tab.id`. With neither, accept — panel-internal
 *      and future message types have no tab to compare.
 *
 * `ACTIVE_TAB_CHANGED` and `TAB_CLOSED` are exempt from both: each is about a
 * tab other than the one the panel has rendered. The first is how the panel
 * LEARNS which tab it is bound to; the second is about a tab it may have just
 * taken, which it compares with the tab it took last itself.
 *
 * Pure (no `chrome` access) so both rules are unit-tested directly rather than
 * living as inline conditions in the panel's message handler.
 */
export function shouldPanelAcceptMessage(opts: {
  type: string;
  /** `message.tabId` — stamped by the background on everything it relays. */
  messageTabId?: number;
  /** `sender.tab?.id` — set when a content script messaged the panel directly. */
  senderTabId?: number;
  /** The tab the panel is bound to; `null` before it has learned one. */
  myTabId: number | null;
}): boolean {
  if (opts.type === "ACTIVE_TAB_CHANGED" || opts.type === "TAB_CLOSED") {
    return true;
  }

  if (
    BACKGROUND_RELAYED_TYPES.has(opts.type) &&
    opts.messageTabId === undefined
  ) {
    return false;
  }

  if (opts.myTabId === null) return true;

  const provenance = opts.messageTabId ?? opts.senderTabId;
  return provenance === undefined || provenance === opts.myTabId;
}

/**
 * How a `HIGHLIGHT_NODE` should be applied on the page.
 *
 * Hover is a **preview**: draw the overlay where the element already sits.
 * Only a selection (click / arrow key) may move the viewport or real focus.
 * Sharing one behaviour between the two meant a pointer sweeping down the tree
 * scroll-jumped the host page and fired its focus/blur handlers — flyouts,
 * validation — once per row it crossed.
 *
 * Pure so the distinction is an asserted contract rather than an inline
 * boolean a later edit could quietly collapse back into one behaviour.
 */
export function planHighlight(opts: { hover?: boolean; keepFocus?: boolean }): {
  scroll: boolean;
  moveFocus: boolean;
} {
  // A TIMELINE line shows where its node is, but focusing it would record a
  // focus move the panel made, not the page.
  if (opts.hover) return { scroll: false, moveFocus: false };
  return { scroll: true, moveFocus: opts.keepFocus !== true };
}

/**
 * Tab a panel→content command should target.
 *
 * Prefer the panel-stamped `messageTabId` (the tab the panel is bound to)
 * over the background's `activeTabId`. After a tab switch,
 * `chrome.tabs.onActivated` updates `activeTabId` before the panel processes
 * `ACTIVE_TAB_CHANGED` and clears its tree — so routing actions by
 * `activeTabId` alone can fire DISPATCH_ACTION / SEND_KEY / CLOSE_TAB on the
 * newly active tab while the panel still shows the previous tab's nodes
 * (node ids are a per-frame counter, so `sn-3` resolves to an unrelated
 * element there).
 */
export function resolvePanelTargetTab(
  messageTabId: number | undefined,
  activeTabId: number | null,
): number | null {
  return messageTabId ?? activeTabId ?? null;
}

// ---- Which window's side panel shows a tab ----

/**
 * The window whose side panel shows the active tab of a window of type
 * `windowType`, when the user moves to that window.
 *
 * Chrome gives every ordinary window a side panel of its own, which shows
 * that window's active tab and never another window's. A popup, such as a
 * login window a page opens, has no side panel: it shows in the panel of the
 * last ordinary window the user was in, so the panel can still look into a
 * popup its page opened, since Chrome doesn't say which tab opened a popup
 * window. No other kind of window shows in a panel.
 *
 * @returns `null` when no panel shows it.
 * @internal
 */
export function panelWindowFor(opts: {
  windowId: number;
  /** `chrome.windows.Window.type`. */
  windowType: string | undefined;
  /** The last `"normal"` window the user was in, if known. */
  lastNormalWindowId: number | null;
}): number | null {
  switch (opts.windowType) {
    case "normal":
      return opts.windowId;
    case "popup":
      return opts.lastNormalWindowId;
    default:
      return null;
  }
}

/**
 * Whether an `ACTIVE_TAB_CHANGED` is for this panel: the one for its own
 * window. A panel that can't learn its window takes every one.
 *
 * @internal
 */
export function isPanelWindow(
  messageWindowId: number,
  myWindowId: number | null,
): boolean {
  return myWindowId === null || messageWindowId === myWindowId;
}

/**
 * Keeps answers that wait on a look-up in order. The worker learns which tab
 * a panel shows, and which window the user is in, sometimes at once (a tab
 * switch) and sometimes only after asking Chrome (which window has focus, and
 * what type it is). An answer to an older question must not land over a newer
 * one: each look-up takes a stamp when it starts, and a write to a key is
 * refused to a look-up older than the last write to it.
 *
 * @internal
 */
export function lookupOrder<K>(): {
  /** A look-up starts: its stamp. */
  begin(): number;
  /**
   * Whether to write `key` now, for a look-up stamped `since`, or with none,
   * for what just happened. Records the write if so.
   */
  claim(key: K, since?: number): boolean;
  /** Drop what is kept for `key`, once nothing will be written to it. */
  forget(key: K): void;
} {
  let clock = 0;
  const written = new Map<K, number>();
  return {
    begin: () => ++clock,
    claim(key, since) {
      const at = since ?? ++clock;
      if ((written.get(key) ?? 0) > at) return false;
      written.set(key, at);
      return true;
    },
    forget(key) {
      written.delete(key);
    },
  };
}

// ---- Panel→content broadcast delivery ----

/**
 * `error` on the reply to a panel→content broadcast that no frame received.
 *
 * One code covers the whole class the panel can act on: pages where a content
 * script cannot run at all (`chrome://`, the Web Store, the built-in PDF
 * viewer) and, transiently, a page whose content script has not loaded yet.
 * The panel treats both the same way — say the page is out of reach and offer
 * a retry — because from its side they are the same fact.
 */
export const RESTRICTED_PAGE_ERROR = "restricted-page";

export type BroadcastDelivery =
  { success: true } | { success: false; error: string };

/**
 * Chrome's `lastError` text for "the message was delivered to nobody".
 *
 * Matching on it is deliberate, and the alternative is worse: `lastError` on a
 * `tabs.sendMessage` also covers a tab that no longer exists ("No tab with
 * id: 42" — a queued re-extract landing after the user closed the tab), and
 * calling that a restricted page would tell the user Chrome forbids
 * extensions here when the page merely went away.
 */
const NO_RECEIVER_PATTERNS = [
  "Receiving end does not exist",
  "Could not establish connection",
];

/**
 * The panel's reply for a broadcast, decided from the `chrome.runtime.lastError`
 * visible inside the `tabs.sendMessage` callback.
 *
 * Delivery is only knowable there. Answering the panel synchronously — as this
 * did — reports success on every restricted page, and since the panel's only
 * other signal is a tree that then never arrives, it waits on "Connecting to
 * page..." indefinitely for what is a platform restriction, not a failure.
 */
export function describeBroadcastDelivery(
  lastError: { message?: string } | undefined,
): BroadcastDelivery {
  if (!lastError) return { success: true };
  const message = lastError.message ?? "";
  const noReceiver = NO_RECEIVER_PATTERNS.some((p) => message.includes(p));
  return {
    success: false,
    error: noReceiver ? RESTRICTED_PAGE_ERROR : message || "send failed",
  };
}

/**
 * True when a panel→content reply reports the page could not be reached.
 *
 * Undefined-safe on purpose: the reply is `undefined` when the MV3 service
 * worker was torn down before answering, which is not the same thing as the
 * page being unreachable and must not render as it.
 */
export function isUnreachablePageResponse(response: unknown): boolean {
  if (typeof response !== "object" || response === null) return false;
  const reply = response as { success?: unknown; error?: unknown };
  return reply.success === false && reply.error === RESTRICTED_PAGE_ERROR;
}

/**
 * Narrow a chrome.runtime.sendMessage reply that reports `{ success: true }`.
 * The callback can receive `undefined` when chrome.runtime.lastError is set
 * (e.g. the MV3 service worker was torn down before responding) — never
 * dereference the reply without this (or equivalent) guard.
 */
export function isSuccessResponse(
  response: unknown,
): response is { success: true } {
  return (
    typeof response === "object" &&
    response !== null &&
    "success" in response &&
    (response as { success: unknown }).success === true
  );
}

/** GET_FIELD_STATE success reply — same undefined-safe gate as isSuccessResponse. */
export function isFieldStateSuccess(
  response: unknown,
): response is Extract<FieldState, { success: true }> {
  return isSuccessResponse(response);
}
