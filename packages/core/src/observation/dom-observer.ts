import { ARIA_PROPERTY_ATTRIBUTES } from "../extraction/aria-properties.js";
import {
  safeContains,
  safeGetAttribute,
  safeMatches,
  safeNodeType,
  safeParentNode,
  safeQuerySelectorAll,
  safeRootNode,
  safeTagName,
} from "../extraction/clobber-safe.js";
import {
  containsOverlaySignal,
  isModal,
  KEY_ATTRIBUTES,
  PANEL_HOST_ATTRIBUTE,
} from "../extraction/dom-extractor.js";
import { ARIA_STATE_ATTRIBUTES } from "../extraction/element-state.js";
import { GLOBAL_ARIA_ATTRIBUTES } from "../extraction/role-map.js";
import type { TreeChange } from "../types.js";

import { LeftOutWatch, type LeftOutTree } from "./left-out.js";

/**
 * Attributes that affect the tree WITHOUT landing on a node as
 * `dom.attributes` / `state` — they steer name and role computation,
 * visibility, or extraction scope.
 *
 * Deliberately restates the handful that ALSO appear in `KEY_ATTRIBUTES`
 * (`role`, `class`, `id`, `for`). Those are the ones `LiveTreeExtractor`'s
 * `SCOPE_ATTRS` / `REFERENCE_ATTRS` pivot on, and `KEY_ATTRIBUTES` is a
 * *display* list — someone trimming it for cosmetic reasons must not silently
 * turn off the rescope or the reference-change fallback. The union makes the
 * duplication free.
 */
const EXTRA_OBSERVED_ATTRIBUTES = [
  // Load-bearing for scope/reference handling; see the note above.
  "role",
  "class", // also CSS visibility, which findActiveModal/findPortalOverlay gate on
  "id",
  // `for` re-points a <label> at a different control, changing the accessible
  // name of BOTH the old and the new target. LiveTreeExtractor treats it as a
  // reference attribute and falls back to a full extraction — but only if the
  // change is observed in the first place.
  "for",

  "aria-labelledby",
  "aria-describedby",
  "aria-description", // inline description, ARIA 1.3+ (getDescription)
  "aria-placeholder", // a text field's last-resort name, after placeholder
  "aria-level", // explicit heading / treeitem level (role-map)
  "aria-live",
  "aria-modal",
  "scope", // <th scope> selects the columnheader/rowheader role (role-map)
  "list", // <input list> naming a <datalist> makes it a combobox (role-map)
  "autocomplete", // names credential/payment fields, whose value gets redacted
  // Points a sensitive field into its popup, whose choice it then withholds
  // (choice-withholding); not a global attribute, so not spread below.
  "aria-activedescendant",
  // The rest of the relations: each decides what `a11y.relations` holds.
  // `aria-controls` is a key attribute already.
  "aria-details",
  "aria-errormessage",
  "aria-flowto",
  // Inputs to a field's announced value (ADR-0001) that nothing else watches:
  // a range widget's spoken text, an <option>'s label (its <select>'s value),
  // and a <progress>/<meter>'s value, which is reflected as this attribute.
  "aria-valuetext",
  "label",
  "value",
  "disabled",
  "type", // decides whether `readonly` applies to an <input>
  "readonly", // <input readonly>, <textarea readonly> map to aria-readonly
  // The constraints a field's value is validated against, which decide its
  // `required` and `invalid` states. `multiple`, which decides whether an
  // email field takes a list, is a key attribute.
  "required",
  "pattern",
  "min",
  "max",
  "minlength",
  "maxlength",
  "step",
  "checked",
  "hidden",
  "inert",
  "contenteditable",
  "open", // <details open>
  "style", // CSS visibility/display changes (e.g., captcha showing/hiding content)
  "kind", // <track kind> drives the media node's hoisted captions property
  "usemap", // <img usemap> decides whether its map's <area>s are rendered
  // What a control invokes, which decides its expanded state: what it names,
  // whether that is a popover (which also hides it), and a form it would
  // submit instead.
  "popovertarget",
  "commandfor",
  "command",
  "popover",
  "form",

  // Every ARIA global state/property voids role="presentation", so adding or
  // clearing one on a presentational element changes its ROLE — the element
  // appears in or vanishes from the tree. Spread from role-map's own list
  // rather than restated, so a name added there is observed automatically
  // instead of leaving a silently stale tree. Duplicates are fine: the Set
  // below folds them.
  ...GLOBAL_ARIA_ATTRIBUTES,
];

/**
 * Observed attribute changes that affect the tree.
 *
 * Unioned with the extractor's own lists rather than restating them, because
 * the two drifting apart is invisible at runtime: an attribute the extractor
 * reads but this filter omits (`aria-current` on an SPA route change,
 * `aria-busy` around a fetch) simply never re-extracts, and the panel keeps
 * showing the old state with nothing to indicate it is stale.
 *
 * That covers what a node RECORDS. Attributes consumed further along the
 * pipeline — name/description/role computation, the sensitive-value redaction
 * — are not in those lists and still have to be added above by hand.
 */
