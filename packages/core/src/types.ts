import type { RelationKey } from "./a11y-properties.js";

/** Action types that can be dispatched on a tree node */
export type ActionType =
  | "click"
  | "focus"
  | "type"
  | "submit"
  | "navigate"
  | "toggle"
  | "select"
  | "scroll"
  | "increment"
  | "decrement";

/** Which tree representation to display */
export type TreeViewMode = "dom" | "a11y" | "tab";

/** Quick filter for node roles */
export type RoleFilter =
  "heading" | "link" | "button" | "form" | "landmark" | "image" | null;

/** DOM-specific properties of a node */
export interface DomInfo {
  tagName: string;
  attributes: Record<string, string>;
  /** Text directly inside this element (text-node children only). */
  textContent: string | null;
  /**
   * Recursive text content of the element, truncated. Captures text from
   * descendants — including text nested inside spans, presentational
   * wrappers, and other non-text-bearing tags. Useful as a panel preview
   * for elements whose accessible name is empty by spec (`<code>`,
   * `<pre>`, `<svg>` containing `<text>`, etc.) but which carry
   * meaningful text content.
   */
  descendantText: string;
  isHidden: boolean;
  /**
   * A CSS locator for this element, when the producer computed one ahead of
   * time. The DOM producer leaves this unset — it derives a locator on demand
   * from the live element. The native producer has no live element (it runs in
   * Node), so it computes the path while walking the CDP document snapshot and
   * carries the result here; without it, native findings have no locator at
   * all and `audit` loses the "where" half of its output.
   */
  locator?: string;
}

/** Accessibility-specific properties of a node */
export interface A11yInfo {
  role: string;
  name: string;
  description: string;
  /**
   * The value a screen reader announces for a field (ADR-0001): a text
   * field's or editor's text, a `<select>`'s selected option label, a range
   * widget's `aria-valuetext` else `valuenow`. Absent when the node has none
   * or it is empty. A sensitive field (`type="password"`, a credential or
   * payment `autocomplete`) that holds anything reads `"[redacted]"`.
   * Whitespace-collapsed, capped at 240 characters.
   *
   * Distinct from the DOM producer's `dom.attributes.value`, the raw DOM value
   * (`"es"` where this is `"Spain"`).
   */
  value?: string;
  /**
   * Set by the DOM producer on a focusable node that is one of the items a
   * sensitive field's choice is made among (ADR-0001): an option or radio in
   * its popup, a day button in a date grid there, or any node there whose
   * choice state is withheld (a pressed button, a selected tab); in strict
   * mode also an option in any choice field. Its choice states are withheld already, but
   * singling it out says which choice is made: the one tab stop of a
   * roving-tabindex list box is its chosen option. So a view that singles a
   * node out, as the tab order does (`getTabSequence`), withholds its name.
   * The native producers don't set it: the tab order is the DOM producer's.
   */
  choiceWithheld?: true;
  states: Record<string, string | boolean>;
  /**
   * Descriptive ARIA properties, keyed by the ARIA attribute name without
   * `aria-`, lowercase (`haspopup`, `roledescription`, `level`), with string
   * values: integers in decimal, tokens lowercase. A key that is absent was
   * not set, or does not apply. `A11Y_PROPERTIES` (`a11y-properties.ts`) is
   * the one table of keys and of which producer writes each; a producer
   * carries a subset of it. `valuenow` and `valuetext` are never keys: a value
   * has one home, {@link A11yInfo.value}. States (`checked`, `modal`, `multiline`) live in
   * {@link A11yInfo.states}.
   */
  properties: Record<string, string>;
  /**
   * The IDREF relations (`aria-controls`, `aria-details`, `aria-errormessage`,
   * `aria-flowto`, `aria-activedescendant`) as resolved tree-node ids, never
   * the author's own ids. Each key holds a list in author order, duplicates
   * kept (`aria-controls="a nope b a"` gives `[a, b, a]`); `activedescendant`
   * holds at most one id.
   *
   * A target that is hidden, missing, outside the tree's root or in another id
   * scope is dropped (Core-AAM 1.2 §3.6.2: "When the referenced object is not
   * exposed in the accessibility tree ... the reference is null"). A key is
   * absent when no target resolves, and `relations` is absent when no key is
   * set: never an empty list. `errormessage` is set only while the source is
   * invalid (WAI-ARIA 1.2: user agents MUST NOT expose it for
   * `aria-invalid="false"`). Both producers resolve an IDREF attribute in the
   * source's own id scope; ARIA element reflection is not followed. Every id
   * is a key of the same tree's `nodes`, in every view. A link to one
   * item of a withheld choice is dropped under any key (ADR-0001); a link to the
   * popup around the items stays.
   *
   * `owns`, `labelledby` and `describedby` are not relations here: structure,
   * the name and the description carry them already.
   */
  relations?: Partial<Record<RelationKey, string[]>>;
  isExposedToAT: boolean;
}

