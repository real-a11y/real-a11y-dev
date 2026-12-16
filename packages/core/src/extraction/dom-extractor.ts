import type { SemanticNode, ExtractionResult } from "../types.js";

import { collapseAscii, trimAscii } from "../utils/ascii-whitespace.js";
import { ElementRefMap, ELEMENT_REF_MAP_SHAPE } from "../utils/element-ref.js";
import { getNodeId } from "../utils/id-generator.js";
import { realmSingleton } from "../utils/realm-singleton.js";
import { treeSource } from "../utils/tree-source.js";

import {
  accessibleName,
  barrierText,
  computeAccessibleDescription,
  getDirectTextContent,
  labelledByText,
  labelsText,
  svgTitle,
  textOf,
  type ControlRead,
  type NameSource,
  type NameWalk,
} from "./accessible-name.js";
import { getAriaProperties } from "./aria-properties.js";
import { getAriaStates } from "./aria-states.js";
import { isAriaHiddenValue } from "./aria-tokens.js";
import {
  withholdPopupDescription,
  withReadIndexes,
} from "./choice-withholding.js";
import {
  safeGetAttribute,
  safeNodeType,
  safeOwnerDocument,
  safeTagName,
} from "./clobber-safe.js";
import { isEditingHost } from "./editing.js";
import { getActions } from "./element-actions.js";
import { cutExcluded, exclusionOf } from "./exclude.js";
import {
  getAnnouncedValue,
  type DescendantTextMemo,
  getDescendantText,
  MEDIA_TAGS,
  TEXT_INPUT_TYPES,
} from "./field-text.js";
import { flatChildNodes, flatChildren } from "./flat-tree.js";
import { hostsNestedDocument, isFocusable } from "./focusability.js";
import { readGeneratedText } from "./generated-content.js";
import { getHeadingLevel } from "./heading-level.js";
import * as host from "./host-names.js";
import { getKeyAttributes } from "./key-attributes.js";
import { hasCaptionsTrack } from "./media-tracks.js";
export { isTextVisible } from "./name-spacing.js";
import { isNameFromContentHost, skipsOwnTextFallback } from "./name-hosts.js";
import {
  childTextWalk,
  hiddenChildText,
  NAMED_WIDGET_ROLES,
  needsSpaceAround,
  rootTextVisible,
  isAriaHiddenChild,
} from "./name-spacing.js";
import { PANEL_HOST_ATTRIBUTE } from "./overlay-reach.js";
import { resolveEffectiveRoot } from "./overlay-scope.js";
import {
  getCachedComputedStyle,
  getImplicitRole,
  isHiddenFromAT,
  isSubtreeHidden,
  type StyleCache,
} from "./role-map.js";
import { markScrollerStop } from "./scroller-stop.js";
import { warnSkippedElement } from "./skipped-element.js";
import { isVisuallyHidden } from "./sr-only.js";
import { stopFacets } from "./stop-facets.js";
import {
  choiceFacet,
  nameText,
  newNameRun,
  type NameRun,
  type RedactInputOption,
} from "./strict-mode.js";
import { getOwnText, readsTextRuns } from "./text-runs.js";
import { isOwnVisibilityHidden } from "./visibility.js";

// The text-run reads live in text-runs.ts; this stays importable from here,
// where the live extractor already finds it.
export { textRunHost } from "./text-runs.js";

// The states an element carries live in aria-states.ts; these stay importable
// from here, where every caller already finds them.
export { expandedState, nativeStates } from "./aria-states.js";
export { KEY_ATTRIBUTES } from "./key-attributes.js";
export {
  OVERLAY_CANDIDATE_SELECTOR,
  containsOverlaySignal,
  countsAsOverlay,
  isModal,
  isOverlaySignal,
  resolveEffectiveRoot,
} from "./overlay-scope.js";

export { PANEL_HOST_ATTRIBUTE } from "./overlay-reach.js";
export type { RedactInputOption } from "./strict-mode.js";

// A field's text and value reads live in field-text.ts; these stay importable
// from here, where every caller already finds them.
export {
  fieldValueOwner,
  finishAnnouncedValue,
  getAnnouncedValue,
  getDescendantText,
  ignoresChildText,
  PAGE_STATE_VALUE_ROLES,
  RANGE_VALUE_ROLES,
  STATE_ONLY_ROLES,
} from "./field-text.js";

