/**
 * Who refers to which id, for a live tree: every `aria-labelledby`,
 * `aria-describedby` and `list` in its scope, by the id each names. A change
 * inside an element with that id leaves its referrers stale, wherever in the
 * tree they sit, so a splice reads them again.
 */

import { safeGetAttribute } from "../extraction/clobber-safe.js";
import { deepQuerySelectorAll } from "../extraction/flat-tree.js";

export class ReferrerIndex {
  private readonly byId = new Map<string, Set<Element>>();

  /** Index `scope` again, from the page as it is now. */
  rebuild(scope: Element): void {
    this.byId.clear();

    // One deep scan serves every pass (see extractDomTree).
    const referrers = deepQuerySelectorAll(
      scope,
      "[aria-labelledby], [aria-describedby], input[list]",
    );
    // Read through the prototype: a referrer can be a `<form>` whose control
    // shadows `getAttribute`, and this runs inside the full extraction a
    // failed splice falls back to.
    // One attribute at a time, over all of them: the order referrers enter a
    // set is the order a splice reads them again.
    for (const attr of ["aria-labelledby", "aria-describedby"]) {
      for (const el of referrers) {
        const ids = (safeGetAttribute(el, attr) || "")
          .split(/\s+/)
          .filter(Boolean);
        for (const id of ids) this.add(id, el);
      }
    }

    // An input's role follows the <datalist> its `list` names (role-map), so
    // that datalist appearing or going away has to re-extract the input. Not
    // narrowed to inputs: asking a referrer `matches()` throws on a form that
    // shadows it, and another element carrying a `list` only costs a
    // re-extraction it didn't need.
    for (const el of referrers) {
      const id = safeGetAttribute(el, "list");
      if (id) this.add(id, el);
    }
  }

  private add(id: string, el: Element): void {
    let set = this.byId.get(id);
    if (!set) {
      set = new Set();
      this.byId.set(id, set);
    }
    set.add(el);
  }

  /**
   * Seeds `ref`, which points at #`id`, into `dirty`, and the name-from-content
   * host it lends its name to (`hostOf`) when it is named by #`id`:
   * `<button><span aria-labelledby="x">` is named by #x, so the button goes
   * stale with it. A description or a `list` reaches no ancestor's name, so
   * neither climbs. Returns whether anything was added.
   */
  private mark(
    ref: Element,
    id: string,
    dirty: Set<Element>,
    hostOf: (el: Element) => Element,
  ): boolean {
    const before = dirty.size;
    dirty.add(ref);
    const labelledBy = safeGetAttribute(ref, "aria-labelledby");
    if (labelledBy?.split(/\s+/).includes(id)) dirty.add(hostOf(ref));
    return dirty.size !== before;
  }

  /**
   * Seeds every referrer of `el`'s id into `dirty`, with the name host each
   * lends its name to. Returns whether anything was added.
   */
  markReferrersOf(
    el: Element,
    dirty: Set<Element>,
    hostOf: (el: Element) => Element,
  ): boolean {
    const id = safeGetAttribute(el, "id");
    const referrers = id ? this.byId.get(id) : undefined;
    if (!id || !referrers) return false;
    let added = false;
    for (const ref of referrers) {
      if (this.mark(ref, id, dirty, hostOf)) added = true;
    }
    return added;
  }
}
