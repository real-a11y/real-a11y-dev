import { buildA11yTree } from "../extraction/a11y-extractor.js";
import { withAriaOwnerIndex } from "../extraction/aria-owner.js";
import {
  safeContains,
  safeGetAttribute,
  safeMatches,
  safeNodeType,
  safeParentElement,
  safeTagName,
} from "../extraction/clobber-safe.js";
import {
  containsOverlaySignal,
  expandedState,
  extractDomTree,
  getDescendantText,
  getElementRefs,
  htmlAamNameOwner,
  isNameFromContentHost,
  resolveEffectiveRoot,
  resolveFocusedElement,
  textRunHost,
  type RedactInputOption,
} from "../extraction/dom-extractor.js";
import type { DescendantTextMemo } from "../extraction/field-text.js";
import {
  deepQuerySelectorAll,
  flatParent,
  isRenderedInFlatTree,
} from "../extraction/flat-tree.js";
import type { ExtractionResult, SemanticNode, TreeChange } from "../types.js";
import { getNodeId } from "../utils/id-generator.js";
import { warnOutsideProduction } from "../utils/warn.js";

import {
  forcesFullExtraction,
  IMAGE_RENDERING_ATTRS,
  bringsSensitivePopup,
  movesSensitiveChoice,
  SCOPE_ATTRS,
} from "./live-tree-attrs.js";
import {
  addLabelledControls,
  addMovedLabel,
  addMovedNativeStates,
  type WithheldStates,
  addValueReaders,
  closesName,
  withinBody,
} from "./value-readers.js";

export interface LiveTreeExtractorOptions extends RedactInputOption {
  /** "a11y" (default) or "dom". */
  mode?: "dom" | "a11y";
}

// The rule itself lives in `containsOverlaySignal` (extraction/dom-extractor),
// shared with dom-observer — it was three hand-copied selector strings, and
// only one of them ever got fixed.

/**
 * Stateful extractor that can patch the previous DOM tree map with only the
 * subtrees that actually changed, falling back to a full extraction when a
 * mutation has non-local accessibility effects.
 *
 * The goal is to turn the steady-state cost of a typing stream or small DOM
 * update from O(page) to O(dirty subtree), while preserving the invariant that
 * the returned tree is identical to what a clean `extractA11yTree(root)` call
 * would produce.
 */
export class LiveTreeExtractor {
  private root: Element;
  public mode: "dom" | "a11y";
  /** Strict mode, for every extraction, full or partial: see {@link RedactInputOption}. */
  private readonly redactInput: boolean;
  /** Withheld native states, by control (see `addMovedNativeStates`). */
  private readonly choices: WithheldStates = new WeakMap();
  private domNodes = new Map<string, SemanticNode>();
  private a11yNodes = new Map<string, SemanticNode>();
  private rootId = "";
  private focusedId: string | undefined;
  /** The stamp of the last full extraction; every partial one runs alike. */
  private source: ExtractionResult["source"] = { producer: "dom" };
  private effectiveRoot: Element | null = null;
  /**
   * The scope `resolveEffectiveRoot()` reported at the last full extraction.
   *
   * Deliberately NOT the same as `effectiveRoot`, which is recovered from the
   * materialized root NODE and silently falls back to `this.root` when the
   * scope root produced no node (e.g. an `inert` modal: `checkVisibility()`
   * ignores `inert`, so it is chosen as the scope but then skipped by the walk,
   * leaving `rootId === ""`). Comparing a freshly resolved scope against that
   * fallback would report "moved" on every refresh forever — a permanent
   * full-extract loop, exactly what this class exists to avoid. Compare like
   * with like.
   */
  private scopeRoot: Element;

  private labelTargetIds = new Set<string>();
  /** id -> elements that reference that id via aria-labelledby/aria-describedby */
  private referrersById = new Map<string, Set<Element>>();
  /** Whether {@link refresh} has warned about falling back yet. */
  private warnedFallback = false;