/** Tags to skip entirely during extraction */
// track/source are media/picture metadata: HTML-AAM gives them no role and
// no browser emits accessibility nodes for them. Their a11y-relevant signal
// (does this video ship captions?) is hoisted onto the media element itself
// as the `captions` property instead.
const SKIP_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "head",
  "track",
  "source",
]);

/**
 * Media elements. Their light-DOM children are fallback content that modern
 * browsers never render (and <track>/<source> metadata), so the walk does
 * not descend into them — mirroring Chromium's tree, where a media element's
 * only children are its user-agent shadow-DOM controls, which live in a
 * closed shadow root no light-DOM extractor can reach.
 */

// Which elements name themselves, or an owner, from content lives in
// name-hosts.ts; these stay importable from here, where every caller finds them.
export {
  htmlAamNameOwner,
  isNameBarrierElement,
  isNameFromContentHost,
} from "./name-hosts.js";

/**
 * What a descendant lends an ancestor's name ahead of its content, or `null`
 * when it has nothing of its own and its content is walked instead. Accname
 * §2F.iii computes each child's text alternative "beginning with step 2", and
 * Chromium does: `<a href="/"><img alt="Home"></a>` is link "Home",
 * `<button><span aria-label="Close">×</span></button>` is button "Close".
 *
 * - An image lends its name and never its content: its aria-labelledby or
 *   aria-label, its alt, an SVG's `<title>`, or its title; a nameless one lends
 *   "". Chromium reads `<button><span role="img">★</span> Favourite</button>`
 *   as "Favourite" and `<button><svg><text>Go</text></svg></button>` as an
 *   unnamed button. A presentational image (`<img alt="">`, `role="none"`) is
 *   not an image here, and has no content either.
 * - Anything else lends its aria-labelledby, outside a reference traversal,
 *   when that names anything, else its aria-label when it isn't blank. Its
 *   title is ignored: `<a href="/"><span title="Home"></span></a>` is an
 *   unnamed link in Chromium.
 *
 * Each element is read once, under the visit-once rule in
 * computeRawAccessibleName: outside a reference traversal, one this
 * computation has already read lends "". So `<a href="/"><svg
 * aria-labelledby="t"></svg><span id="t">Docs</span></a>` is "Docs" in
 * Chromium, not "Docs Docs": the svg's reference read the span first.
 */
export function textAlternative(
  element: Element,
  role: string,
  run: NameRun,
  styleCache: StyleCache | null | undefined,
  walk: NameWalk,
): string | null {
  if (role === "img") {
    return computeAccessibleName(element, run, styleCache, walk.inReference);
  }
  if (run.visited.has(element) && !walk.inReference) return "";
  run.visited.add(element);
  if (!walk.inReference) {
    const labelledBy = labelledByText(element, run, styleCache);
    if (labelledBy) return labelledBy;
  }
  return trimAscii(safeGetAttribute(element, "aria-label") ?? "") || null;
}

/**
 * Recursive text-content walker for accessible name/description computation.
 *
 * Per WAI-ARIA accname-1.2 §4.3.2 step 2A, hidden subtrees contribute the
 * empty string. Skip element descendants that are aria-hidden, hidden,
 * inert, or display/content-visibility-hidden. `visibility: hidden` and
 * `collapse` drop only an element's own text (see {@link TextVisibility}). A skipped descendant
 * that still RENDERS contributes a separator even so, because its box keeps the
 * text either side of it apart — see {@link needsSpaceAround}. (A skipped child
 * is not recursed into, so a `display: contents` one whose own children render
 * blocks contributes no separator; obscure, and left as is.)
 *
 * Also skips descendants whose computed role is in `NAME_BARRIER_ROLES` —
 * see the set's docstring for the reasoning (treeitem-in-group, nested
 * widgets, etc.).
 *
 * Every other child lends its own text alternative ahead of its content
 * (accname §2F.iii): its aria-labelledby, its aria-label, an image's alt — see
 * {@link textAlternative}. Only a child with none of those is walked for its
 * text.
 *
 * Walks `flatChildNodes`, which gives a closed `<details>` its summary alone.
 * Its body isn't hidden by any style on its own nodes (a UA slot does it), so
 * the per-child hidden check couldn't catch it: a bare text node there would
 * otherwise leak into the name.
 *
 * The root element itself is NOT checked — callers reach this with an
 * element that is either already exposed to AT (name-from-content) or
 * directly referenced by aria-labelledby / a host-language label (the
 * spec's "directly referenced" carve-out).
 */
