/**
 * The walks that run in the page (`get_tab_order`, `start_timeline`), refused
 * where they would say which option of a withheld field is chosen.
 *
 * The selector grammar refuses a selector on the choice itself. A walk can
 * answer with no such selector: the chosen option is its list's one tab stop,
 * and where focus goes when the list opens, so a walk inside `#option-3` has
 * something in it only when that is the one. The page is asked first, and the
 * refusal is the same whichever option is chosen. A recording is asked about
 * again after each act tool and before it is read, since a popup can mount
 * once it runs: the element it is bound to, never its selector a second time.
 * The reads of Chromium's tree need none of this: they list every option
 * alike.
 */

import type { A11ySession, PageTimeline } from "@real-a11y-dev/browser";
import type { ChoicePart } from "@real-a11y-dev/core";
import { shownSelector } from "@real-a11y-dev/snapshot";

import { rootLabel } from "./native-root.js";
import { errText } from "./tool-output.js";

/** What a walk is asked for: where it starts, and what it leaves out. */
export interface WalkScope {
  rootSelector: string;
  exclude?: readonly string[];
  /** Strict mode, which withholds the choice in every list box. */
  redactInput: boolean;
}

const HOLDS_WHOLE = "the whole field, its popup included";

/**
 * The tool error for a walk that holds part of a withheld choice and not all
 * of it, or `undefined` for any other. The whole page is never asked about.
 * Rejects as the walk does for a selector that names no element or isn't one.
 */
export async function withheldChoiceRefusal(
  session: Pick<A11ySession, "call">,
  { rootSelector, exclude = [], redactInput }: WalkScope,
): Promise<ReturnType<typeof errText> | undefined> {
  if (rootSelector === "body" && exclude.length === 0) return undefined;
  const part = await session.call<ChoicePart | null>(
    "withheldChoicePart",
    rootSelector,
    [{ exclude, redactInput }],
  );
  if (part?.at === "root") {
    return errText(
      `${rootLabel(rootSelector)} is part of a choice every read withholds: where the tab stop or the focus is would say what was chosen. Pass an element that holds ${HOLDS_WHOLE}, or omit rootSelector for the whole page.`,
    );
  }
  // The caller's own selector, never the page's word for it.
  const left =
    part?.at === "exclude" && exclude.find((one) => one === part.selector);
  if (left) {
    return errText(
      `exclude "${shownSelector(left)}" leaves out part of a choice every read withholds: which tab stop is left would say what was chosen. Leave out ${HOLDS_WHOLE}, or none of it.`,
    );
  }
  return undefined;
}

/**
 * Whether the element a running recording is bound to holds part of a
 * withheld choice now. The element is asked, never its selector a second
 * time: the selector names that element only as the page was at the start.
 * `#popup[hidden] #month-3` names nothing once the popup opens, and after a
 * navigation or a remount a selector names an element the recording never
 * heard. So a recording the page has ended, or that is bound to no element
 * any more, is asked nothing: what it kept came from the element that is
 * gone. Never rejects.
 *
 * The page's recorder asks too, each time focus moves anywhere on the page
 * (`watchPart`), and what it found stands whatever ended the recording: a
 * navigation on its way leaves the old page running, and a list that links
 * itself then is one nothing here could ask about in time.
 *
 * A handle that can't say which element it is bound to (a session written
 * before `callAtRoot`) is asked by its selector while it records: that is
 * what there is to ask.
 */
export async function recordingHoldsPart(
  session: Pick<A11ySession, "call">,
  timeline: Pick<PageTimeline, "callAtRoot" | "ended" | "sawPart">,
  { rootSelector, redactInput }: WalkScope,
): Promise<boolean> {
  if (rootSelector === "body") return false;
  if (timeline.sawPart?.()) return true;
  if (timeline.ended() !== null) return false;
  try {
    if (!timeline.callAtRoot) {
      const scope = { rootSelector, redactInput };
      return (await withheldChoiceRefusal(session, scope)) !== undefined;
    }
    const part = await timeline.callAtRoot<ChoicePart | null>(
      "withheldChoicePart",
      [{ redactInput }],
    );
    return Boolean(part);
  } catch {
    // Nothing to ask: the element or the page is gone.
    return false;
  }
}

/**
 * The tool error for a recording whose root came to hold part of a withheld
 * choice after `start_timeline` had asked: a popup mounted, or linked to its
 * field, meanwhile. The same words whichever option is chosen.
 */
export const droppedRecordingText = (rootSelector: string): string =>
  `The recording is dropped: while it ran, ${rootLabel(rootSelector)} came to hold part of a choice every read withholds, and where focus went would say what was chosen. Record an element that holds ${HOLDS_WHOLE}, or omit rootSelector for the whole page.`;
