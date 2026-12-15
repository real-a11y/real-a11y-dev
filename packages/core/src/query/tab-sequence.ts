import { parseTabindex } from "../extraction/focusability.js";
import { REDACTED_VALUE } from "../extraction/sensitivity.js";
import type { SemanticNode } from "../types.js";

import { linearize } from "./linearize.js";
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
 * radio, and the sequence lists the first.
 *
 * A focusable control inside `aria-hidden="true"` is a stop too, as in
 * Chromium, and stays in a DOM-view tree with `a11y.isExposedToAT === false`:
 * a ghost stop, which keyboard focus reaches and a screen reader does not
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
  const focusable: Array<{
    node: SemanticNode;
    tabindex: number;
    order: number;
  }> = [];
  let order = 0;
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

  for (const node of linearize(input)) {
    if (!isStop(node) || (isFrame(node) && hasStopBelow(node))) {
      order++;
      continue;
    }
    const ti = parseTabindex(node.dom?.attributes?.tabindex);
    focusable.push({ node, tabindex: ti ?? 0, order: order++ });
  }

  const positives = focusable
    .filter((f) => f.tabindex > 0)
    .sort((a, b) =>
      a.tabindex === b.tabindex ? a.order - b.order : a.tabindex - b.tabindex,
    );
  const zeros = focusable
    .filter((f) => f.tabindex <= 0)
    .sort((a, b) => a.order - b.order);

  return oneStopPerRadioGroup([...positives, ...zeros]).map((f) =>
    asStop(f.node),
  );
}

/**
 * Keep one stop per radio button group, as Tab does: the group's checked radio
 * when it is in the sequence, else the group's first radio in sequence order.
 * The kept stop stays at its own place. Radios with no
 * `interaction.radioGroup` are never grouped.
 */
function oneStopPerRadioGroup<T extends { node: SemanticNode }>(
  stops: T[],
): T[] {
  const kept = new Map<string, T>();
  for (const stop of stops) {
    const key = stop.node.interaction?.radioGroup;
    if (key === undefined) continue;
    const held = kept.get(key);
    if (!held || (stop.node.a11y.states.checked === true && !isChecked(held))) {
      kept.set(key, stop);
    }
  }
  return stops.filter((stop) => {
    const key = stop.node.interaction?.radioGroup;
    return key === undefined || kept.get(key) === stop;
  });
}

function isChecked(stop: { node: SemanticNode }): boolean {
  return stop.node.a11y.states.checked === true;
}

/**
 * Whether a stop of the sequence is a ghost stop: keyboard focus reaches it
 * and a screen reader does not announce it, because it or an ancestor in
 * `input` is hidden from AT (`aria-hidden="true"`). The DOM view keeps such a
 * node, and `a11y.isExposedToAT` is false on the element that carries the
 * attribute, not on its descendants, hence the walk up. Only a DOM-view tree
 * holds one; the a11y view has dropped it. A `visibility: visible` stop under
 * a `visibility: hidden` ancestor, which is exposed, is read as a ghost too:
 * the tree does not say which of the two hid the ancestor.
 */
export function isGhostStop(node: SemanticNode, input: QueryInput): boolean {
  const nodes = nodesOf(input);
  const seen = new Set<string>();
  for (
    let current: SemanticNode | undefined = node;
    current && !seen.has(current.id);
    current = current.parentId ? nodes.get(current.parentId) : undefined
  ) {
    if (current.a11y.isExposedToAT === false) return true;
    seen.add(current.id);
  }
  return false;
}

/** An `<iframe>` node: the one a merged tree hangs a frame's content under. */
function isFrame(node: SemanticNode): boolean {
  return node.dom?.tagName === "iframe";
}

/**
 * Whether `node` is a tab stop of its own. A node with no `interaction` facet
 * (native read-only) is not known focusable, and a negative tabindex takes a
 * focusable node out of the sequence.
 */
function isStop(node: SemanticNode): boolean {
  if (!node.interaction?.isFocusable) return false;
  const ti = parseTabindex(node.dom?.attributes?.tabindex);
  return ti === null || ti >= 0;
}

/** `a11y` without its `value`, which can say the choice as its name does. */
function withoutValue(a11y: SemanticNode["a11y"]): SemanticNode["a11y"] {
  const { value: _value, ...rest } = a11y;
  return rest;
}

/** The attributes a withheld stop keeps: what places it, none that names it. */
const STOP_ATTRIBUTES = ["tabindex", "role", "type"] as const;

/**
 * `node` as the tab order shows it: where it says a choice, with no name,
 * description, value, text or naming attribute (`aria-label`, `id`, `name`, `class`)
 * to tell it by. The panels' search filters on the text, so a search for the
 * chosen option would otherwise still find it.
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