export function getAccessibleTextContent(
  element: Element,
  run: NameRun,
  styleCache?: StyleCache | null,
  walk: NameWalk = {},
): string {
  const textVisible = rootTextVisible(walk, element, styleCache);
  const read: ControlRead = { ...walk, styleCache };
  // accname 2F: generated content, and the rendered `text-transform`.
  const gen = readGeneratedText(element, textVisible !== false, styleCache);
  let text = gen.before;
  for (const child of flatChildNodes(element)) {
    const type = safeNodeType(child);
    if (type === Node.TEXT_NODE) {
      if (textVisible !== false) text += gen.transform(nameText(child, run));
    } else if (type === Node.ELEMENT_NODE) {
      const childEl = child as Element;
      // A child that cannot be read costs its own text, not the host's name.
      // The walk's per-element boundary skips an element that throws, but a
      // throw here lands on the HOST being named, so the heading, link or
      // button went with everything in it. A `<form>` whose controls shadow
      // what is read of it does that: `<input name="nodeType">` lets the walk
      // into the form, and a second control named `getAttribute` throws once
      // it is in. Skip that element, as the boundary would.
      try {
        const childStyle = getCachedComputedStyle(childEl, styleCache);
        // Checked before aria-hidden so that `display: none` and `[hidden]`,
        // which generate no box, contribute no separator either — Chromium reads
        // `<h1>Save<div style="display:none">x</div>now</h1>` as "Savenow".
        //
        // Known gap, left alone deliberately: `inert` and
        // `content-visibility: hidden` are hidden from AT but still RENDER, so
        // Chromium spaces across them ("Save now") where this returns "Savenow".
        // Closing it means teaching this check to tell the two kinds of hidden
        // apart — a different question from how a child's box spaces its
        // neighbours, and one that predates this rule, so it is its own change.
        // Chromium's tree puts an area under its image, never under the element
        // its map sits in, so it adds nothing to that element's name — and no
        // separator either: it renders no box of its own. Checked before
        // `isSubtreeHidden`, which for an `<area>` goes looking for the image
        // using its map; the answer cannot change the outcome here.
        if (childEl.localName === "area") continue;
        if (
          walk.inReference !== "hidden" &&
          isSubtreeHidden(childEl, childStyle)
        )
          continue;
        // A child that has a box of its own separates the text either side of it
        // whether or not it contributes any text — Chromium reads
        // `<h1>Save<div aria-hidden="true">x</div>now</h1>` as "Save now".
        const spaced = needsSpaceAround(childEl, childStyle);
        if (isAriaHiddenChild(childEl, walk)) {
          if (spaced) text += " ";
          continue;
        }
        const role = getImplicitRole(childEl);
        // `visibility: hidden` / `collapse` (accname §2A). Its box still keeps
        // its neighbours apart, and a descendant may be visible again, but it
        // lends no alternative of its own: no aria-label, no widget name.
        const childWalk = childTextWalk({ ...walk, textVisible }, childStyle);
        if (childWalk.textVisible === false) {
          text += hiddenChildText(childEl, spaced, () =>
            getAccessibleTextContent(childEl, run, styleCache, childWalk),
          );
          continue;
        }
        // Named widgets contribute their computed name (accname §2F.iii). One
        // named by its text is spaced by the same box rule as everything else:
        // Chromium reads `<h2>Signed in as <a href="/u">Ada</a>'s profile</h2>`
        // as "Signed in as Ada's profile", not "… Ada 's profile", and only
        // spaces the link when it renders as its own block. One named by an
        // attribute is always spaced, like any other attribute-borne text
        // (see textAlternative): `<h2>Go to<a href="/" aria-label="Home">H</a>now</h2>`
        // is "Go to Home now", the same link named by its text "Go toHomenow".
        if (NAMED_WIDGET_ROLES.has(role)) {
          const source: NameSource = {};
          const named = computeAccessibleName(
            childEl,
            run,
            styleCache,
            walk.inReference,
            source,
          );
          // An editing host takes no name from its own content, but Chromium
          // still reads that text into an ancestor's name:
          // `<h2>Before <button contenteditable>Save</button></h2>` is
          // heading "Before Save".
          const name =
            named ||
            (isEditingHost(childEl)
              ? getAccessibleTextContent(childEl, run, styleCache, walk)
              : "");
          text += spaced || (named && !source.fromContent) ? ` ${name} ` : name;
          continue;
        }
        // A barrier's box keeps its neighbours apart even when it lends no
        // text: Chromium reads `<h1>Save<input>now</h1>` as "Save now".
        const barrier = barrierText(childEl, role, run, read);
        if (barrier !== null) {
          text += spaced ? ` ${barrier} ` : barrier;
          continue;
        }
        const alternative = walk.textOnly
          ? null
          : textAlternative(childEl, role, run, styleCache, walk);
        if (alternative !== null) {
          // Spaced whatever the box: Chromium reads `<a><img alt="Help">center</a>`
          // as "Help center" and `<a><span aria-label="Docs">D</span>site</a>`
          // as "Docs site". A nameless image lends no text, only its box.
          text += alternative ? ` ${alternative} ` : spaced ? " " : "";
          continue;
        }
        const inner = getAccessibleTextContent(
          childEl,
          run,
          styleCache,
          childWalk,
        );
        // Padded per accname §2F, which appends each descendant's result "with a
        // space"; the final normalization collapses the doubles. A child that
        // flows inline is NOT padded, because that is what Chromium reads:
        // `<button><span>Sa</span><span>ve</span></button>` is one word "Save",
        // while `<button><div>Save</div><div>now</div></button>` is "Save now".
        // The pad does not depend on `inner`: an empty block still separates its
        // neighbours ("Save<div></div>now" is "Save now").
        text += spaced ? ` ${inner} ` : inner;
      } catch (error) {
        warnSkippedElement(childEl, error);
      }
    }
  }
  return text + gen.after;
}

