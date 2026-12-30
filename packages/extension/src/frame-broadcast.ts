/// <reference types="chrome" />

// The background script's sends to a tab's frames: one message to every frame,
// several to every frame with a single frame listing, and a plan from the pure
// routing.ts planners. No state of their own, so they live apart from the
// per-tab state background.ts holds.

import type { PlannedTabMessage } from "./routing.js";

/**
 * Send a message to every frame of the given tab, one send per frame.
 *
 * NOTE: the rationale this used to carry — that `chrome.tabs.sendMessage`
 * without an explicit `frameId` reaches only the top frame — is not what
 * Chrome does. `frameId` selects one frame *instead of all frames in the
 * tab*, so a frameId-less send already fans out and this enumeration is
 * redundant with it. Left in place here rather than removed as a drive-by:
 * the frameId-less sends elsewhere in background.ts were written under the same
 * wrong assumption, so which of the two forms each call site wants is worth
 * settling deliberately, not inside an unrelated fix.
 */
export async function broadcastToAllFrames(tabId: number, message: unknown) {
  const frames = await chrome.webNavigation
    .getAllFrames({ tabId })
    .catch(() => null);
  if (!frames) return; /* tab closed or query failed */
  for (const { frameId } of frames) {
    chrome.tabs.sendMessage(tabId, message, { frameId }, () => {
      if (chrome.runtime.lastError) {
        /* frame may have no content script */
      }
    });
  }
}

/**
 * Send several messages to every frame of a tab, enumerating the frame list
 * ONCE. Cheaper than calling {@link broadcastToAllFrames} per message when a
 * whole batch targets the same tab (e.g. the panel-disconnect cleanup, which
 * sweeps every tab with 3-4 messages each).
 */
export async function broadcastMessagesToAllFrames(
  tabId: number,
  messages: readonly unknown[],
) {
  const frames = await chrome.webNavigation
    .getAllFrames({ tabId })
    .catch(() => null);
  if (!frames) return; /* tab closed or query failed */
  for (const { frameId } of frames) {
    for (const message of messages) {
      chrome.tabs.sendMessage(tabId, message, { frameId }, () => {
        if (chrome.runtime.lastError) {
          /* frame may have no content script */
        }
      });
    }
  }
}

/**
 * Execute a plan produced by the pure routing.ts planners. An item with a
 * `frameId` targets that one frame; without one it goes to every frame in the
 * tab (see the note on {@link broadcastToAllFrames} — that is Chrome's
 * default, not top-frame-only). Errors (a frame with no content script) are
 * swallowed.
 */
export function dispatchPlan(plan: PlannedTabMessage[]) {
  for (const item of plan) {
    const cb = () => {
      if (chrome.runtime.lastError) {
        /* frame may have no content script */
      }
    };
    if (item.frameId !== undefined) {
      chrome.tabs.sendMessage(
        item.tabId,
        item.body,
        { frameId: item.frameId },
        cb,
      );
    } else {
      chrome.tabs.sendMessage(item.tabId, item.body, cb);
    }
  }
}