const OBSERVED_ATTRIBUTES = [
  ...new Set([
    ...KEY_ATTRIBUTES,
    ...ARIA_STATE_ATTRIBUTES,
    ...ARIA_PROPERTY_ATTRIBUTES,
    ...EXTRA_OBSERVED_ATTRIBUTES,
  ]),
];
const SHOWN_ATTRIBUTES: ReadonlySet<string | null> = new Set(
  OBSERVED_ATTRIBUTES,
);

/**
 * Events that change a form control without a mutation, each re-extracting
 * its target. Typing fires `input`, and a committed change fires `change`.
 * The rest move a field's validity (see `failsValidation`): `:user-invalid`
 * starts to match an empty required field when the user leaves it after
 * typing, which fires `focusout` and no `change` if the value ends where it
 * began, or when a submission is attempted, which fires `invalid` at each
 * failing control. A form's `reset` puts its values back and stops it
 * matching. None of these is seen by a MutationObserver, and `invalid`
 * doesn't bubble, hence the capture phase.
 */
const FIELD_EVENTS = [
  "input",
  "change",
  "focusout",
  "invalid",
  "reset",
] as const;

/** Form fields, the only targets whose `focusout` moves anything. */
const FOCUSOUT_FIELD_TAGS = new Set(["input", "select", "textarea"]);

/**
 * Element ids whose mutations we cause ourselves and must NOT trigger a tree
 * re-extraction. Without this filter, drawing the focus-highlight overlay on
 * every Tab keystroke (or showing/hiding the screen curtain) would itself be
 * a DOM mutation observed by this observer — feeding back into another
 * re-extract → re-render → re-highlight loop.
 *
 * Add new sentinel ids here when introducing new own-injected elements
 * (e.g., a future inline tooltip overlay, a debug ruler, etc.).
 */
const DEFAULT_INTERNAL_IDS: ReadonlySet<string> = new Set([
  "__sn-highlight",
  "__sn-curtain",
]);

/**
 * True if `node` is an Element with one of the sentinel ids, or hosts one of
 * this project's panels — meaning mutations involving it are our own and
 * should be ignored. Extraction skips a panel host's whole subtree, so
 * nothing in it can change the tree; and a panel can sit inside the observed
 * root (React's floating panel, portaled into a modal dialog of the page),
 * where its drags and its Collapse button would otherwise re-extract the page
 * on every frame.
 *
 * A sentinel shields its whole subtree, so an id registered through the
 * constructor's `internalIds` must name an element that holds no page
 * content: mutations below it are dropped, and a panel showing that content
 * would go stale with nothing to say so.
 */
function isInternalNode(node: Node, internalIds: ReadonlySet<string>): boolean {
  if (safeNodeType(node) !== 1 /* ELEMENT_NODE */) return false;
  const el = node as Element;
  // Read via getAttribute, not `.id`: on a clobbered <form> the `.id` property
  // is a child element, not a string (see dom-extractor's clobbering guards).
  // And through the prototype's getAttribute, since a control named
  // `getAttribute` shadows that too — and a throw here loses the whole batch.
  if (safeGetAttribute(el, PANEL_HOST_ATTRIBUTE) !== null) return true;
  return internalIds.has(safeGetAttribute(el, "id") ?? "");
}

/**
 * Walk up from `node` looking for an internal-sentinel ancestor — `node`
 * itself counts. A sentinel's whole subtree is ours, so this catches nested
 * mutations anywhere inside it: the curtain's "Screen Curtain" text
 * (characterData), a class toggled on an inner element (attributes), and a
 * node added or removed below the sentinel root (childList).
 */
function hasInternalAncestor(
  node: Node,
  internalIds: ReadonlySet<string>,
): boolean {
  let n: Node | null = node;
  while (n) {
    if (isInternalNode(n, internalIds)) return true;
    n = safeParentNode(n);
  }
  return false;
}

/** True if a single MutationRecord involves only internal-sentinel nodes. */
function isInternalMutation(
  m: MutationRecord,
  internalIds: ReadonlySet<string>,
): boolean {
  if (m.type === "attributes") {
    return hasInternalAncestor(m.target, internalIds);
  }
  if (m.type === "childList") {
    // Anything below a sentinel root is ours whatever the moved nodes are;
    // the per-node checks below are for the sentinel's own mount/unmount,
    // where the target is the ordinary page element it hangs off.
    if (hasInternalAncestor(m.target, internalIds)) return true;
    const total = m.addedNodes.length + m.removedNodes.length;
    if (total === 0) return false;
    for (const n of m.addedNodes) {
      if (!isInternalNode(n, internalIds)) return false;
    }
    for (const n of m.removedNodes) {
      if (!isInternalNode(n, internalIds)) return false;
    }
    return true;
  }
  if (m.type === "characterData") {
    return hasInternalAncestor(m.target, internalIds);
  }
  return false;
}

