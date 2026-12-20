import { buildA11yTree } from "../extraction/a11y-extractor.js";
import { withAriaOwnerIndex } from "../extraction/aria-owner.js";
import {
  safeContains,
  safeGetAttribute,
  safeMatches,
  safeNodeType,
  safeParentElement,
  safeQuerySelectorAll,
  safeTagName,
} from "../extraction/clobber-safe.js";
import {
  containsOverlaySignal,
  expandedState,
  extractDomTree,
  getDescendantText,
  getElementRefs,
  resolveEffectiveRoot,
  resolveFocusedElement,
  type RedactInputOption,
} from "../extraction/dom-extractor.js";
import {
  excludedAround,
  exclusionOf,
  holdsExcluded,
  previewsWithout,
  sameExclusion,
  type ExcludeOption,
  type Exclusion,
} from "../extraction/exclude.js";
import { flatParent, isRenderedInFlatTree } from "../extraction/flat-tree.js";
import { mapsUsedWithin } from "../extraction/image-map.js";
import { resolveRelationsIn } from "../extraction/relations.js";
import type { ExtractionResult, SemanticNode, TreeChange } from "../types.js";
import { getNodeId } from "../utils/id-generator.js";
import { warnOutsideProduction } from "../utils/warn.js";

import {
  invokersIn,
  partsRadioGroup,
  reachedAcross,
} from "./left-out-reach.js";
import {
  forcesFullExtraction,
  IMAGE_RENDERING_ATTRS,
  bringsSensitivePopup,
  movesErrorMessage,
  movesSensitiveChoice,
  SCOPE_ATTRS,
} from "./live-tree-attrs.js";
import { nameHostAround } from "./name-host.js";
import { ReferrerIndex } from "./referrer-index.js";
import {
  addLabelledControls,
  addMovedLabel,
  addMovedNativeStates,
  type WithheldStates,
  addValueReaders,
} from "./value-readers.js";

