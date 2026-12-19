import { REDACTED_VALUE } from "../extraction/sensitivity.js";
import type { SemanticNode } from "../types.js";

import { linearize } from "./linearize.js";
import { inTabOrder, isStop, radioStops } from "./tab-stops.js";
import { nodesOf, type QueryInput } from "./types.js";

/**
 * Return the tab sequence of the tree — every focusable node in the order a
 * user would hit while pressing Tab:
 *
 *   1. `tabindex > 0` in ascending numeric order (ties broken by DOM order).
 *   2. `tabindex === 0` and naturally focusable elements, in DOM order.
 *
 * Nodes with a negative tabindex or `interaction.isFocusable === false` are
 * excluded. A disabled control is already unfocusable there. An
 * `aria-disabled` one is not, and stays a stop, as it does in Chromium.
 *
 * A stop that is one of the items a sensitive field's choice is made among
 * (`a11y.choiceWithheld`, ADR-0001) comes back as a copy whose name reads
 * `"[redacted]"`, with no description, value, text or naming attribute: singled out
 * as a stop, it
 * says which choice is made, since the one tab stop of a roving-tabindex list
 * box is its chosen option. The tree keeps its name, beside the others'.
 *
 * A frame is listed once, where Tab enters it: an `<iframe>`, or an `<object>`
 * showing a document. The walk does not read frame content, so one entry
 * stands for however many stops the frame holds. In a tree merged from
 * several frames (the extension's), the frame's own stops are already in place
 * under its `<iframe>` node, so the `<iframe>` is listed only when none lies
 * inside it. An approximation there: the inner stops do not follow the
 * frame's own `tabindex`.
 *
 * Tab stops once per radio button group (`interaction.radioGroup`, set by the
 * DOM producer from HTML's definition): on the group's checked radio, else its
 * first. Where a sensitive field withholds `checked` (ADR-0001) the stop falls
 * back to the group's first radio, which does not reveal the choice; Chromium
 * would stop on the checked one, and the divergence is deliberate. This is the
 * forward path: Shift+Tab enters a group with nothing checked at its last
 * radio, and the sequence lists the first. Where `exclude` left that one
 * radio out, the group has no stop here (`interaction.radioStopLeftOut`).
 *
 * A focusable control inside `aria-hidden="true"` is a stop too, as in
 * Chromium, and stays in a DOM-view tree, flagged `interaction.ariaHidden`:
 * a ghost stop (see {@link isGhostStop}), which keyboard focus reaches and a screen reader does not
 * announce. Take the sequence from a DOM-view tree to see it; an a11y-view
 * tree has already dropped such a node.
 *
 * A scroll container that overflows and holds no stop is one too, as in
 * Chromium 130+. The walk reads it at extraction time (scroller-stop.ts), so
 * an overflow that changes with no DOM mutation is stale until the next one.
 *
 * This is an approximation: it does not replicate the browser's sequential
 * focus navigation precisely (shadow roots, dialog focus traps, `<embed>`),
 * but it is good enough for snapshot-based tab-order audits on a document
 * tree.
 */
export function getTabSequence(input: QueryInput): SemanticNode[] {
  const nodes = nodesOf(input);

  // Whether a stop of the sequence lies under `node`.
  const hasStopBelow = (node: SemanticNode): boolean =>
    node.childIds.some((id) => {
      const child = nodes.get(id);
      if (!child) return false;
      // A nested frame counts too: it is listed itself when it holds no stop,
      // and its stops are listed when it does.
      return isStop(child) || hasStopBelow(child);
    });

  const stops = inTabOrder(
    linearize(input).filter((node) => !isFrame(node) || !hasStopBelow(node)),
  );
  // One stop per radio group, at its own place. Radios with no
  // `interaction.radioGroup` are never grouped.
  const held = radioStops(stops);
  return stops
    .filter((stop) => {
      const group = stop.interaction?.radioGroup;
      return group === undefined || held.get(group) === stop;
    })
    .map(asStop);
}

/**
 * Whether a stop of the sequence is a ghost stop: keyboard focus reaches it
 * and a screen reader does not announce it, because it or an ancestor is
 * `aria-hidden="true"` (`interaction.ariaHidden`), or it is an `<area>` of a
 * hidden image (itself unexposed). Only a DOM-view tree holds one; the a11y
 * view has dropped it.
 */
export function isGhostStop(node: SemanticNode): boolean {
  return (
    node.interaction?.ariaHidden === true || node.a11y.isExposedToAT === false
  );
}

/** An `<iframe>` node: the one a merged tree hangs a frame's content under. */
function isFrame(node: SemanticNode): boolean {
  return node.dom?.tagName === "iframe";
}

/** `a11y` without its `value`, which can say the choice as its name does. */
function withoutValue(a11y: SemanticNode["a11y"]): SemanticNode["a11y"] {
  const { value: _value, ...rest } = a11y;
  return rest;
}

/** The attributes a withheld stop keeps: none that names it. */
const STOP_ATTRIBUTES = ["tabindex", "role", "type"] as const;

/**
 * `node` as the tab order shows it: where it says a choice, with no name,
 * description, value, text, property or naming attribute (`aria-label`, `id`,
 * `name`, `class`) to tell it by. The panels' search filters on the text, so a
 * search for the chosen option would otherwise still find it. A property
 * places it as well as a name does: the third of twelve months
 * (`posinset`), the fourth column of a date grid (`colindex`).
 *
 * @internal Also for any other view that singles one node out, such as
 * the timeline recorder naming the focused node. Not a stability promise.
 */
export function asStop(node: SemanticNode): SemanticNode {
  if (!node.a11y.choiceWithheld) return node;
  const attributes: Record<string, string> = {};
  for (const name of STOP_ATTRIBUTES) {
    const value = node.dom?.attributes[name];
    if (value !== undefined) attributes[name] = value;
  }
  return {
    ...node,
    a11y: {
      ...withoutValue(node.a11y),
      name: REDACTED_VALUE,
      description: "",
      properties: {},
    },
    ...(node.dom
      ? {
          dom: {
            ...node.dom,
            attributes,
            textContent: null,
            descendantText: "",
          },
        }
      : {}),
  };
}
