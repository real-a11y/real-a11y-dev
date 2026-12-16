/**
 * The role an element's markup asks for, as Chromium reads it, for an element
 * its tree has no node for: one under `inert` or `aria-hidden`. The walk of
 * the document has the element's attributes and nothing else.
 *
 * The DOM producer's reading of the same attributes is `role-map.ts`, which
 * parts from Chromium where it chooses to: an empty `aria-label` voids no
 * presentational role there. Here Chromium's own answer is the only one that
 * counts: `browser`'s `hidden-page.e2e.test.ts` compares the two.
 *
 * Pure. No transport.
 */

import { parseTabindex } from "../extraction/focusability.js";
import {
  GLOBAL_ARIA_ATTRIBUTES,
  REQUIRED_CONTEXT,
  resolveRoleToken,
} from "../extraction/role-map.js";
import { trimAscii } from "../utils/ascii-whitespace.js";

/** Reads one attribute of an element. */
type ReadAttribute = (name: string) => string | undefined;

/**
 * Global in ARIA 1.1 and deprecated as such in 1.2. Chromium 159 keeps a
 * presentational role that has one of these and no other.
 */
const NOT_GLOBAL_ANY_MORE: ReadonlySet<string> = new Set([
  "aria-disabled",
  "aria-errormessage",
  "aria-haspopup",
  "aria-invalid",
]);

/**
 * The role the element's `role` gives it, or `undefined` when it keeps its
 * own. `hasId` says whether an element in its tree scope has an id.
 *
 * `listitem`, `option` and `treeitem` need a parent this doesn't look for, so
 * they are read as not applying.
 */
export function markupRole(
  read: ReadAttribute,
  hasId: (id: string) => boolean,
): string | undefined {
  let unnamed = false;
  for (const token of (read("role") ?? "").trim().split(/\s+/)) {
    const role = resolveRoleToken(token);
    if (role === undefined || REQUIRED_CONTEXT.has(role)) continue;
    if (role === "none" || role === "presentation") {
      // Once it has skipped an unnamed region, Chromium lets nothing void it.
      return !unnamed && voidsPresentation(read) ? undefined : role;
    }
    if (role !== "region" && role !== "form") return role;
    if (isNamed(read, hasId)) return role;
    unnamed = true;
  }
  return undefined;
}

/**
 * Whether the element keeps its own role over a presentational one: it can
 * take focus, or has a global ARIA attribute, whatever that says.
 */
function voidsPresentation(read: ReadAttribute): boolean {
  const editable = read("contenteditable")?.toLowerCase();
  return (
    parseTabindex(read("tabindex")) !== null ||
    (editable !== undefined &&
      ["", "true", "plaintext-only"].includes(editable)) ||
    GLOBAL_ARIA_ATTRIBUTES.some(
      (name) => !NOT_GLOBAL_ANY_MORE.has(name) && read(name) !== undefined,
    )
  );
}

/** Whether a `region` or a `form` has what Chromium takes for a name. */
function isNamed(read: ReadAttribute, hasId: (id: string) => boolean): boolean {
  return (
    read("title") !== undefined ||
    read("aria-roledescription") !== undefined ||
    trimAscii(read("aria-label") ?? "") !== "" ||
    (read("aria-labelledby") ?? "").trim().split(/\s+/).some(hasId)
  );
}
