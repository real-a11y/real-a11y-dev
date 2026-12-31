/**
 * The one table of `a11y.properties` keys.
 *
 * `A11yInfo.properties` is an open `Record<string, string>`, so nothing stops
 * two producers from spelling a key two ways. This table is what both read:
 * the native transports to decide which Chromium accessibility properties to
 * keep and what to call them, serialize to say which producer carries a key,
 * and the testing adapter to turn a key back into its `aria-*` attribute.
 *
 * Keys are the ARIA attribute name without `aria-`, lowercase (`haspopup`,
 * `roledescription`), the convention `a11y.states` already follows. Values
 * are strings. `valuenow` and `valuetext` are not here on purpose: a value
 * has one home, `a11y.value`, where the sensitivity policy applies.
 */

/** Which tree producer writes a key today. */
export type A11yPropertyProducers = "both" | "dom" | "native";

/** One row of {@link A11Y_PROPERTIES}. */
export interface A11yPropertyInfo {
  /** The `a11y.properties` key. */
  readonly key: string;
  /** The ARIA attribute it comes from, or `null` for a key with no attribute. */
  readonly aria: string | null;
  /** The producers that write it today. */
  readonly producers: A11yPropertyProducers;
  /**
   * Where the native producer reads it from: `"cdp"` (Chromium's accessibility
   * properties, the default) or `"page"` (the attributes its page walk
   * records, for the keys CDP never sends).
   */
  readonly nativeSource?: "cdp" | "page";
}

/** Every key `a11y.properties` carries, with the producers that write it. */
export const A11Y_PROPERTIES: readonly A11yPropertyInfo[] = [
  { key: "level", aria: "aria-level", producers: "both" },
  { key: "valuemin", aria: "aria-valuemin", producers: "both" },
  { key: "valuemax", aria: "aria-valuemax", producers: "both" },
  { key: "haspopup", aria: "aria-haspopup", producers: "both" },
  { key: "keyshortcuts", aria: "aria-keyshortcuts", producers: "both" },
  { key: "roledescription", aria: "aria-roledescription", producers: "both" },
  { key: "orientation", aria: "aria-orientation", producers: "both" },
  { key: "autocomplete", aria: "aria-autocomplete", producers: "both" },
  // Live-region keys sit on the region's root only, never its descendants.
  { key: "live", aria: "aria-live", producers: "both" },
  { key: "atomic", aria: "aria-atomic", producers: "both" },
  { key: "relevant", aria: "aria-relevant", producers: "both" },
  { key: "multiselectable", aria: "aria-multiselectable", producers: "both" },
  // CDP never sends these, so native reads them from the page walk each
  // transport already makes (`nativePageFacets`), and decodes them as the DOM
  // producer does.
  {
    key: "posinset",
    aria: "aria-posinset",
    producers: "both",
    nativeSource: "page",
  },
  {
    key: "setsize",
    aria: "aria-setsize",
    producers: "both",
    nativeSource: "page",
  },
  { key: "sort", aria: "aria-sort", producers: "both", nativeSource: "page" },
  {
    key: "colindex",
    aria: "aria-colindex",
    producers: "both",
    nativeSource: "page",
  },
  {
    key: "colcount",
    aria: "aria-colcount",
    producers: "both",
    nativeSource: "page",
  },
  {
    key: "colspan",
    aria: "aria-colspan",
    producers: "both",
    nativeSource: "page",
  },
  {
    key: "rowindex",
    aria: "aria-rowindex",
    producers: "both",
    nativeSource: "page",
  },
  {
    key: "rowcount",
    aria: "aria-rowcount",
    producers: "both",
    nativeSource: "page",
  },
  {
    key: "rowspan",
    aria: "aria-rowspan",
    producers: "both",
    nativeSource: "page",
  },
  {
    key: "placeholder",
    aria: "aria-placeholder",
    producers: "both",
    nativeSource: "page",
  },
  { key: "captions", aria: null, producers: "dom" },
];

/**
 * Chromium's accessibility property names that differ from the key, mapped to
 * it. Every other CDP name is already its key.
 */
export const CDP_PROPERTY_KEYS: Readonly<Record<string, string>> = {
  hasPopup: "haspopup",
};

const BY_KEY: ReadonlyMap<string, A11yPropertyInfo> = /* @__PURE__ */ new Map(
  A11Y_PROPERTIES.map((row) => [row.key, row]),
);

/** The row for a key, or `undefined` for a key the table doesn't list. */
export function a11yPropertyInfo(key: string): A11yPropertyInfo | undefined {
  return BY_KEY.get(key);
}

/**
 * The ARIA attribute a key was read from, or `null` when it has none
 * (`captions`) or the table doesn't list it.
 */
export function ariaAttributeOfProperty(key: string): string | null {
  return BY_KEY.get(key)?.aria ?? null;
}

/**
 * The `a11y.properties` key for a Chromium accessibility property name, or
 * `undefined` when that property is not one the native transports keep.
 * `valuenow` and `valuetext` are never kept.
 */
export function nativePropertyKey(cdpName: string): string | undefined {
  const key = Object.prototype.hasOwnProperty.call(CDP_PROPERTY_KEYS, cdpName)
    ? CDP_PROPERTY_KEYS[cdpName]!
    : cdpName;
  const row = BY_KEY.get(key);
  // A `"page"` key is read from the page, never from CDP: if a later Chromium
  // starts sending one, the page read still decides.
  return row && row.producers !== "dom" && row.nativeSource !== "page"
    ? key
    : undefined;
}

/**
 * The keys of {@link A11yInfo.relations}: the IDREF relations a tree resolves
 * to node ids. `owns` (structure) and `labelledby`/`describedby` (the name and
 * the description) are not here on purpose.
 */
export type RelationKey =
  "controls" | "details" | "errormessage" | "flowto" | "activedescendant";

/** Every {@link RelationKey}, with the ARIA attribute each one is read from. */
export const RELATION_ATTRIBUTES: Readonly<Record<RelationKey, string>> = {
  controls: "aria-controls",
  details: "aria-details",
  errormessage: "aria-errormessage",
  flowto: "aria-flowto",
  activedescendant: "aria-activedescendant",
};

/** The relation keys, in the order a tree lists them. */
export const RELATION_KEYS: readonly RelationKey[] = [
  "controls",
  "details",
  "errormessage",
  "flowto",
  "activedescendant",
];