/** `DomObserver`'s default trailing-edge debounce: a burst of changes is
 *  reported once the page has been quiet this long.
 *  @internal Shared with the extension's native auto-refresh. */
export const DOM_OBSERVER_DEBOUNCE_MS = 300;

/** `DomObserver`'s default ceiling: a stream that never goes quiet is still
 *  reported at least this often.
 *  @internal Shared with the extension's native auto-refresh. */
export const DOM_OBSERVER_MAX_WAIT_MS = 1000;

/**
 * Watches for DOM mutations and triggers a re-extraction callback.
 * Uses a trailing-edge debounce to batch rapid mutations (e.g. SPA
 * transitions), with a max-wait ceiling so a mutation stream that never goes
 * quiet — streaming AI responses, progress bars, animated `style` updates —
 * still flushes at least every `maxWaitMs` instead of being deferred forever.
 *
 * Observes:
 * - childList + subtree — element insertions/removals
 * - attributes — role, aria-*, class, style, etc.
 * - characterData — text node updates (streaming AI responses, live regions)
 *
 * Ignores mutations that only involve our own injected elements (the focus
 * highlight overlay and the screen curtain) so the inspector doesn't observe
 * its own side effects and trigger spurious re-extractions.
 *
 * Ignores what `exclude` leaves out of the tree as well ({@link LeftOutWatch}):
 * a change inside an element the list names reports nothing, unless the tree
 * reads from that element (a name outside computed from inside), or the change
 * moved where a read would start (a modal dialog opening there takes the
 * scope) or how many elements a selector names.
 */
export class DomObserver {
  private observer: MutationObserver | null = null;
  private portalObserver: MutationObserver | null = null;
  // One deep observer per currently-open portal overlay that mounts OUTSIDE
  // `root` (Radix/Headless-UI/Teleport modals, menus, listboxes). The primary
  // observer only covers `root`'s subtree, so without these a portal's
  // open/close re-extracts but changes INSIDE it (typing, aria-* flips,
  // submenu/content swaps) never do — the panel goes stale.
  private portalContentObservers = new Map<Element, MutationObserver>();
  /**
   * For each modal `<dialog>` outside `root` that `syncDialogWatch` watches, an
   * observer of its parent's children, so it leaving while still open is
   * heard: removal changes no attribute, and its parent is often a container
   * (`#modal-root`) rather than `<body>`, which the portal observer watches.
   * Its keys are also the record of which watches the dialog path made, as
   * opposed to the portal path, and only those does a dialog closing end.
   */
  private dialogParentObservers = new Map<Element, MutationObserver>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  // Non-resetting ceiling timer: armed on the first change of a burst and NOT
  // cleared by later changes, so a continuous stream still flushes every
  // maxWaitMs instead of being starved forever by the resetting debounce.
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private inputListener: ((e: Event) => void) | null = null;
  private toggleListener: ((e: Event) => void) | null = null;
  /** The tree `toggleListener` listens on: the document or shadow root holding `root`. */
  private toggleScope: Node | null = null;
  /** Watches `popover` attributes across `toggleScope`, for those outside `root`. */
  private popoverObserver: MutationObserver | null = null;
  /** Watches `open` attributes across `toggleScope`, for a `<dialog>` outside `root`. */
  private dialogObserver: MutationObserver | null = null;
  /** Accumulated MutationRecords across the current debounce window. */
  private pendingMutations: MutationRecord[] = [];
  /** Synthetic dirty roots (e.g. form-control input events). */
  private pendingDirtyRoots: Element[] = [];
  /**
   * Set when a change can't be handled incrementally and the consumer must do
   * a full re-extraction — e.g. a portal/overlay mounting or unmounting
   * OUTSIDE `root`, which the portal observer detects without any
   * MutationRecord that maps into the observed subtree.
   */
  private pendingFull = false;
  /** What the tree leaves out, as of `start()` and every flush since. */
  private readonly leftOut: LeftOutWatch;
  /** Set when a change was dropped for being inside what is left out. */
  private pendingLook = false;
  /** Set when anything but a dropped change asked for the next flush. */
  private pendingAsk = false;
  /** Upper bound on how long a mutation stream may defer a flush. */
  private readonly maxWaitMs: number;
  /** Sentinel ids to filter: always the built-ins, plus any caller additions. */
  private readonly internalIds: ReadonlySet<string>;