/** Interaction capabilities of a node */
export interface InteractionInfo {
  isInteractive: boolean;
  actions: ActionType[];
  isFocusable: boolean;
  isEditable: boolean;
  /**
   * DOM producer only: an opaque key shared by exactly the native
   * `<input type="radio">` elements of one HTML radio button group (same tree,
   * same form owner, same non-empty `name`, case-sensitive). Absent on an
   * unnamed radio, a `role="radio"` element and every other node. Tab stops
   * once per group, which `getTabSequence` applies. Compare keys for equality
   * only; the format is not a promise.
   */
  radioGroup?: string;
  /**
   * DOM producer only: set on a native radio that is checked, whatever role
   * the author gave it (a `role="button"` radio records `pressed`, not
   * `checked`). `getTabSequence` stops on it for its group. Absent where the
   * choice is withheld (ADR-0001), as `a11y.states.checked` is.
   */
  radioChecked?: true;
  /**
   * DOM producer only: set on a radio whose group's one tab stop is a radio
   * that `exclude` left out. Tab still goes to that one, so none of the
   * group's radios in this tree is a stop.
   */
  radioStopLeftOut?: true;
  /**
   * DOM producer only: set on a focusable node that is itself, or sits inside,
   * an element with `aria-hidden="true"`. Keyboard focus reaches it and a
   * screen reader announces nothing: a ghost stop. The a11y view drops such a
   * node, so only a DOM-view tree holds one.
   */
  ariaHidden?: true;
}

/** UI state for the tree view (not serialized) */
export interface NodeUIState {
  expanded: boolean;
  highlighted: boolean;
  matchesFilter: boolean;
  selected: boolean;
}

/** Which producer built a tree — DOM walk (core) or native CDP tree (browser). */
export type TreeProducerKind = "dom" | "native";

/** One selector of an `exclude` list, and what it matched. */
export interface ExcludedSelector {
  /** The CSS selector, as the caller gave it. */
  selector: string;
  /** How many elements of the page it matched. `0` when there were none: the
   *  list still says what was looked for. */
  elements: number;
}

/**
 * Provenance of an extracted tree, stamped once per {@link ExtractionResult}
 * (not per node). Serializers/snapshots render it into their header so a
 * DOM-produced baseline and a native-produced one are never silently compared.
 */
export interface TreeSource {
  producer: TreeProducerKind;
  /** Chromium milestone the tree was read from, when `producer === "native"`. */
  chrome?: string;
  /**
   * Built in strict mode (`redactInput`): field values and editor text are
   * withheld, from names too (`RedactInputOption` in core's
   * extraction/strict-mode.ts has the full list). Set by both producers, on a
   * whole read only. A serializer asked for strict mode refuses a tree
   * without it, since names can't be redacted after the fact.
   */
  redactInput?: true;
  /**
   * The document the tree was read from, when `producer === "native"`: the
   * main frame's loader id, which Chromium mints afresh for every navigation,
   * a reload included, and keeps across a same-document one. Two reads with
   * the same value came from one document even when they share no element,
   * as when a modal dialog makes the rest of the page inert. Absent when the
   * read couldn't tell, such as a navigation landing mid-read.
   */
  document?: string;
  /**
   * The CSS selector a native tree was scoped to, when its caller asked for
   * one element and what it holds rather than the whole document. The tree's
   * root is then that element's row. Absent on a whole-document read, so
   * anything that reasons about the page as a whole (a missing `<h1>`, a
   * modal dialog hiding the rest) can tell that such a tree never held it.
   * The DOM producer doesn't set it: its root's own element says the same.
   */
  root?: string;
  /**
   * What the caller left out: each selector of its `exclude` list, with how
   * many elements it matched. Every match is gone from the tree with
   * everything under it, so whoever reads the tree can see that it is not all
   * of the page. It is still the page's tree, not one element's: a missing
   * `<h1>` is missing from what was asked about. Absent when nothing was
   * asked to be left out.
   */
  exclude?: readonly ExcludedSelector[];
  /**
   * Whether an open modal dialog hides any of the page that was asked about,
   * where what `exclude` left out is why the tree would say otherwise.
   * `true`: one does, and the dialog is what went, so a missing `<h1>` would
   * read as the page's when the page was never there to look at. `false`:
   * none does. What went was all there was beside the dialog, or all that
   * was hidden behind it, so what is left would read as a page hidden.
   * Absent when the tree itself shows which. Both producers say it, of a
   * whole page's tree.
   */
  behindModal?: boolean;
  /**
   * Focus is on something the tree leaves out, so a tree with no
   * `focusedId` doesn't mean nothing is focused, and a diff can't call it
   * focus lost. Set by the native producer.
   */
  focusLeftOut?: true;
}

