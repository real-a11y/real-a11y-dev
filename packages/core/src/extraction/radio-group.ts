/**
 * HTML's radio button group, as an opaque key.
 *
 * Tab stops once per group: on the checked radio, else the first. The group is
 * defined by HTML ("radio button group"): the same tree (a document or one
 * shadow root), the same form owner (`input.form`, so the `form` attribute
 * counts) and the same `name`, compared case-sensitively. A radio with no
 * `name`, or an empty one, is in no group; nor is an ARIA `role="radio"`.
 *
 * The producer holds the live element, so it decides membership here and
 * records the key on `interaction.radioGroup`; `getTabSequence` only compares
 * keys. Two radios share a key exactly when they share a group.
 */

import { getNodeId } from "../utils/id-generator.js";

import { safeGetAttribute, safeRootNode, safeTagName } from "./clobber-safe.js";

/** The group key of `element`, or undefined when it is in no group. */
export function radioGroupKey(element: Element): string | undefined {
  try {
    if (safeTagName(element).toLowerCase() !== "input") return undefined;
    const type = (safeGetAttribute(element, "type") ?? "").toLowerCase();
    if (type !== "radio") return undefined;
    const name = safeGetAttribute(element, "name");
    if (!name) return undefined;
    const root = safeRootNode(element);
    const rootKey =
      typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot
        ? getNodeId(root.host)
        : "";
    const form = (element as HTMLInputElement).form;
    const formKey = form ? getNodeId(form) : "";
    return `${rootKey}|${formKey}|${name}`;
  } catch {
    return undefined;
  }
}
