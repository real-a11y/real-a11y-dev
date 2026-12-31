/**
 * The keys CDP never sends, read from the page.
 *
 * Chromium maps `aria-current`, `aria-sort`, the position, index, count and
 * span attributes, and the placeholder to the platform accessibility APIs, but
 * its `Accessibility` domain leaves them out (probed on Chromium 153 to 159).
 * Each native transport already walks the page's DOM once per read; it
 * records the raw strings of {@link NATIVE_PAGE_ATTRIBUTES} there and hands
 * them to {@link nativePageFacets}, which decodes them with the DOM
 * producer's own code (`pageProperties`, `ariaCurrent`), so the two cannot
 * drift.
 *
 * The role is the one the native tree prints, after normalization, so a
 * role-gated key follows Chromium's role.
 */

import {
  PAGE_READ_ATTRIBUTES,
  pageProperties,
} from "../extraction/aria-properties.js";
import { ariaCurrent } from "../extraction/aria-tokens.js";
import type { A11yInfo } from "../types.js";

/** The attributes a native page walk records for {@link nativePageFacets}. */
export const NATIVE_PAGE_ATTRIBUTES: ReadonlySet<string> = new Set(
  PAGE_READ_ATTRIBUTES,
);

/**
 * The {@link NATIVE_PAGE_ATTRIBUTES} among a CDP flat attribute list
 * (`[name, value, name, value, …]`), or `undefined` when the node has none.
 * Kept apart from the `dom` facet's allowlist: these feed `a11y` only.
 *
 * @internal Shared between `core` and the native transports.
 */
export function nativePageAttributes(
  flat: readonly string[],
): Record<string, string> | undefined {
  let out: Record<string, string> | undefined;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    if (NATIVE_PAGE_ATTRIBUTES.has(flat[i]!)) {
      (out ??= {})[flat[i]!] = flat[i + 1]!;
    }
  }
  return out;
}

/**
 * The `current` state and the page-read properties of one native node.
 *
 * @param attributes The node's attributes by name, as the page walk recorded
 *   them (only {@link NATIVE_PAGE_ATTRIBUTES} are read).
 * @param tag Its lowercase tag name.
 * @param role The role the native tree prints for it.
 * @internal Shared between `core` and the native transports.
 */
export function nativePageFacets(
  attributes: Readonly<Record<string, string>>,
  tag: string,
  role: string,
): Pick<A11yInfo, "states" | "properties"> {
  const has = Object.prototype.hasOwnProperty;
  const attr = (name: string): string | undefined =>
    has.call(attributes, name) ? attributes[name] : undefined;
  const states: A11yInfo["states"] = {};
  const current = ariaCurrent(attr("aria-current"));
  if (current !== null) states["current"] = current;
  return { states, properties: pageProperties(attr, tag, role) };
}