  constructor(
    private root: Element,
    private onTreeChange: (change?: TreeChange) => void,
    private debounceMs = DOM_OBSERVER_DEBOUNCE_MS,
    internalIds: ReadonlySet<string> = DEFAULT_INTERNAL_IDS,
    maxWaitMs = DOM_OBSERVER_MAX_WAIT_MS,
    /** The tree this observer reports to, when it leaves something out. */
    tree?: LeftOutTree,
  ) {
    this.leftOut = new LeftOutWatch(root, tree);
    // The ceiling can't be shorter than one debounce interval, or it would
    // pre-empt normal debouncing and fire on the leading edge of every burst.
    this.maxWaitMs = Math.max(maxWaitMs, debounceMs);
    // Union, never replace: a caller adding its own overlay sentinel must not
    // silently drop the built-ins and re-arm the overlay feedback loop.
    this.internalIds = new Set([...DEFAULT_INTERNAL_IDS, ...internalIds]);
  }

  start(): void {
    // Idempotent: every field below is assigned unconditionally, so a second
    // `start()` on an already-armed observer would strand the first set of
    // observers and listeners with nothing left holding them. They would stay
    // connected, recording into the same `pendingMutations` buffer, so one
    // mutation arrives as duplicate entries in `change.mutations` (one
    // callback per batch, not several — the sets share one debounce timer and
    // each reset it). Worse, `stop()` could only ever disconnect the set from
    // the LAST `start()`, so the earlier ones went on firing `onTreeChange`
    // after the consumer tore the observer down, for the life of the
    // document.
    //
    // A no-op rather than a `this.stop()` restart, deliberately. There is
    // nothing for a restart to pick up — `root` is fixed at construction —
    // and tearing down first would drop the deep observers for overlays that
    // are already open: `portalObserver` only ever adopts a portal on the
    // `childList` record that mounts it, so an open one would never be
    // re-adopted, and clearing `portalContentObservers` also loses the
    // identity-keyed teardown that an emptied wrapper depends on (see
    // `portalObserver`'s removal branch below). Re-arming after a real
    // `stop()` is unaffected, which is how every consumer drives this.
    if (this.observer) return;

    this.leftOut.look();

    // If every mutation in a batch came from our own overlay/curtain, the
    // re-extract is skipped entirely. Mixed batches (one user mutation +
    // overlay updates) still pass through normally.
    this.observer = new MutationObserver((mutations) => this.hear(mutations));

    this.observer.observe(this.root, this.contentInit());

    // Form-control values live in the .value property, not in DOM attributes
    // or child nodes, so MutationObserver cannot see typing. Listen for
    // input/change events (capture phase, in case a handler stops propagation)
    // so the tree stays in sync with what users type into <input>, <textarea>,
    // <select>, and contenteditable nodes. See FIELD_EVENTS for `invalid`.
    this.inputListener = (e: Event) => {
      // Focus leaves something on every Tab press: only a field's matters.
      if (
        e.type === "focusout" &&
        !(
          e.target instanceof Element &&
          FOCUSOUT_FIELD_TAGS.has(safeTagName(e.target))
        )
      )
        return;
      // A field of our own: a panel inside `root` (its search box reaches
      // here retargeted to the panel's host), or a sentinel's subtree.
      if (
        e.target instanceof Node &&
        hasInternalAncestor(e.target, this.internalIds)
      )
        return;
      // A field the tree leaves out: its value moves nothing a read shows.
      if (e.target instanceof Node && this.leftOut.drops(e.target)) return;
      if (e.target instanceof Element) {
        this.pendingDirtyRoots.push(e.target);
      }
      this.scheduleChange();
    };
    for (const type of FIELD_EVENTS)
      this.root.addEventListener(type, this.inputListener, true);

    // A popover shows and hides without an attribute changing, on it or on the
    // controls that invoke it, so no MutationRecord ever reports either. Its
    // `toggle` event is the only signal. That doesn't bubble, hence the capture
    // phase, and it is heard across `root`'s whole tree: a popover mounted
    // outside `root` still expands an invoker inside it. The event isn't
    // composed either, so a popover inside a shadow root below that tree is
    // not heard: its next refresh comes from whatever else changes. A
    // `<details>` or `<dialog>` fires one too, but changes its `open`
    // attribute as well, which the primary observer reports inside `root` and
    // `dialogObserver` below reports for a `<dialog>` outside it. The focus
    // highlight is a popover too, shown on every draw: its toggles are ours.
    this.toggleListener = (e: Event) => {
      if (
        e.target instanceof Element &&
        safeGetAttribute(e.target, "popover") !== null &&
        !hasInternalAncestor(e.target, this.internalIds)
      ) {
        this.pendingDirtyRoots.push(e.target);
        this.scheduleChange();
      }
    };
    this.toggleScope = safeRootNode(this.root);
    this.toggleScope.addEventListener("toggle", this.toggleListener, true);

    // Gaining or losing `popover` hides or shows an element, and changes what
    // an invoker naming it reads. Losing it fires `toggle` only on a showing
    // popover, and only once the attribute is gone. Inside `root` the primary
    // observer reports the change; outside it, only this does. That is rare,
    // so it asks for a full re-extraction, which also re-derives the scope.
    // A target outside `root` removed or renamed is still not heard, short of
    // watching the whole document's tree: its invoker catches up on the next
    // refresh anything else causes.
    this.popoverObserver = new MutationObserver((mutations) => {
      if (
        mutations.some(
          (m) =>
            !safeContains(this.root, m.target) &&
            !isInternalMutation(m, this.internalIds),
        )
      ) {
        this.scheduleFull();
      }
    });
    this.popoverObserver.observe(this.toggleScope, {
      subtree: true,
      attributes: true,
      attributeFilter: ["popover"],
    });

    // A `<dialog>` is commonly mounted once, outside `root` — at body level,
    // beside the app — and opened with showModal(). Extraction then pivots
    // onto it wherever it sits, since content behind a modal is inert. But
    // showModal() and close() mount nothing: they change the dialog's `open`
    // attribute, which the primary observer reports only inside `root`, so the
    // tree stayed on the page under an open modal and on the dialog after it
    // closed. Only a `<dialog>` outside `root` counts here. It asks for a full
    // re-extraction, which re-derives the scope, and while the dialog is open
    // as a modal it is watched inside like a portal overlay, since it is then
    // the whole tree. One opened with show() is not: it is never the whole
    // tree, and while it isn't in it at all, each change inside it would cost
    // a full re-extraction. Its `toggle` event is newer than the attribute,
    // and not every browser this runs in fires it.
    //
    // Only when `root` is in the document's own tree: a modal never takes the
    // scope from a root inside a shadow tree or a detached one (see
    // resolveEffectiveRoot), so a dialog opening there changes nothing. A
    // modal removed while still open is heard leaving its parent, or with a
    // child of `<body>`. One that leaves with any other ancestor is not: its
    // next refresh comes from whatever else changes, and its watch, with its
    // `input`/`change` listeners, stays on the detached dialog until stop().
    if (safeNodeType(this.toggleScope) === 9 /* DOCUMENT_NODE */) {
      this.watchDialogs(this.toggleScope as Document);
    }

    // Modal dialogs from React Portal, Vue Teleport, etc. mount into
    // `document.body` — *outside* `this.root`, so the primary observer
    // above doesn't see them. Same for non-modal overlays: dropdown
    // menus, listboxes (Select / Combobox), tooltips, and toasts
    // (role="status" / role="alert" live regions).
    //
    // The extractor's `findActiveModal()` and `findPortalOverlay()`
    // both scan the whole document and pivot the effective root
    // accordingly — but only when extraction *runs*. Nothing
    // triggers a run unless mutations are observed.
    //
    // This secondary observer watches `document.body` at top level
    // only (no `subtree: true`) for childList changes, then filters
    // for portal mounts whose subtree contains an overlay-shaped
    // element. Bounded surface — fires when Radix / Headless UI /
    // Vue Teleport mounts a portal, not on every internal DOM tweak.
    this.watchPortals();
  }