  constructor(root: Element, options: LiveTreeExtractorOptions = {}) {
    this.root = root;
    // Definite assignment: extract() sets this, but TS can't see through it.
    this.scopeRoot = root;
    this.mode = options.mode ?? "a11y";
    this.redactInput = Boolean(options.redactInput);
    this.extract();
  }

  /** Perform a full, clean extraction from the configured root. */
  extract(): ExtractionResult {
    // Resolve before extracting. Both run in the same synchronous task, so the
    // DOM cannot change between them and `extractDomTree` is guaranteed to pick
    // this same scope — which is what makes the later `scopeMoved()` comparison
    // meaningful. The duplicated resolution is a tiny fraction of a full walk.
    this.scopeRoot = resolveEffectiveRoot(this.root);
    const result = extractDomTree(this.root, {
      redactInput: this.redactInput,
    });
    this.adoptResult(result);
    // The withheld choices, as this extraction read them: a sensitive
    // field's always, and in strict mode every choice field's.
    this.movedNativeStates(new Set());
    return this.currentResult();
  }

  /**
   * Add to `dirty` the controls whose native state moved since they were
   * read (`addMovedNativeStates`): true when a withheld choice moved in a
   * sensitive field's popup, which only a full read covers.
   */
  private movedNativeStates(dirty: Set<Element>): boolean {
    return addMovedNativeStates(
      this.domNodes,
      this.redactInput,
      this.choices,
      dirty,
    );
  }

  /**
   * True if the extraction scope moved since the last full extraction.
   *
   * Strictly cheaper than the `extract()` it guards — `extract()` performs this
   * exact resolution as its first step — so checking is never a net loss.
   */
  private scopeMoved(): boolean {
    return resolveEffectiveRoot(this.root) !== this.scopeRoot;
  }

  /**
   * Switch the output mode and re-extract the full tree.
   * Use this when the consumer toggles between DOM and a11y views.
   */
  setMode(mode: "dom" | "a11y"): ExtractionResult {
    this.mode = mode;
    return this.extract();
  }

  /** Refresh the tree for the given change, incrementally when safe. */
  refresh(change?: TreeChange): ExtractionResult {
    if (!change || change.full) {
      return this.extract();
    }
    // A splice exists only to reach the tree a full extraction would, faster,
    // so a splice that cannot finish falls back to that extraction rather than
    // throwing. What makes one throw is the page: `<form>` has
    // [LegacyOverrideBuiltIns], so `<input name="getAttribute">` (or `tagName`,
    // `contains`, `matches`, …) shadows that member on the form, and the splice
    // calls such members on every element and ancestor it reaches. The full
    // walk survives the same form through its per-element boundary, and
    // `extract()` rebuilds every piece of state the splice may have left half
    // updated.
    try {
      // One set of per-extraction indexes for the batch's decisions, which
      // can ask about the same sensitive fields once per mutation.
      return withAriaOwnerIndex(() => this.splice(change));
    } catch (error) {
      // Once per extractor: a page that trips this does so on every refresh
      // near that form, and the gate cannot tell production apart in a browser.
      if (!this.warnedFallback) {
        this.warnedFallback = true;
        warnOutsideProduction(
          "[real-a11y] An incremental refresh fell back to a full extraction:",
          error,
        );
      }
      return this.extract();
    }
  }

