/**
 * The two small steps of the background script's look after frames the merge
 * couldn't place (`askForFramePlaces` in background.ts).
 */

import type { TabState } from "./tab-state.js";

/** A frame placed since starts over if it is ever unplaced again. One
 *  with no tree at the moment hasn't been placed, nor one whose parent has
 *  none: a fresh request dropped them, the merge says nothing of the frame
 *  until both are back, and what is known of it holds when they are. */
export function forgetPlacedFrames(
  state: TabState,
  unplaced: readonly number[],
): void {
  const still = new Set(unplaced);
  for (const [frameId, place] of state.askedPlaces) {
    if (
      !still.has(frameId) &&
      state.frames.has(frameId) &&
      state.frames.has(place.parent)
    ) {
      state.askedPlaces.delete(frameId);
    }
  }
}

/** Ask each of these frames to send its tree again. */
export function askParentsToResend(
  tabId: number,
  parents: ReadonlySet<number>,
): void {
  for (const frameId of parents) {
    chrome.tabs.sendMessage(tabId, { type: "RESEND_TREE" }, { frameId }, () => {
      if (chrome.runtime.lastError) {
        /* the parent went away between the merge and the send */
      }
    });
  }
}