  /**
   * Watch `doc` for a `<dialog>` outside `root` opening or closing, and watch
   * the ones already open (see `start()`).
   */
  private watchDialogs(doc: Document): void {
    this.dialogObserver = new MutationObserver((mutations) => {
      let toggled = false;
      for (const m of mutations) {
        const el = m.target as Element;
        if (!this.isDialogOutsideRoot(el)) continue;
        this.syncDialogWatch(el);
        toggled = true;
      }
      if (toggled) this.scheduleFull();
    });
    this.dialogObserver.observe(doc, {
      subtree: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    // One already open reports no change, but is watched the same.
    for (const dialog of safeQuerySelectorAll(doc, "dialog[open]")) {
      if (this.isDialogOutsideRoot(dialog)) this.syncDialogWatch(dialog);
    }
  }

  /**
   * Watch `body`'s own children for portal overlays mounting and unmounting
   * outside `root`, and watch inside each one that opens (see `start()`).
   */
  private watchPortals(): void {
    // The root is the caller's, and may be a <form> whose control shadows
    // `contains`, so both questions about it go through the prototype.
    const body = this.root.ownerDocument?.body;
    if (body && body !== this.root && !safeContains(this.root, body)) {
      this.portalObserver = new MutationObserver((mutations) => {
        let sawPortal = false;
        for (const m of mutations) {
          // Removals before additions: a node reported in BOTH (a reparent
          // among body's children) then ends up observed, not torn down.
          for (const node of m.removedNodes) {
            if (this.portalRemoved(node)) sawPortal = true;
          }
          for (const node of m.addedNodes) {
            if (isPortalOverlayContainer(node, this.internalIds)) {
              // Watch INSIDE the newly-opened overlay too, so its internal
              // changes keep the tree fresh — not just its open/close.
              this.observePortalContent(node as Element);
              sawPortal = true;
            }
          }
        }
        if (sawPortal) {
          // Portal mounts/unmounts happen outside `root`, so they produce no
          // MutationRecord the incremental path can splice. Flag a full
          // re-extraction so the extractor re-evaluates portal/modal scope.
          this.scheduleFull();
        }
      });
      this.portalObserver.observe(body, { childList: true });
      // A dialog open before this started mounted with no record to see: a
      // navigator remounted while a library's dialog is open (React's
      // floating panel moved into it with `container`). Watch inside it as if
      // it had just mounted. Dialogs only: a live region or a status already
      // in the page shell is furniture, and watching it would refresh on its
      // every change. Left out: a `<dialog>`, and a wrapper of a dialog
      // watchDialogs already watches, which are that watch's; and one holding
      // `root`, which the primary observer reports already.
      const dialogLike =
        '[role="dialog"],[role="alertdialog"],[aria-modal="true"]';
      for (const child of Array.from(body.children)) {
        if (
          safeTagName(child) !== "dialog" &&
          isPortalOverlayContainer(child, this.internalIds) &&
          (safeMatches(child, dialogLike) ||
            safeQuerySelectorAll(child, dialogLike).length > 0) &&
          !safeContains(child, this.root) &&
          ![...this.portalContentObservers.keys()].some((w) =>
            safeContains(child, w),
          )
        )
          this.observePortalContent(child);
      }
    }
  }

  stop(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.portalObserver) {
      this.portalObserver.disconnect();
      this.portalObserver = null;
    }
    // Tear down every open-portal observer + its input listeners. Runs before
    // `inputListener` is nulled below, since removeEventListener needs it.
    for (const [portal, observer] of this.portalContentObservers) {
      observer.disconnect();
      if (this.inputListener)
        for (const type of FIELD_EVENTS)
          portal.removeEventListener(type, this.inputListener, true);
    }
    this.portalContentObservers.clear();
    for (const observer of this.dialogParentObservers.values()) {
      observer.disconnect();
    }
    this.dialogParentObservers.clear();
    if (this.inputListener) {
      for (const type of FIELD_EVENTS)
        this.root.removeEventListener(type, this.inputListener, true);
      this.inputListener = null;
    }
    if (this.popoverObserver) {
      this.popoverObserver.disconnect();
      this.popoverObserver = null;
    }
    if (this.dialogObserver) {
      this.dialogObserver.disconnect();
      this.dialogObserver = null;
    }
    if (this.toggleListener && this.toggleScope) {
      this.toggleScope.removeEventListener("toggle", this.toggleListener, true);
      this.toggleListener = null;
      this.toggleScope = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }
    this.pendingMutations = [];
    this.pendingDirtyRoots = [];
    this.pendingFull = false;
    this.pendingLook = false;
    this.pendingAsk = false;
  }

  /**
   * One of `body`'s children left it (see `watchPortals()`): stop watching
   * inside it, and say whether it was a portal, so worth a re-extract.
   */
  private portalRemoved(node: Node): boolean {
    // Key teardown on IDENTITY, not overlay shape. A wrapper can be emptied
    // first — its role-bearing child removed by a Radix/Headless-UI exit
    // animation — before it detaches, so isPortalOverlayContainer would no
    // longer match it. But it is still the Map key we tracked on mount;
    // re-checking the shape here would leak its observer + listeners. Within
    // it, too: an open <dialog> is watched on its own, and can leave inside a
    // wrapper.
    const torn = this.unobservePortalContentWithin(node);
    if (torn.length === 0) {
      // A portal-shaped node we weren't tracking closed (a live region or
      // status present before start(), or one holding `root`) — still worth
      // a re-extract.
      return isPortalOverlayContainer(node, this.internalIds);
    }
    // A dialog among them can be moved rather than removed, and shown as a
    // modal again in the same task: its `open` flips were handled before
    // this, while it still looked watched, so look at it afresh where it is
    // now.
    for (const el of torn) {
      if (this.dialogObserver && this.isDialogOutsideRoot(el)) {
        this.syncDialogWatch(el);
      }
    }
    return true;
  }

  /**
   * Watch the contents of a portal-mounted overlay that lives OUTSIDE `root`
   * (Radix/Headless-UI/Teleport modals, menus, listboxes). The extractor
   * pivots onto the overlay via findActiveModal/findPortalOverlay, but the
   * primary observer only covers `root`'s subtree — so without this the
   * overlay's open/close re-extracts while changes INSIDE it (typing, aria-*
   * flips, submenu/content swaps) never do, and the panel goes stale.
   *
   * Idempotent; skips overlays already inside `root` (the primary observer
   * covers those) and ones already being watched.
   */
  private observePortalContent(portal: Element): void {
    if (safeContains(this.root, portal)) return;
    if (this.portalContentObservers.has(portal)) return;

    const observer = new MutationObserver((mutations) => this.hear(mutations));
    observer.observe(portal, this.contentInit());
    this.portalContentObservers.set(portal, observer);

    // Typing inside the portal — like the primary root, `input`/`change`
    // events aren't visible to a MutationObserver.
    if (this.inputListener)
      for (const type of FIELD_EVENTS)
        portal.addEventListener(type, this.inputListener, true);
  }

  /** Tear down the observer + input listeners for a portal that unmounted. */
  private unobservePortalContent(portal: Element): void {
    const observer = this.portalContentObservers.get(portal);
    if (!observer) return;
    observer.disconnect();
    this.portalContentObservers.delete(portal);
    if (this.inputListener)
      for (const type of FIELD_EVENTS)
        portal.removeEventListener(type, this.inputListener, true);
  }

  /** Tear down every watched overlay that is `node` or inside it, and return them. */
  private unobservePortalContentWithin(node: Node): Element[] {
    const torn: Element[] = [];
    for (const watched of [...this.portalContentObservers.keys()]) {
      if (!safeContains(node, watched)) continue;
      this.untrackDialog(watched);
      this.unobservePortalContent(watched);
      torn.push(watched);
    }
    return torn;
  }

  /** A `<dialog>` outside `root`, whose opening or closing can move the scope. */
  private isDialogOutsideRoot(el: Element): boolean {
    return safeMatches(el, "dialog") && !safeContains(this.root, el);
  }

  /**
   * Watch inside a `<dialog>` outside `root` while it is a modal, as a portal
   * overlay is watched, and stop once it isn't. Only a watch made here is
   * stopped: one the portal path made when the dialog mounted into `<body>`
   * stays, since a `show()` dialog with an overlay role is still in the tree.
   */
  private syncDialogWatch(dialog: Element): void {
    if (!isModal(dialog)) {
      this.untrackDialog(dialog);
      return;
    }
    // Watched already, itself or through the overlay it sits in.
    for (const watched of this.portalContentObservers.keys()) {
      if (safeContains(watched, dialog)) return;
    }
    // One holding `root` is the tree, but watching all of it would report
    // every change inside `root` twice. Its opening and closing still
    // refresh in full; a change inside it but outside `root` waits for the
    // next refresh something else causes.
    if (safeContains(dialog, this.root)) return;
    const parent = safeParentNode(dialog);
    if (!parent) return;
    this.observePortalContent(dialog);
    // Leaving its parent ends its modality, or moves it out of what this
    // watched, so either way the watch ends and the scope is re-derived.
    const observer = new MutationObserver((mutations) => {
      if (!mutations.some((m) => [...m.removedNodes].includes(dialog))) return;
      this.untrackDialog(dialog);
      // Moved, then closed and shown as a modal again in the same task: the
      // `open` flips were handled before this, while it still looked watched,
      // so look at it afresh where it is now.
      if (this.isDialogOutsideRoot(dialog)) this.syncDialogWatch(dialog);
      this.scheduleFull();
    });
    observer.observe(parent, { childList: true });
    this.dialogParentObservers.set(dialog, observer);
  }

  /** End a watch `syncDialogWatch` made: on its parent, then inside it. */
  private untrackDialog(dialog: Element): void {
    const observer = this.dialogParentObservers.get(dialog);
    if (!observer) return;
    observer.disconnect();
    this.dialogParentObservers.delete(dialog);
    this.unobservePortalContent(dialog);
  }

  /** Ask for a full re-extraction, for a change that can move the scope. */
  private scheduleFull(): void {
    this.pendingFull = true;
    this.scheduleChange();
  }

  /**
   * Arm the next flush. `asked` is false for a change that was dropped: that
   * flush only looks, and reports if the look found something moved.
   */
  private scheduleChange(asked = true): void {
    if (asked) this.pendingAsk = true;
    // Trailing-edge debounce: reset the quiet-period timer on each change.
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => this.flushChange(), this.debounceMs);

    // Max-wait ceiling: arm once at the start of a burst and do NOT reset it,
    // so a stream that never goes quiet (streaming responses, progress bars,
    // animated style updates) still flushes every maxWaitMs rather than
    // deferring onTreeChange indefinitely.
    if (this.maxWaitTimer === null) {
      this.maxWaitTimer = setTimeout(() => this.flushChange(), this.maxWaitMs);
    }
  }