  /** The incremental half of {@link refresh}. */
  private splice(change: TreeChange): ExtractionResult {
    // Rebuild reference indexes from the live DOM so we can expand the dirty
    // region to cover accessibility dependencies (aria-labelledby, label[for]).
    this.rebuildIndexes();

    const dirty = new Set<Element>();
    let needsFull = false;
    let scopeSuspect = false;

    if (change.dirtyRoots) {
      for (const el of change.dirtyRoots) {
        // A popover that showed or hid, from its `toggle` event. That can move
        // the scope, like a menu showing outside the root, and one outside the
        // tree has nothing of its own to re-extract: only its invokers, which
        // addMovedInvokers finds. One inside re-extracts from its parent, which
        // is in the tree whether or not the popover was: a popover that just
        // showed has no node to splice, and would cost a full extraction.
        if (safeGetAttribute(el, "popover") !== null) {
          scopeSuspect = true;
          const tree = this.effectiveRoot ?? this.root;
          if (!safeContains(tree, el)) continue;
          const parent = flatParent(el);
          dirty.add(parent && safeContains(tree, parent) ? parent : el);
          continue;
        }
        dirty.add(el);
      }
    }

    if (change.mutations) {
      for (const m of change.mutations) {
        if (m.type === "childList") {
          if (this.processChildList(m, dirty)) {
            needsFull = true;
            break;
          }
        } else if (m.type === "attributes") {
          const target = m.target as Element;
          const attr = m.attributeName ?? "";
          if (
            forcesFullExtraction(attr, this.redactInput) ||
            movesSensitiveChoice(target, attr, m.oldValue)
          ) {
            needsFull = true;
            break;
          }
          // An owner's role can be the context that keeps an owned item its
          // role, and the item is outside the owner's subtree. An unnamed
          // `region` or `form` token resolves past itself, so a name attribute
          // moves the role too. Through the prototype: the target can be a
          // <form> that shadows `hasAttribute`.
          if (
            (attr === "role" || attr === "aria-label" || attr === "title") &&
            safeGetAttribute(target, "aria-owns") !== null
          ) {
            needsFull = true;
            break;
          }
          // Arm the scope check but keep going: one recomputation covers the
          // whole batch however many mutations it holds. Deliberately NOT a
          // decision based on `target` alone — see SCOPE_ATTRS.
          if (SCOPE_ATTRS.has(attr)) {
            scopeSuspect = true;
          }
          // Re-extracting the target subtree covers both local attribute
          // updates and visibility-affecting changes like aria-hidden/class.
          dirty.add(target);
          if (IMAGE_RENDERING_ATTRS.has(attr)) {
            for (const map of this.mapsUsedWithin(target)) dirty.add(map);
          }
          // A name-affecting attribute (aria-label, role, alt, title, …) on a
          // descendant also changes the accessible name of an enclosing
          // name-from-content host, which is computed from that descendant's
          // content. Re-extract the host too so its name doesn't go stale.
          dirty.add(this.nameRelevantAncestor(target));
          // A `role` change can turn the target into a name-barrier role, and
          // nameRelevantAncestor reads the post-mutation role, so its climb
          // stops at the now-barrier target and never reaches an enclosing
          // host whose name just lost (or gained) this subtree's text. Climb
          // from the parent so that host is still re-extracted.
          if (attr === "role") {
            const parent = safeParentElement(target);
            if (parent) dirty.add(this.nameRelevantAncestor(parent));
          }
        } else if (m.type === "characterData") {
          const target = m.target as CharacterData;
          // eslint-disable-next-line no-restricted-properties -- one read, and a text or comment node is never a form
          const parent = target.parentElement;
          if (parent) {
            // Add the direct parent too (not just its name host): it may carry
            // the id an aria-labelledby/-describedby referrer points at, and
            // expandDependencies only discovers referrers from elements in the
            // dirty set. Mirrors the attribute / childList branches.
            dirty.add(parent);
            dirty.add(this.nameRelevantAncestor(parent));
          }
        }
      }
    }

    // A field's value can be computed from content beneath it — an editor's
    // text, a <select>'s option labels — so a change deep inside (a remote
    // collaborator's edit, a script relabelling an option) changes a node
    // that no mutation names. Re-extract the field too (ADR-0001), and the
    // names its value reaches (AccName 2C). Typing already dirties the field
    // through its `input` event; this covers the edits that fire none.
    if (!needsFull) {
      // A choice made in a sensitive popup with no mutation (a radio
      // clicked) moves what the whole popup reads: a full read.
      if (this.movedNativeStates(dirty)) return this.extract();
      addValueReaders(dirty, (el) => this.nameRelevantAncestor(el));
      this.addMovedInvokers(dirty);
    }

    // At most ONE resolveEffectiveRoot() per refresh regardless of batch size:
    // a 500-mutation animation burst pays for it once. A scope move can never
    // be spliced — the tree roots somewhere else entirely — so it must fall
    // back to a full extraction.
    if (needsFull || (scopeSuspect && this.scopeMoved())) {
      return this.extract();
    }

    if (dirty.size === 0) {
      // Nothing actionable to splice. The scope can still have moved without
      // producing a usable record — a portal mounting into a container that
      // existed at page load is never seen by the body-level portal observer —
      // so confirm the scope is stable before returning the previous result.
      return this.scopeMoved() ? this.extract() : this.currentResult();
    }

    this.expandDependencies(dirty);

    // If the effective root itself is dirty alongside other roots, just do a
    // full extraction; the cost is the same and it avoids splicing hazards.
    if (this.effectiveRoot && dirty.has(this.effectiveRoot) && dirty.size > 1) {
      return this.extract();
    }

    const roots = this.collapseToOutermost(dirty);

    // Every outermost root must already be represented in the current map;
    // capture where each one sits before anything is deleted.
    const plans: {
      root: Element;
      id: string;
      parentId: string | null;
      depth: number;
    }[] = [];
    for (const r of roots) {
      const id = getNodeId(r);
      const existing = this.domNodes.get(id);
      if (!existing) {
        // Something the browser doesn't render (a closed <details>' body, a
        // light child no slot takes) has nothing to splice, and reaches the
        // tree only through what is dirty in its own right: a referrer or
        // description target (expandDependencies), a name host
        // (nameRelevantAncestor), the <details>' own `open`. Streaming into a
        // collapsed log must not re-walk the page on every batch.
        if (!isRenderedInFlatTree(r)) continue;
        return this.extract();
      }
      plans.push({
        root: r,
        id,
        parentId: existing.parentId,
        depth: existing.depth,
      });
    }

    // Delete every dirty subtree BEFORE re-extracting any of them. Interleaving
    // the two is unsafe when a node moved between two dirty containers in the
    // same batch: re-extracting the destination re-adds the node under its new
    // parent, and a later deleteSubtree on the source would then follow the
    // source's stale childIds and delete the node that now lives under the
    // destination — dropping it from the tree and leaving the destination
    // pointing at a missing child.
    for (const p of plans) {
      this.deleteSubtree(p.id);
    }

    for (const p of plans) {
      // A root detached earlier in this same batch must not be resurrected.
      // `getComputedStyle` on a detached element reports nothing hidden, so
      // `buildNode` would happily rebuild the subtree that was just removed
      // from the document, leaving it in the map as an orphan (unreachable
      // from the root, but present in `dom` mode output) and pinning the
      // detached elements via elementRefs. Pass 1 already deleted it; leave
      // it deleted and drop the parent's reference.
      if (!p.root.isConnected) {
        this.detachFromParent(p.parentId, p.id);
        continue;
      }
      extractDomTree(p.root, {
        nodes: this.domNodes,
        parentId: p.parentId,
        baseDepth: p.depth,
        includeFocused: false,
        redactInput: this.redactInput,
      });
      // If the re-extract skipped the root (it became hidden), the parent still references its now
      // deleted id. Drop that dangling child so the DOM map stays consistent
      // with a clean extraction.
      if (!this.domNodes.has(p.id)) {
        this.detachFromParent(p.parentId, p.id);
      }
      // Strict mode keeps no text previews (see RedactInputOption).
      if (!this.redactInput) this.updateAncestorDescendantText(p.root);
    }

    this.focusedId = this.resolveFocused();

    if (this.mode === "a11y") {
      const { domNodes, rootId, focusedId, source } = this;
      const a11y = buildA11yTree(domNodes, rootId, focusedId, source);
      this.a11yNodes = a11y.nodes;
      this.focusedId = a11y.focusedId;
    }

    return this.currentResult();
  }