/**
 * The fundamental node in both tree views.
 *
 * `a11y` is the product and is always present. `dom`, `interaction`, and `ui`
 * are **optional facets**: the DOM producer (this package's extractors) fills
 * all of them, but a native producer (`@real-a11y-dev/browser`, over CDP) has
 * no light-DOM element to attach `dom`/`interaction` to for UA-internal nodes,
 * and `ui` is panel-only. Consumers that only ever run the DOM producer
 * (jsdom tests, the in-page panel, the extension content script) may treat
 * these as present; anything that could receive a native tree must guard.
 */
export interface SemanticNode {
  id: string;
  parentId: string | null;
  childIds: string[];
  depth: number;
  a11y: A11yInfo;
  /** Present for the DOM producer; absent for native nodes with no backing DOM. */
  dom?: DomInfo;
  /** Present when a backend can target this node; absent for read-only native nodes. */
  interaction?: InteractionInfo;
  /** Panel-only view state; never serialized, absent outside the tree UI. */
  ui?: NodeUIState;
}

/**
 * A {@link SemanticNode} with every facet guaranteed present — what the DOM
 * producer always emits. Surfaces that only ever render DOM-produced trees
 * (the in-page tree panel, the extension content script) can narrow to this
 * once at their boundary and then read `dom` / `interaction` / `ui` without
 * per-site guards. A native (CDP) producer never yields these.
 */
export interface DomSemanticNode extends SemanticNode {
  dom: DomInfo;
  interaction: InteractionInfo;
  ui: NodeUIState;
}

/** Result of extracting a tree from the DOM */
export interface ExtractionResult {
  nodes: Map<string, SemanticNode>;
  rootId: string;
  /**
   * Node id of the element that held focus at extraction time, if that element
   * is present in this tree. Absent when focus rested on `<body>`/`<html>`
   * (nothing meaningfully focused) or the focused element lies outside the
   * extracted subtree. Serializers render it as a trailing `[focused]` marker.
   */
  focusedId?: string;
  /** Which producer built this tree — stamped into snapshot/baseline headers. */
  source: TreeSource;
}

/** Request to perform an action on a node */
export interface ActionRequest {
  nodeId: string;
  action: ActionType;
  payload?: Record<string, unknown>;
}

/** Result of dispatching an action */
export interface ActionResult {
  success: boolean;
  error?: string;
  requiresInput?: boolean;
  inputType?: string;
}

/** Mutation event from DOM observation */
export interface TreeMutation {
  type: "added" | "removed" | "changed";
  nodeId: string;
  parentId?: string;
}

/** Change payload passed to a {@link DomObserver} callback.
 *
 * Includes the underlying MutationRecords and any synthetic dirty roots
 * (for example, form-control input events that MutationObserver cannot see).
 * Consumers that don't need incremental data can ignore the argument.
 */
export interface TreeChange {
  mutations?: MutationRecord[];
  /** Synthetic dirty roots for changes that don't produce MutationRecords. */
  dirtyRoots?: Element[];
  /** If true, the consumer should not attempt an incremental update. */
  full?: boolean;
}