  /**
   * What the observer of `root`, and of each overlay beside it, asks for.
   * Text updates count (streaming content), and so does what a `role` was:
   * the live refresh asks whether it named a combobox.
   *
   * Of attributes, the ones a read shows. With a list of things to leave out
   * (`exclude`), every one: a selector can match by any attribute
   * (`[data-dev-overlay]`), so any can be the change that makes an element
   * one to leave out, or ends it.
   */
  private contentInit(): MutationObserverInit {
    return {
      childList: true,
      subtree: true,
      attributes: true,
      ...(this.leftOut.listed ? {} : { attributeFilter: OBSERVED_ATTRIBUTES }),
      attributeOldValue: true,
      characterData: true,
      characterDataOldValue: false,
    };
  }

  /**
   * Take a batch of mutations: store the ones to deliver when the debounce
   * fires, and arm it. Internal-sentinel mutations are filtered out because
   * the callback should not react to the inspector's own overlays. One inside
   * what the tree leaves out is not delivered either, but still arms the
   * debounce, for the look `flushChange` takes then. So does an attribute no
   * read shows, heard only because there is a list: it moves nothing unless
   * it moved what the list names, which that look finds.
   */
  private hear(mutations: MutationRecord[]): void {
    let kept = false;
    let look = false;
    for (const m of mutations) {
      if (isInternalMutation(m, this.internalIds)) continue;
      if (
        (m.type === "attributes" && !SHOWN_ATTRIBUTES.has(m.attributeName)) ||
        this.leftOut.drops(m.target)
      ) {
        look = true;
      } else {
        this.pendingMutations.push(m);
        kept = true;
      }
    }
    if (look) this.pendingLook = true;
    if (kept || look) this.scheduleChange(kept);
  }