  /**
   * Add every recorded control naming a popover, or something else it may
   * invoke, whose expanded state no longer matches its node. A popover shows
   * and hides with no attribute or event on the controls that invoke it, and
   * one can stop invoking with no mutation of its own: its target removed, or
   * no longer a popover. It reads a few attributes per such control, far
   * cheaper than re-extracting them all.
   *
   * The attributes find an invoker linked from script too: setting its
   * `popoverTargetElement` or `commandForElement` sets the attribute to "",
   * as the browser e2e pins.
   */
  private addMovedInvokers(dirty: Set<Element>): void {
    const refs = getElementRefs();
    for (const [id, node] of this.domNodes) {
      const tag = node.dom?.tagName;
      if (tag !== "button" && tag !== "input") continue;
      const el = refs.get(id);
      if (!el?.hasAttribute("popovertarget") && !el?.hasAttribute("commandfor"))
        continue;
      if (expandedState(el, node.a11y.role) !== node.a11y.states["expanded"])
        dirty.add(el);
    }
  }

  private adoptResult(result: ExtractionResult): void {
    this.domNodes = result.nodes;
    this.rootId = result.rootId;
    this.focusedId = result.focusedId;
    this.source = result.source;
    this.effectiveRoot = getElementRefs().get(this.rootId) ?? this.root;
    this.rebuildIndexes();

    if (this.mode === "a11y") {
      const { domNodes, rootId, focusedId, source } = this;
      const a11y = buildA11yTree(domNodes, rootId, focusedId, source);
      this.a11yNodes = a11y.nodes;
      this.focusedId = a11y.focusedId;
    } else {
      this.a11yNodes = new Map();
    }
  }

