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
 * once it runs: the element it is bound to, not its selector a second time.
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
 * Whether a running recording's root holds part of a withheld choice now.
 * The element the recorder is bound to is asked, not its selector again:
 * `#popup[hidden] #month-3` names that element only until the popup opens,
 * and nothing, or another element, after. Where the recording is bound to no
 * element any more (the page replaced the root, or the document) or can't
 * say which, the selector is what is left to ask of what the page became.
 * Never rejects: a page that can't be asked has ended the recording, which
 * says so itself.
 */
export async function recordingHoldsPart(
  session: Pick<A11ySession, "call">,
  timeline: Pick<PageTimeline, "callAtRoot">,
  { rootSelector, redactInput }: WalkScope,
): Promise<boolean> {
  if (rootSelector === "body") return false;
  try {
    const part = await timeline.callAtRoot?.<ChoicePart | null>(
      "withheldChoicePart",
      [{ redactInput }],
    );
    if (part !== undefined) return part !== null;
  } catch {
    // The page didn't answer for the element: the selector is asked.
  }
  try {
    const refusal = await withheldChoiceRefusal(session, {
      rootSelector,
      redactInput,
    });
    return refusal !== undefined;
  } catch {
    // Nothing to ask: the root or the page is gone.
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