  /** Fire the change callback and clear both the debounce and ceiling timers. */
  private flushChange(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }

    // Before the callback reads the page, so both see it as it is now.
    const moved = this.leftOut.look();
    const dropped = this.pendingLook;
    const asked = this.pendingAsk;
    this.pendingLook = false;
    this.pendingAsk = false;
    // What was dropped changed nothing a read shows, unless it moved the
    // scope, a count, or what the tree reads from: then nothing short of a
    // whole read will do.
    if (dropped && moved) this.pendingFull = true;
    // Only dropped changes armed this flush, and they moved nothing.
    if (!asked && !this.pendingFull) return;

    const change: TreeChange = {
      mutations: this.pendingMutations.length
        ? this.pendingMutations
        : undefined,
      dirtyRoots: this.pendingDirtyRoots.length
        ? this.pendingDirtyRoots
        : undefined,
      ...(this.pendingFull ? { full: true } : {}),
    };
    this.pendingMutations = [];
    this.pendingDirtyRoots = [];
    this.pendingFull = false;
    this.onTreeChange(change);
  }
}

// Selectors for portal-mounted *overlay* content the extractor cares
// about. Covers every common React-Portal / Vue-Teleport pattern in
// production design systems:
//
//   - Modals: `[aria-modal="true"]`, native `<dialog>`, `[role="dialog"]`,
//     `[role="alertdialog"]`
//   - Dropdown menus: `[role="menu"]` (not `menubar`, a bar the page shows)
//   - Listboxes (Select / Combobox popovers): `[role="listbox"]`
//   - Tooltips: `[role="tooltip"]`
//   - Live regions: `[role="status"]`, `[role="alert"]`, `[role="log"]`,
//     `[aria-live]`
//
// Plain analytics divs / script-injected widgets don't carry these
// roles, so they don't trigger spurious re-extracts.
// The rule itself lives in `containsOverlaySignal` (extraction/dom-extractor).
// It used to be a hand-copied selector string here, in live-tree-extractor and
// in the extractor — three copies, and a fix applied to one silently did
// nothing on the other two.