  /**
   * The DOM view of the last read, whichever `mode` runs: the tab sequence
   * reads it, since the a11y view drops a control inside `aria-hidden`. The
   * map is the extractor's own: copy it to hold it across a refresh.
   */
  domResult(): ExtractionResult {
    const focusedId = this.resolveFocused();
    const result = { ...this.currentResult(), nodes: this.domNodes };
    return focusedId ? { ...result, focusedId } : result;
  }

  private currentResult(): ExtractionResult {
    const nodes = this.mode === "a11y" ? this.a11yNodes : this.domNodes;
    return {
      nodes,
      rootId: this.rootId,
      ...(this.focusedId ? { focusedId: this.focusedId } : {}),
      source: this.source,
    };
  }

  private rebuildIndexes(): void {
    this.labelTargetIds.clear();
    this.referrersById.clear();

    const effectiveRoot = this.effectiveRoot ?? this.root;

    // One deep scan serves every pass (see extractDomTree).
    const referrers = deepQuerySelectorAll(
      effectiveRoot,
      "[aria-labelledby], [aria-describedby], input[list]",
    );
    // Read through the prototype: a referrer can be a `<form>` whose control
    // shadows `getAttribute`, and this runs inside the full extraction a
    // failed splice falls back to.
    for (const el of referrers) {
      const ids = (safeGetAttribute(el, "aria-labelledby") || "")
        .split(/\s+/)
        .filter(Boolean);
      for (const id of ids) {
        this.labelTargetIds.add(id);
        this.addReferrer(id, el);
      }
    }

    for (const el of referrers) {
      const ids = (safeGetAttribute(el, "aria-describedby") || "")
        .split(/\s+/)
        .filter(Boolean);
      for (const id of ids) {
        this.addReferrer(id, el);
      }
    }

    // An input's role follows the <datalist> its `list` names (role-map), so
    // that datalist appearing or going away has to re-extract the input. Not
    // narrowed to inputs: asking a referrer `matches()` throws on a form that
    // shadows it, and another element carrying a `list` only costs a
    // re-extraction it didn't need.
    for (const el of referrers) {
      const id = safeGetAttribute(el, "list");
      if (id) this.addReferrer(id, el);
    }
  }