/** Compute the accessible name for an element (simplified) */
/**
 * Accessible name, whitespace-normalized as Chromium and the AccName WPT
 * text-node cases do: collapse runs of ASCII whitespace — including the stray
 * newlines/indentation some pages leave inside their markup — to a single
 * space, and trim ASCII whitespace only, so a U+00A0 is kept. Normalizing
 * at this single source means every surface (panel, search, serializer,
 * snapshots) sees the same clean name.
 */
export function computeAccessibleName(
  element: Element,
  run: NameRun,
  styleCache?: StyleCache | null,
  inReference: boolean | "hidden" = false,
  source?: NameSource,
): string {
  return collapseAscii(
    computeRawAccessibleName(element, run, styleCache, inReference, source),
  );
}

function computeRawAccessibleName(
  element: Element,
  run: NameRun,
  styleCache: StyleCache | null | undefined,
  inReference: boolean | "hidden",
  source: NameSource | undefined,
): string {
  // accname visit-once guard (§4.3.2): an element the current name computation
  // has already read contributes the empty string when reached again.
  // Without this, an aria-labelledby that points at an ancestor containing the
  // element cycles between labelledby resolution and name-from-content until
  // the stack overflows (seen on real pages, e.g. the mercadolibre signup).
  //
  // Not inside a reference traversal, where Chromium skips it too: an element
  // two IDREFs reach is read for each, so `aria-labelledby="a a"` over
  // `<span id="a">Pick <a href="/">Docs</a></span>` is "Pick Docs Pick Docs".
  // That cannot cycle. A traversal follows no aria-labelledby (step 1), and
  // the only way out of the subtree it walks is a control's <label> (step 4),
  // whose content is read with this guard on.
  if (run.visited.has(element) && !inReference) return "";
  run.visited.add(element);

  // 1. aria-labelledby is resolved before aria-label (accname-1.2 §2B
  //    precedes §2D): concatenate the accessible names of every referenced
  //    IDREF, in order. The visit-once guard above breaks reference cycles.
  //    Not inside another reference traversal, where it is ignored (§2B).
  if (!inReference) {
    const labelledBy = labelledByText(element, run, styleCache);
    if (labelledBy) return labelledBy;
  }

  // 2. aria-label, unless it is blank: accname skips one that is only
  //    whitespace, as Chromium does. `<button aria-label=" ">Save</button>` is
  //    "Save", `<img aria-label=" " alt="Home">` "Home".
  const ariaLabel = trimAscii(safeGetAttribute(element, "aria-label") ?? "");
  if (ariaLabel) return ariaLabel;

  const tag = safeTagName(element);

  // 3. alt attribute for images. An empty alt is an intentional "no name"
  //    and stops here — EXCEPT when a `title` is also present. HTML-AAM keeps
  //    such an image exposed (see the img entry in ROLE_MAP) and names it from
  //    the title, so returning "" here would leave an exposed, nameless image.
  //    Scoped to <img>, the element whose role the empty alt also changes;
  //    <area> keeps its existing behaviour.
  if (tag === "img" || tag === "area") {
    const alt = safeGetAttribute(element, "alt");
    const titleNamesEmptyAlt =
      tag === "img" &&
      alt === "" &&
      !!safeGetAttribute(element, "title")?.trim();
    if (alt !== null && !titleNamesEmptyAlt) return alt;
  }

  // 3a. An <svg> is named by its first <title> child (SVG-AAM), after
  //     aria-label: Chromium names `<svg><title>Close</title></svg>` "Close",
  //     and `<svg aria-label="Shut"><title>Close</title></svg>` "Shut".
  if (tag === "svg") {
    const title = svgTitle(element, run, styleCache, { inReference });
    if (title) return title;
  }

  // 4. Label elements for form controls (see labelsText), then 5. a button
  //    input's value or alt (see inputValueName). Steps 4a–4c name other
  //    elements than these, so this order is theirs too.
  const hostName =
    labelsText(element, tag, run, styleCache) ||
    host.inputValueName(element, tag);
  if (hostName) return hostName;

  // 4a. Fieldset and details — accessible name comes from the direct <legend>
  //     or <summary> child.
  const nameChild =
    tag === "fieldset" ? "legend" : tag === "details" ? "summary" : null;
  const nameEl = nameChild && element.querySelector(`:scope > ${nameChild}`);
  if (nameEl)
    return trimAscii(getAccessibleTextContent(nameEl, run, styleCache));

  // 4b. The `label` attribute names an <option> or <optgroup> (HTML-AAM).
  const attrName = host.labelAttributeName(element, tag);
  if (attrName) return attrName;

  // 4c. Table — HTML-AAM names it from `HTMLTableElement.caption`. Hidden
  // captions must not name it (accname §4.3.2 step 2A); an empty caption
  // must fall through so `title` can still win.
  if (tag === "table") {
    const caption = (element as HTMLTableElement).caption;
    if (caption) {
      const hidden =
        isAriaHiddenValue(safeGetAttribute(caption, "aria-hidden")) ||
        isSubtreeHidden(caption, getCachedComputedStyle(caption, styleCache));
      if (!hidden) {
        const t = trimAscii(getAccessibleTextContent(caption, run, styleCache));
        if (t) return t;
      }
    }
  }

  // 8. Recursive text content — ONLY for elements whose ARIA role supports
  //    "name from content" (headings, links, buttons, checkboxes, table cells,
  //    options — see NAMES_FROM_CONTENT_ROLES). NOT for generic containers
  //    (div, span, p) which would grab huge text blobs.
  if (!MEDIA_TAGS.has(tag) && isNameFromContentHost(element)) {
    const fullText = trimAscii(
      getAccessibleTextContent(element, run, styleCache, {
        inReference,
        textOnly: tag === "option",
      }),
    );
    if (fullText) {
      if (source) source.fromContent = true;
      return fullText;
    }
  }

  // Strict mode withheld what a step above read: the name reads `[redacted]`
  // whole, so `title` is no fallback. Left unread, it stays the description it
  // would be beside that name.
  if (run.withheld) return "";

  // 6, 6a, 7. title, an image input's default, placeholder (see tooltipText).
  const tooltip = host.tooltipText(element, tag, source);
  if (tooltip) return tooltip;

  // Media elements never name from content: their light-DOM children are
  // unrendered fallback ("Sorry, your browser doesn't support…") plus
  // <track>/<source> metadata. Without this guard the fallback text leaked
  // in as the accessible name via the direct-text step below. Chromium
  // exposes an unlabeled <video> with an empty name — mirror that.
  if (MEDIA_TAGS.has(tag)) return "";

  // 9. Fallback: the element's own text — for generics and prose, never for
  //    a role only an author can name (see AUTHOR_NAMED_ROLES). For a
  //    sectionheader/sectionfooter that also keeps a byline from making the
  //    header "named" and so kept in the a11y view, where the native producer
  //    drops it as bare. Nor for an editing host: its text is what the user
  //    typed — its VALUE (ADR-0001), which never doubles as its name. Chromium
  //    leaves an editing host of any role unnamed by its content (see
  //    isNameFromContentHost, which gates step 8 the same way).
  const role = getImplicitRole(element);
  if (skipsOwnTextFallback(element, role)) return "";
  // In strict mode, text a user typed is this element's own text alone: the
  // native producer blanks such text runs, so a typed paragraph reads unnamed
  // there, and here. Read through a run of its own, so the element's name
  // isn't `[redacted]`: each text node is asked, which also catches editor
  // text slotted into a shadow tree, where the element itself isn't editable.
  const own = run.redactInput ? newNameRun(true) : null;
  const read = own ? (node: Node) => nameText(node, own) : textOf;
  const ownText = readsTextRuns(role)
    ? trimAscii(getOwnText(element, styleCache, read))
    : getDirectTextContent(element, read);
  if (own?.withheld) return "";
  if (ownText) {
    if (source) source.fromContent = true;
    return ownText;
  }

  return "";
}