/** Configuration for the Semantic Navigator */
export interface SemanticNavigatorConfig {
  /** Element whose subtree is extracted and displayed. */
  root: Element;
  /** Element the tree view is mounted into. */
  container: Element;
  /** Which tree representation to start on. Default "a11y". */
  viewMode?: TreeViewMode;
  /** Whether interactive actions (click/submit/etc.) are dispatched. Default true. */
  interactive?: boolean;
  /** Theme. Default "auto". */
  theme?: "light" | "dark" | "auto";
  /**
   * How to mount the TreeView into `container`.
   * - `"shadow"` (default) — encapsulated in a ShadowRoot; host CSS cannot
   *   leak in and SN CSS cannot leak out.
   * - `"light"` — rendered directly into `container`; host CSS can restyle.
   */
  mount?: "shadow" | "light";
  /**
   * When true, hovering a tree node draws a highlight overlay on the real
   * DOM element. Default `false` for the framework-agnostic embed (safe for
   * tests/audits); the Chrome extension opts in explicitly.
   */
  highlightOnHover?: boolean;
  /**
   * When true, selecting a tree node scrolls the real element into view.
   * Default `false` for the embed; the extension opts in explicitly.
   */
  scrollHostOnSelect?: boolean;
  /**
   * Gate actions that move focus on the host page. Default `false`.
   *
   * When `false` the panel skips:
   *   - the bare `"focus"` action
   *   - `"increment"` / `"decrement"` for sliders/spinbuttons (widgets
   *     like Radix Slider focus their own thumb on value change; in a
   *     same-document panel that pulls focus off the panel button)
   *
   * Other actions (`click`, `toggle`, `submit`, `select`, `type`) are
   * always dispatched regardless of this flag. A `click` moves focus to its
   * target first, as a real pointer press does, only when this is `true`;
   * when `false` it clicks and leaves focus where it was.
   */
  focusHostOnActivate?: boolean;
  /**
   * Surface a DevTools-style "select an element in the page" picker
   * (⦿ toolbar button + Ctrl/Cmd+Shift+C shortcut). When the user
   * clicks an element on the host page while pick mode is on, the
   * matching tree row is selected and scrolled into view. Off by
   * default — the picker captures clicks at the document level and
   * `preventDefault`s them while active, so opt-in only.
   */
  enablePicker?: boolean;
  /**
   * Mark what each update of the tree changed. Default `true`. A new or
   * changed row keeps a coloured edge and flashes as it comes, tags say what
   * changed, a bar under the tree counts it and lists the rows removed,
   * Alt+N and Alt+Shift+N go from change to change, and what a click, a key
   * or an action of the user's changed is said to a screen reader. `false`
   * marks nothing until the toolbar's checkpoint (⎌) is pressed, which marks
   * everything since, either way.
   */
  markChanges?: boolean;
  /**
   * Start with names in the tree shown in full, the tree widening to fit a
   * long one and scrolling sideways. Default `false`: a long name ends in an
   * ellipsis, and the tree fits the panel. Only where the panel starts: the
   * user turns it on and off from the panel's Settings (⚙), and their choice
   * then holds for the life of the page, in every inspector on it: through
   * `refresh()`, `setRoot()` and every later `createInspector()`.
   */
  defaultShowFullNames?: boolean;
  /**
   * CSS selectors for what is on the page but not the page's: a dev overlay,
   * a chat widget. Every match in the root's document goes from the panel's
   * tree with everything under it, in each view, and from `getTree()`. A
   * match inside a shadow root or a frame is not found. An overlay in the
   * list never widens the tree to `<body>`, and a change inside one reads
   * nothing again. The panel lists each selector over the tree with how many
   * elements it matched: none is no error, since an overlay is often not
   * there yet. A string that is not a selector throws.
   */
  exclude?: readonly string[];
  /** Optional CSP nonce applied to the injected `<style>` element. */
  styleNonce?: string;

  onNodeSelect?: (node: SemanticNode) => void;
  onAction?: (request: ActionRequest, result: ActionResult) => void;
  /**
   * Called when the user picks another view in the panel's toolbar (DOM,
   * A11Y or TAB), with the view they picked. Not called for `setViewMode()`,
   * nor for a press of the view already showing.
   */
  onViewModeChange?: (mode: TreeViewMode) => void;
}