  private addReferrer(id: string, el: Element): void {
    let set = this.referrersById.get(id);
    if (!set) {
      set = new Set();
      this.referrersById.set(id, set);
    }
    set.add(el);
  }

  /**
   * Seeds `ref`, which points at #`id`, into `dirty`, and the name-from-content
   * host it lends its name to when it is named by #`id`: `<button><span
   * aria-labelledby="x">` is named by #x, so the button goes stale with it. A
   * description or a `list` reaches no ancestor's name, so neither climbs.
   * Returns whether anything was added.
   */
  private markReferrer(ref: Element, id: string, dirty: Set<Element>): boolean {
    const before = dirty.size;
    dirty.add(ref);
    const labelledBy = safeGetAttribute(ref, "aria-labelledby");
    if (labelledBy?.split(/\s+/).includes(id)) {
      dirty.add(this.nameRelevantAncestor(ref));
    }
    return dirty.size !== before;
  }

  /**
   * Seeds every referrer of `el`'s id into `dirty`, through `markReferrer`.
   * Returns whether anything was added.
   */
  private markReferrersOf(el: Element, dirty: Set<Element>): boolean {
    const id = safeGetAttribute(el, "id");
    const referrers = id ? this.referrersById.get(id) : undefined;
    if (!id || !referrers) return false;
    let added = false;
    for (const ref of referrers) {
      if (this.markReferrer(ref, id, dirty)) added = true;
    }
    return added;
  }

  private processChildList(
    record: MutationRecord,
    dirty: Set<Element>,
  ): boolean {
    const target = record.target as Element;

    // Any structural change at the document/body/root level is too broad to
    // splice safely without re-evaluating modal/portal scope.
    if (
      target === this.root ||
      target === this.root.ownerDocument.body ||
      target === this.root.ownerDocument.documentElement ||
      target === this.effectiveRoot
    ) {
      return true;
    }

    dirty.add(target);

    // A childList change can be a text replacement delivered as node churn
    // (e.g. `el.textContent = "..."` swaps the text node). If `target` sits
    // inside a name-from-content host, that host's accessible name is built
    // from this text, so it must be re-extracted too — mirroring the
    // characterData path's `nameRelevantAncestor` climb.
    dirty.add(this.nameRelevantAncestor(target));

    const markReferenced = (el: Element): void => {
      this.markReferrersOf(el, dirty);

      addMovedLabel(el, target, dirty, (c) => this.nameRelevantAncestor(c));

      for (const attr of ["aria-labelledby", "aria-describedby", "for"]) {
        const value = safeGetAttribute(el, attr);
        if (!value) continue;
        for (const refId of value.split(/\s+/).filter(Boolean)) {
          const refEl = el.ownerDocument?.getElementById(refId);
          if (refEl) dirty.add(refEl);
        }
      }
    };

    const handleNode = (n: Node): boolean => {
      // Clobber-safe: a `<form>` whose control is named `nodeType` reads as no
      // element at all, so an added or removed one was never checked for an
      // overlay, and the referrers its subtree's ids feed were left stale.
      if (safeNodeType(n) !== 1 /* ELEMENT_NODE */) return false;
      const el = n as Element;

      if (containsOverlaySignal(el)) {
        return true;
      }

      // Adding or removing an <img usemap> changes whether a map's areas are
      // rendered, wherever that map is: the same reach as a `usemap` change.
      // `matches` through the prototype: an added <form> can shadow it.
      if (safeMatches(el, "img[usemap]") || el.querySelector("img[usemap]")) {
        return true;
      }

      // A sensitive field's popup is not its descendant, so a field (or a
      // combobox around one) arriving or leaving with a relation moves which
      // choices are withheld outside this subtree.
      if (bringsSensitivePopup(el, target)) return true;

      // The id a referrer points at (or a reference attribute) may live on a
      // descendant of the added/removed node, not just the node itself, so
      // scan the whole subtree to keep referrers in sync with a full extract.
      markReferenced(el);
      for (const desc of el.querySelectorAll(
        "[id], [aria-labelledby], [aria-describedby], [for]",
      )) {
        markReferenced(desc);
      }

      return false;
    };

    for (const n of record.addedNodes) {
      if (handleNode(n)) return true;
    }
    for (const n of record.removedNodes) {
      if (handleNode(n)) return true;
    }

    return false;
  }

