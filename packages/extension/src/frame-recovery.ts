/**
 * Asking frames the background holds no tree for to announce themselves again,
 * and the URL test for which frames could answer at all. Split from
 * `background.ts` so that file keeps to its length ceiling; the logic is
 * unchanged.
 */

import type { TabState } from "./tab-state.js";

/**
 * Ask frames the page has but we hold no tree for to re-announce themselves.
 * Returns how many were asked.
 *
 * This exists because an empty (or partial) `frames` map does not always mean
 * the missing frames are about to speak up. `tabStates` lives only in the
 * worker's memory, so a restart under an already-loaded page loses every
 * tree — while the content scripts survive, keep observing, and re-announce
 * only when their own DOM next mutates. The first frame to mutate would then
 * be merged on its own, replacing the panel's complete tree with one missing
 * every iframe subtree until each other frame happened to change. The
 * panel-connect `SET_OBSERVING` re-arm doesn't shake them loose either:
 * `startObserving()` early-returns when the frame is already observing.
 *
 * Running at merge time rather than on the announce is what keeps this from
 * being busywork. On an ordinary panel open, or a navigation, every frame
 * announces within milliseconds of being armed or loaded, so by the time the
 * merge debounce fires there is nothing missing and nothing is asked for. It
 * is also why the flag is spent only once the panel is connected and the
 * frame list actually arrived: neither of those is a chance to repair
 * anything.
 */
export function recoverMissingFrames(
  tabId: number,
  state: TabState,
  allFrames: ReadonlyArray<{ frameId: number; url?: string }>,
): number {
  if (state.recoveryChecked || allFrames.length === 0) return 0;
  state.recoveryChecked = true;

  let pinged = 0;
  for (const { frameId, url } of allFrames) {
    if (state.frames.has(frameId)) continue;
    if (state.droppedFrames.has(frameId)) continue;
    if (!canHostContentScript(url)) continue;
    pinged++;
    chrome.tabs.sendMessage(tabId, { type: "RESEND_TREE" }, { frameId }, () => {
      if (chrome.runtime.lastError) {
        /* frame went away between the frame list and the send */
      }
    });
  }
  return pinged;
}

/**
 * Whether a frame Chrome reported could be running one of our content
 * scripts, judged by its URL scheme.
 *
 * `public/manifest.json` injects at `<all_urls>`, and with its
 * `match_about_blank` into the `about:blank` and `srcdoc` frames of a page
 * it runs in. That still leaves frames guaranteed-reported and
 * guaranteed-silent: `data:` frames, PDF and plugin frames,
 * `chrome-error://`. Pinging them is harmless in itself, but each one counts
 * as missing forever and would hold the publish back a debounce every time.
 * An `about:` frame can be silent too (a sandboxed one, whose origin is its
 * own), which its URL doesn't show: it costs the one ping.
 *
 * Unknown/absent URLs are treated as reachable — better one wasted ping than
 * a silently skipped frame that needed the repair.
 */
function canHostContentScript(url: string | undefined): boolean {
  if (!url) return true;
  return (
    url.startsWith("http:") ||
    url.startsWith("https:") ||
    url.startsWith("file:") ||
    url.startsWith("ftp:") ||
    url.startsWith("about:blank") ||
    url.startsWith("about:srcdoc")
  );
}