/**
 * Get the element reference map — shared across extractions, and across every
 * copy of this package in the realm.
 *
 * The second half is load-bearing. `dispatch()` in `@real-a11y-dev/testing`
 * turns a node id back into a live `Element` through this map, and the
 * extraction that filled it usually happened in a different package. Every
 * published package bundles its own copy of the engine, so a per-module map
 * means the reader looks in one object and the writer wrote to another: the
 * lookup misses and the action silently does nothing.
 */
export function getElementRefs(): ElementRefMap {
  return realmSingleton(
    "element-refs",
    ELEMENT_REF_MAP_SHAPE,
    () => new ElementRefMap(),
  );
}

/**
 * Resolve the element that actually holds focus in `doc`, or `null` when
 * nothing meaningful does.
 *
 * Two normalizations matter:
 *  - Focus resting on `<body>`/`<html>` (or `null`) is the *absence* of focus,
 *    not "the body is focused" — treat it as none, so a fresh page produces no
 *    marker and committed snapshots don't churn.
 *  - `document.activeElement` reports the shadow *host* when focus is inside a
 *    shadow tree; descend through nested roots to the real target.
 */
export function resolveFocusedElement(doc: Document | null): Element | null {
  if (!doc) return null;
  let active: Element | null = doc.activeElement;
  if (!active || active === doc.body || active === doc.documentElement) {
    return null;
  }
  while (active.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
}

/**
 * The id of the focused element, kept only if that element was captured as a
 * node in `nodes` (i.e. it's inside the extracted subtree). `findId` is a pure
 * reverse lookup — an element never walked in this extraction has no id here,
 * and a stale id from a prior extraction fails the `nodes.has` membership check.
 */
function focusedNodeId(
  root: Element,
  nodes: Map<string, SemanticNode>,
): string | undefined {
  const el = resolveFocusedElement(safeOwnerDocument(root));
  if (!el) return undefined;
  const id = getElementRefs().findId(el);
  return id && nodes.has(id) ? id : undefined;
}

/**
 * Options for {@link extractDomTree}. Primarily for internal incremental
 * extraction; the public single-argument form is unchanged.
 */
export interface ExtractDomTreeOptions extends RedactInputOption {
  /** Existing nodes map to update in-place. When provided, extraction is partial. */
  nodes?: Map<string, SemanticNode>;
  /** Parent id for the root of this partial extraction. */
  parentId?: string | null;
  /** Depth offset for the root of this partial extraction. */
  baseDepth?: number;
  /** Whether to compute the focused element id. Default true for full extractions. */
  includeFocused?: boolean;
  /**
   * CSS selectors for what to leave out: every match in the root's document,
   * never inside a shadow root or a frame, goes with everything under it. The
   * tree's `source.exclude` says what was left out. A whole extraction only:
   * a partial one ignores it. Throws on a string that is not a selector.
   */
  exclude?: readonly string[];
}

/** What one extraction carries to every node it builds. */
interface Extraction {
  /** Fresh per extraction: styles may change between two of them. */
  readonly styleCache: StyleCache;
  readonly redactInput: boolean;
  /** Fresh per extraction, like `styleCache`: an ancestor's preview reuses its children's. */
  readonly descendantText: DescendantTextMemo;
}

/**
 * Build the semantic node for `element`, or return `null` to skip it (and,
 * by extension, its subtree).
 *
 * The whole body runs inside a try/catch so that a single pathological
 * element cannot abort the ENTIRE extraction. The reported crash was DOM
 * clobbering: on a `<form>` (the one element with `[LegacyOverrideBuiltIns]`)
 * a child named `tagName` — `<input name="tagName">` — shadows
 * `element.tagName`, so `.toLowerCase()` threw, and with no per-element
 * boundary the walk unwound completely and the panel hung on "Connecting to
 * page…" forever. The targeted guards (`getAttribute("id")`, the `safe*`
 * reads) defuse the plausible cases; this boundary is the catch-all for the
 * rest — including future unknown clobbering — degrading to "skip this node"
 * instead of losing the whole tree.
 *
 * A shadowed `tagName` or `getAttribute` no longer reaches this boundary: every
 * read of the element being built goes through `safeTagName` and
 * `safeGetAttribute`, so such a form keeps its fields and buttons. The boundary
 * stays for clobbering nobody has found yet.
 *
 * Nothing here mutates `nodes` / the element ref map; the caller commits the node
 * only on success, so a caught element never leaves a half-built node behind.
 */
function buildNode(
  element: Element,
  parentId: string | null,
  depth: number,
  { styleCache, redactInput, descendantText }: Extraction,
): { id: string; node: SemanticNode } | null {
  try {
    const tag = safeTagName(element);
    if (SKIP_TAGS.has(tag)) return null;

    // Skip Semantic Navigator internal elements (highlight overlay, curtain, etc.)
    // Read the id via getAttribute, not the `.id` property: on a <form> (or the
    // legacy named-property elements) a child named `id` clobbers `element.id`
    // to return that element, so `.id.startsWith(...)` would throw a TypeError
    // and crash the whole extraction. getAttribute always yields a string|null.
    if (safeGetAttribute(element, "id")?.startsWith("__sn-")) return null;
    // Through the prototype: every element is asked this, and on a <form>
    // holding `<input name="hasAttribute">` the method is that input.
    if (safeGetAttribute(element, PANEL_HOST_ATTRIBUTE) !== null) return null;

    // Resolve style once for this element — subtree-hidden / visually-hidden /
    // AT-hidden / sr-only all share the declaration via the per-extraction cache.
    const style = getCachedComputedStyle(element, styleCache);

    // Skip entire subtrees of display:none / hidden elements
    if (isSubtreeHidden(element, style)) return null;

    // An `aria-describedby` target is NOT folded into its referrer. A
    // description is a property of the referrer; it does not take the target
    // out of the page. WAI-ARIA 1.2 §7.2 requires an accessible object for a
    // non-hidden element whose id another element references, and Chromium
    // keeps the paragraph, heading or list as a node, so the description text
    // simply appears twice. Hidden targets are skipped above and still feed
    // the referrer's description.

    const id = getNodeId(element);
    const role = getImplicitRole(element);
    // Strict mode decides at the read: what it withholds is never computed.
    const value = redactInput
      ? undefined
      : getAnnouncedValue(element, role, styleCache);
    const actions = getActions(element);
    const focusable = isFocusable(element, style);
    const headingLevel = getHeadingLevel(element);
    const isMedia = MEDIA_TAGS.has(tag);
    const states = getAriaStates(element, role, focusable);

    const node: SemanticNode = {
      id,
      parentId,
      childIds: [],
      depth,
      dom: {
        tagName: tag,
        attributes: getKeyAttributes(element, redactInput),
        ...textPreviews(element, isMedia || redactInput, descendantText),
        isHidden: isVisuallyHidden(element, style),
      },
      a11y: {
        role,
        name: accessibleName(element, styleCache, redactInput),
        description: withholdPopupDescription(
          element,
          computeAccessibleDescription(element, styleCache, redactInput),
        ),
        ...(value !== undefined ? { value } : {}),
        ...choiceFacet(element, role, states, { focusable, redactInput }),
        properties: {
          ...getAriaProperties(element, role, focusable, style),
          ...(headingLevel !== null ? { level: String(headingLevel) } : {}),
          // The walk doesn't descend into media children, so the one
          // a11y-critical signal that lives there — does this media ship
          // a captions/subtitles track? (WCAG 1.2.2) — is hoisted onto
          // the media node itself.
          ...(isMedia
            ? { captions: hasCaptionsTrack(element) ? "true" : "false" }
            : {}),
        },
        isExposedToAT: !isHiddenFromAT(element, style),
      },
      interaction: {
        isInteractive: actions.length > 0,
        actions,
        // A frame is a tab stop, but not `focusable` for states and roles.
        // Chromium cannot focus a `visibility: hidden` element at all, from
        // Tab or from script; `isFocusable()` reads markup only, so the facet
        // says it here. A `visible` child of a hidden parent stays focusable.
        isFocusable:
          (focusable || hostsNestedDocument(element, style)) &&
          // An `<area>` takes no style of its own (its image's decides).
          (tag === "area" || !isOwnVisibilityHidden(element, style)),
        ...stopFacets(element, focusable),
        isEditable:
          (tag === "input" &&
            TEXT_INPUT_TYPES.has(
              (element as HTMLInputElement).type || "text",
            )) ||
          tag === "textarea" ||
          isEditingHost(element),
      },
      ui: {
        expanded: depth < 2,
        highlighted: false,
        matchesFilter: true,
        selected: false,
      },
    };

    return { id, node };
  } catch (error) {
    // One bad element must not take down the walk. Skip it and its subtree;
    // siblings and ancestors still extract.
    warnSkippedElement(element, error);
    return null;
  }
}

/**
 * A node's `dom` text previews. None for media, whose children are unrendered
 * fallback and <track>/<source> metadata: "Sorry, your browser doesn't
 * support…" as a preview would misrepresent what AT renders. None in strict
 * mode either, which keeps what a user typed off every node, as the native
 * producer keeps no previews at all.
 */
function textPreviews(
  element: Element,
  none: boolean,
  memo: DescendantTextMemo,
): Pick<NonNullable<SemanticNode["dom"]>, "textContent" | "descendantText"> {
  return none
    ? { textContent: "", descendantText: "" }
    : {
        textContent: getDirectTextContent(element),
        descendantText: getDescendantText(element, memo),
      };
}

function walk(
  element: Element,
  parentId: string | null,
  depth: number,
  nodes: Map<string, SemanticNode>,
  extraction: Extraction,
): string | null {
  const built = buildNode(element, parentId, depth, extraction);
  if (!built) return null;
  const { id, node } = built;

  // Commit the finished node. Neither map write can throw, so a node that was
  // built successfully is never orphaned by a later failure.
  getElementRefs().set(id, element);
  nodes.set(id, node);

  // Media elements are leaves: their light-DOM children are unrendered
  // fallback content plus <track>/<source> metadata, none of which appear
  // in a real browser tree (Chromium's Video/Audio children are closed
  // UA-shadow controls we cannot reach). The captions signal from <track>
  // is hoisted onto the media node's `captions` property in buildNode.
  if (MEDIA_TAGS.has(node.dom!.tagName)) return id;

  // Walk children. Each child is isolated by buildNode's own boundary, so a
  // single pathological descendant can't take out its siblings or ancestors.
  // `flatChildren` leaves out what the browser doesn't render even though no
  // style on it says so: a light child no slot takes, a hidden slot's
  // assignment, and a closed <details>' body.
  for (const child of flatChildren(element)) {
    const childId = walk(child, id, depth + 1, nodes, extraction);
    if (childId) {
      node.childIds.push(childId);
    }
  }

  // A scroller is a stop only when nothing inside it is, so it is decided here.
  try {
    markScrollerStop(element, node, nodes, {
      styleCache: extraction.styleCache,
      refs: getElementRefs(),
    });
  } catch {
    // A layout read that throws leaves the node as it was.
  }

  return id;
}

/** Extract a complete DOM tree from a root element */
export function extractDomTree(
  root: Element,
  options: ExtractDomTreeOptions = {},
): ExtractionResult {
  const nodes = options.nodes ?? new Map<string, SemanticNode>();
  const isPartial = options.nodes != null;

  const exclusion = exclusionOf(root, isPartial ? [] : options.exclude);
  const startRoot = isPartial
    ? root
    : resolveEffectiveRoot(root, exclusion.elements);
  // Fresh cache per extraction — styles may have changed since the last
  // mutation-triggered run; never reuse across extractDomTree calls.
  // Any truthy value: a privacy switch that a `"1"` left off would fail open.
  const redactInput = Boolean(options.redactInput);
  // One set of indexes for the whole walk (aria-owner.ts, choice-withholding).
  const walkedId = withReadIndexes(startRoot, () =>
    walk(startRoot, options.parentId ?? null, options.baseDepth ?? 0, nodes, {
      styleCache: new WeakMap(),
      descendantText: new WeakMap(),
      redactInput,
    }),
  );

  const excluded = cutExcluded(nodes, startRoot, exclusion, getElementRefs());

  const focusedId =
    (options.includeFocused ?? !isPartial)
      ? focusedNodeId(startRoot, nodes)
      : undefined;
  return {
    nodes,
    // What was left out can be the root itself, with nothing under it left.
    rootId: walkedId && nodes.has(walkedId) ? walkedId : "",
    ...(focusedId ? { focusedId } : {}),
    // Only a whole extraction vouches for its map: a partial one adds to nodes
    // someone else extracted, in whatever mode they used.
    source: treeSource("dom", {
      redactInput: redactInput && !isPartial,
      ...excluded,
    }),
  };
}