  /**
   * The `<map>`s used by an `<img usemap>` that is `el` or inside it, wherever
   * in the extraction scope they sit, shadow roots included. Images inside a
   * shadow root use no map (see image-map.ts), so a light-DOM search is enough
   * for them.
   */
  private mapsUsedWithin(el: Element): Element[] {
    // Any restyled element is asked, and a <form> can shadow `matches`.
    const images = safeMatches(el, "img[usemap]")
      ? [el]
      : Array.from(el.querySelectorAll("img[usemap]"));
    const names = new Set<string>();
    for (const img of images) {
      const usemap = safeGetAttribute(img, "usemap") ?? "";
      if (usemap.startsWith("#")) names.add(usemap.slice(1));
    }
    if (names.size === 0) return [];
    return deepQuerySelectorAll(this.effectiveRoot ?? this.root, "map").filter(
      (map) =>
        [safeGetAttribute(map, "name"), safeGetAttribute(map, "id")].some(
          (name) => name !== null && names.has(name),
        ),
    );
  }

  /**
   * The outermost name-from-content host whose accessible name is computed from
   * `el`'s content. Nested hosts (`<a><h3>text</h3></a>`) both derive their name
   * from the inner text, so re-extracting only the innermost would leave the
   * outer host's name stale — we climb to the outermost, stopping at a
   * name-barrier role, which halts content-name propagation to ancestors.
   * HTML-AAM owner→child edges (`fieldset`/`legend`, `details`/`summary`,
   * `table`/`caption`) are included even though the owner is not a
   * name-from-content host; without that the climb stops at the child. So is
   * the paragraph around a role-less inline wrapper (`textRunHost`), which
   * names itself from the wrapper's text.
   * Falls back to `el` when no enclosing host exists.
   */
  private nameRelevantAncestor(el: Element): Element {
    let node: Element | null = el;
    let outermostHost: Element | null = null;
    const scope = this.effectiveRoot ?? this.root;
    while (node && withinBody(node)) {
      const owner = node === scope ? null : htmlAamNameOwner(node);
      if (owner) outermostHost = owner;
      else if (isNameFromContentHost(node)) outermostHost = node;
      // A role-less inline wrapper's text is the paragraph's around it, so the
      // paragraph is a host for it too, one level out.
      const runHost = node === scope ? null : textRunHost(node);
      if (runHost) outermostHost = runHost;
      // A name-source child is often itself a barrier (`caption`). Don't stop
      // there when its owner still needs the re-extract.
      //
      // Nor stop at a barrier we STARTED from. Its own text still never reaches
      // an ancestor's name — that is what the break is for, and a mutation
      // deeper inside it still stops here — but whether it renders a box does:
      // the box separates the text either side of it (see `needsSpaceAround` in
      // extraction/dom-extractor), so hiding `<div role="group">` inside
      // `<h1>Save<div role="group"></div>now</h1>` turns "Save now" into
      // "Savenow". Climbing past the starting element is what lets that host be
      // re-extracted; when no host encloses it, the fall back to `el` keeps the
      // dirty region exactly as narrow as before.
      if (!owner && node !== el && closesName(node)) break;
      // The root itself may be the host (an inspector scoped to a grid row),
      // but nothing above it is in scope.
      if (node === scope) break;
      node = safeParentElement(node);
    }
    return outermostHost ?? el;
  }