/**
 * True if `node` looks like a portal-mounted overlay container — that
 * is, an element added/removed at the top level of `<body>` whose
 * subtree carries one of the role/attribute signals the extractor
 * uses to scope onto portal content. Skips our own injected overlay
 * sentinels.
 *
 * A node that cannot be asked — a `<form>` whose control shadows `matches` or
 * `getAttribute`, say — counts as one. Guessing "portal" costs a full
 * re-extraction; guessing "not" misses an overlay, and letting the throw out
 * loses every other node in the batch.
 */
function isPortalOverlayContainer(
  node: Node,
  internalIds: ReadonlySet<string>,
): boolean {
  // Clobber-safe: a `<form>` whose control is named `nodeType` reads as no
  // element at all, and a form mounted as the portal would go unnoticed.
  if (safeNodeType(node) !== 1 /* ELEMENT_NODE */) return false;
  const el = node as Element;
  if (internalIds.has(safeGetAttribute(el, "id") ?? "")) return false;
  // A panel mounted at the page's top level, as React's floating one is,
  // is no overlay of the page, whatever it holds.
  if (safeGetAttribute(el, PANEL_HOST_ATTRIBUTE) !== null) return false;
  try {
    return containsOverlaySignal(el);
  } catch {
    return true;
  }
}