export interface LiveTreeExtractorOptions
  extends RedactInputOption, ExcludeOption {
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
  /** What every read leaves out: see {@link ExcludeOption}. */
  readonly exclude: readonly string[];
  /**
   * What `exclude` named at the last full extraction, which is all the tree
   * was cut of: a splice re-reads a region whole, so it is only for a batch
   * that left this as it was, and touched nothing holding any of it.
   */
  private exclusion: Exclusion = { matched: [], elements: new Set() };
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

  /** Whether the last full extraction parted a radio button group, some of
   *  its radios left out and some not ({@link partsRadioGroup}). */
  private parted = false;

  /** Who refers to which id, in the tree's scope. */
  private readonly referrers = new ReferrerIndex();
  /** The name host a change at `el` reaches: see {@link nameHostAround}. */
  private readonly hostOf = (el: Element): Element =>
    nameHostAround(el, this.effectiveRoot ?? this.root);
  /** Whether {@link refresh} has warned about falling back yet. */
  private warnedFallback = false;

  constructor(root: Element, options: LiveTreeExtractorOptions = {}) {
    this.root = root;
    // Definite assignment: extract() sets this, but TS can't see through it.
    this.scopeRoot = root;
    this.mode = options.mode ?? "a11y";
    this.redactInput = Boolean(options.redactInput);
    this.exclude = [...(options.exclude ?? [])];
    this.extract();
  }

  /** Perform a full, clean extraction from the configured root. */
  extract(): ExtractionResult {
    // Resolve before extracting. Both run in the same synchronous task, so the
    // DOM cannot change between them and `extractDomTree` is guaranteed to pick
    // this same scope — which is what makes the later `scopeMoved()` comparison
    // meaningful. The duplicated resolution is a tiny fraction of a full walk.
    this.exclusion = exclusionOf(this.root, this.exclude);
    this.scopeRoot = resolveEffectiveRoot(this.root, this.exclusion.elements);
    this.parted = partsRadioGroup(this.scopeRoot, this.exclusion.elements);
    const result = extractDomTree(this.root, {
      redactInput: this.redactInput,
      exclude: this.exclude,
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
    return (
      resolveEffectiveRoot(this.root, this.exclusion.elements) !==
      this.scopeRoot
    );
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

  /**
   * Which of `leftOut`, elements this tree leaves out, it still reads from:
   * one inside a name host or a field, one holding an element that something
   * in the tree refers to, or a label for a control in it, or one that
   * decides something else of a node out here (`reachedAcross`). A
   * change inside one of those moves a node of the tree, and only
   * {@link refresh} finds which; a change inside any other moves nothing, so
   * the observer need not report it.
   *
   * The reach is the splice's own (its index of referrers, the name host
   * around, `expandDependencies`), asked of each element as a whole, so the
   * two cannot disagree about what a change touches.
   */
  readFrom(leftOut: ReadonlySet<Element>): ReadonlySet<Element> {
    if (leftOut.size === 0) return leftOut;
    try {
      return withAriaOwnerIndex(() => {
        this.referrers.rebuild(this.effectiveRoot ?? this.root);
        // No name or value, but read all the same: an owner, a popover, a
        // radio in there that a node out here answers to.
        const read = reachedAcross(this.effectiveRoot ?? this.root, leftOut);
        for (const el of leftOut) {
          if (read.has(el)) continue;
          const dirty = new Set<Element>([
            el,
            this.hostOf(el),
            // A reference names an element, and a label its control, wherever
            // in here either sits.
            ...safeQuerySelectorAll(el, "[id], label"),
          ]);
          addValueReaders(dirty, this.hostOf);
          this.expandDependencies(dirty);
          for (const reached of dirty) {
            if (excludedAround(reached, leftOut)) continue;
            read.add(el);
            break;
          }
        }
        return read;
      });
    } catch {
      // A page that breaks the walk (see `refresh`): every change is reported.
      return leftOut;
    }
  }

  /** The incremental half of {@link refresh}. */
  private splice(change: TreeChange): ExtractionResult {
    // An overlay that mounted, or an element that began to match: only a
    // whole read cuts it, and counts it in the tree's `source`.
    if (!sameExclusion(exclusionOf(this.root, this.exclude), this.exclusion)) {
      return this.extract();
    }
    // What a tree with something left out says of a modal dialog
    // (`source.behindModal`) is read from the whole of it.
    if (this.source?.behindModal !== undefined) return this.extract();
    // A radio group with radios on both sides has one tab stop, and a whole
    // read marks the radios it keeps when the cut took it. Which radio holds
    // it moves with no event or mutation (`checked` set by script), and one
    // left out has no node here to tell by.
    if (
      this.parted ||
      partsRadioGroup(this.effectiveRoot ?? this.root, this.exclusion.elements)
    ) {
      return this.extract();
    }

    // Rebuild reference indexes from the live DOM so we can expand the dirty
    // region to cover accessibility dependencies (aria-labelledby, label[for]).
    this.referrers.rebuild(this.effectiveRoot ?? this.root);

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
            movesErrorMessage(target, attr) ||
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
            for (const map of mapsUsedWithin(
              target,
              this.effectiveRoot ?? this.root,
            ))
              dirty.add(map);
          }
          // A name-affecting attribute (aria-label, role, alt, title, …) on a
          // descendant also changes the accessible name of an enclosing
          // name-from-content host, which is computed from that descendant's
          // content. Re-extract the host too so its name doesn't go stale.
          dirty.add(this.hostOf(target));
          // A `role` change can turn the target into a name-barrier role, and
          // nameHostAround reads the post-mutation role, so its climb
          // stops at the now-barrier target and never reaches an enclosing
          // host whose name just lost (or gained) this subtree's text. Climb
          // from the parent so that host is still re-extracted.
          if (attr === "role") {
            const parent = safeParentElement(target);
            if (parent) dirty.add(this.hostOf(parent));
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
            dirty.add(this.hostOf(parent));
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
      addValueReaders(dirty, this.hostOf);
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

    // What is left out has no node to read again: a change inside it reaches
    // the tree only through what reads from it, dirty in its own right.
    const roots = this.collapseToOutermost(dirty).filter(
      (el) => !excludedAround(el, this.exclusion.elements),
    );
    if (roots.length === 0) {
      return this.scopeMoved() ? this.extract() : this.currentResult();
    }

    // A region holding something left out would be read back with it.
    if (holdsExcluded(roots, this.exclusion.elements)) return this.extract();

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
        // (nameHostAround), the <details>' own `open`. Streaming into a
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

    // What a relation resolves to depends on the whole map, which the patches
    // above changed: a target shown or hidden, a source that gained one.
    const base = this.effectiveRoot ?? this.root;
    resolveRelationsIn(base, this.domNodes, getElementRefs(), this.redactInput);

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
   */
  private addMovedInvokers(dirty: Set<Element>): void {
    for (const [el, node] of invokersIn(this.domNodes)) {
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
    this.referrers.rebuild(this.effectiveRoot ?? this.root);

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
    // characterData path's `nameHostAround` climb.
    dirty.add(this.hostOf(target));

    const markReferenced = (el: Element): void => {
      this.referrers.markReferrersOf(el, dirty, this.hostOf);

      addMovedLabel(el, target, dirty, this.hostOf);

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
        // Stop at the effective root — that is the scope `referrers` was
        // indexed over, and it may sit ABOVE `this.root` when a portal pivoted
        // extraction to body.
        const stopAt = this.effectiveRoot ?? this.root;
        let ancestor: Element | null = el;
        while (ancestor) {
          if (this.referrers.markReferrersOf(ancestor, dirty, this.hostOf))
            changed = true;
          // A change inside a label renames what it labels, and what reads
          // that control's name.
          if (
            safeTagName(ancestor) === "label" &&
            !labels.has(ancestor) &&
            labels.add(ancestor) &&
            addLabelledControls(ancestor, dirty, this.hostOf)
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
    const memo = previewsWithout(this.exclusion.elements);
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