  private expandDependencies(dirty: Set<Element>): void {
    // Each label's controls are added once: a later pass adds none.
    const labels = new Set<Element>();
    let changed = true;
    while (changed) {
      changed = false;
      for (const el of Array.from(dirty)) {
        // Walk the ancestor chain, not just `el`. An aria-labelledby /
        // aria-describedby reference points at a whole element, and the
        // referrer borrows that element's entire text — so a change anywhere
        // inside it makes the referrer's name/description stale. The id
        // commonly sits on a plain wrapper (`<div id="lbl"><span>…</span>`)
        // that is neither the changed node's parent nor a name-from-content
        // host, so nothing else would ever seed it into the dirty set.
        //
        // Stop at the effective root — that is the scope `referrersById` was
        // indexed over, and it may sit ABOVE `this.root` when a portal pivoted
        // extraction to body.
        const stopAt = this.effectiveRoot ?? this.root;
        let ancestor: Element | null = el;
        while (ancestor) {
          if (this.markReferrersOf(ancestor, dirty)) changed = true;
          // A change inside a label renames what it labels, and what reads
          // that control's name.
          if (
            safeTagName(ancestor) === "label" &&
            !labels.has(ancestor) &&
            labels.add(ancestor) &&
            addLabelledControls(ancestor, dirty, (control) =>
              this.nameRelevantAncestor(control),
            )
          )
            changed = true;
          if (ancestor === stopAt) break;
          ancestor = safeParentElement(ancestor);
        }
      }
    }
  }

  private collapseToOutermost(elements: Set<Element>): Element[] {
    // Any dirty element can be a <form> whose control shadows `contains`.
    const list = Array.from(elements);
    return list.filter(
      (el) => !list.some((other) => other !== el && safeContains(other, el)),
    );
  }

  /**
   * After a partial re-extract, the dirty root's own `dom.descendantText` is
   * fresh but every ancestor still holds the old preview. Recompute it for each
   * ancestor up to the configured root.
   *
   * This is a pure text walk (no getComputedStyle), so even walking to the
   * root is much cheaper than re-extracting the whole page.
   */
  private updateAncestorDescendantText(dirtyRoot: Element): void {
    let el: Element | null = safeParentElement(dirtyRoot);
    // One read of the DOM for the whole climb: each ancestor reuses its child's.
    const memo: DescendantTextMemo = new WeakMap();
    while (el) {
      const id = getNodeId(el);
      const node = this.domNodes.get(id);
      const text = node?.dom && getDescendantText(el, memo);
      if (node?.dom && text !== node.dom.descendantText) {
        // A new node rather than a write to this one: see `detachFromParent`.
        this.domNodes.set(id, {
          ...node,
          dom: { ...node.dom, descendantText: text as string },
        });
      }
      if (el === this.root || el === this.effectiveRoot) break;
      el = safeParentElement(el);
    }
  }

  /**
   * Remove `childId` from its parent's child list, if both still exist.
   * Keeps the map free of parents pointing at nodes that are no longer in it —
   * `buildA11yTree` tolerates a dangling id, but `dom` mode hands the map
   * straight to consumers.
   *
   * The parent is replaced rather than written to: a result an earlier
   * refresh handed out holds the same node, and must keep the children it
   * had. The panel's change marks compare the two.
   */
  private detachFromParent(parentId: string | null, childId: string): void {
    if (!parentId) return;
    const parent = this.domNodes.get(parentId);
    if (!parent) return;
    this.domNodes.set(parentId, {
      ...parent,
      childIds: parent.childIds.filter((cid) => cid !== childId),
    });
  }

  private deleteSubtree(nodeId: string): void {
    const node = this.domNodes.get(nodeId);
    if (!node) return;
    for (const childId of [...node.childIds]) {
      this.deleteSubtree(childId);
    }
    this.domNodes.delete(nodeId);
  }

  private resolveFocused(): string | undefined {
    const active = resolveFocusedElement(this.root.ownerDocument);
    if (!active) return undefined;
    const id = getElementRefs().findId(active);
    return id && this.domNodes.has(id) ? id : undefined;
  }
}
