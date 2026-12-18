// How the timeline recorder tells that a live region arrived holding its
// text: inserted with it, or shown with it from out of the accessibility
// tree. Kept apart from the recorder, which decides when regions are read.

import { renderingParent } from "../extraction/flat-tree.js";
import { getImplicitRole } from "../extraction/role-map.js";

import { holds, outOfTree, regionLevel } from "./timeline-regions.js";
import type { RootScope } from "./timeline-scope.js";

/** What a block put on the page: the regions it inserted in the root, and
 *  any node it added that holds the root, above it. */
export interface Inserted {
  regions: Set<Element>;
  above: Element[];
}

/** Did the block insert `el`: a region it put in the root, or anything in
 *  a node it added that holds the root? */
export function insertedBy(
  el: Element,
  inserted: Inserted,
  inRoot: (el: Element) => boolean,
): boolean {
  return (
    inserted.regions.has(el) ||
    (!inRoot(el) && inserted.above.some((node) => holds(node, el)))
  );
}

/** How a region came to assistive tech in a block, holding its text. */
export type Arrival = "inserted" | "revealed";

/**
 * Did `region`, which arrived in the block, arrive with no live region
 * already on the page around it to announce what was added to it, as a
 * toast container or a `log` does? Walked past the root, since assistive
 * tech knows a container above it all the same. The nearest region around
 * it decides, skipping those that arrived in the block too (`arrived`),
 * except an `alert`, which is announced on arrival with all it holds: one
 * that announces does, and one switched off, arrived or not, silences it
 * for the regions beyond. With none, the region arrived alone.
 */
export function arrivedAlone(
  region: Element,
  arrived: (el: Element) => boolean,
): boolean {
  for (let el = renderingParent(region); el; el = renderingParent(el)) {
    const level = regionLevel(el);
    if (level === "off") return true;
    // One out of the tree, though its child shows (`visibility`), says
    // nothing for it.
    if (!level || outOfTree(el)) continue;
    if (!arrived(el)) return false;
    if (getImplicitRole(el) === "alert") return false;
  }
  return true;
}

/**
 * How `region`, read in a block, came to assistive tech holding its text:
 * `inserted` when it is in `inserted`, `revealed` when it otherwise
 * `arrived` (shown from out of the tree), or null when it was there already
 * or a live region already around it announces the addition
 * ({@link arrivedAlone}).
 */
export function arrivalOf(
  region: Element,
  arrived: (el: Element) => boolean,
  inserted: ReadonlySet<Element>,
): Arrival | null {
  if (!arrived(region) || !arrivedAlone(region, arrived)) return null;
  return inserted.has(region) ? "inserted" : "revealed";
}

/**
 * Which regions were out of the accessibility tree when last read
 * ({@link outOfTree}), so that one a block shows holding text was revealed
 * with it. Every region in the root, and every live region above it, is
 * read again once each block settles ({@link refresh}), so a region a
 * block hid or showed without changing it or anything around it (a
 * sibling's state, `[aria-expanded="true"] + .message`) is known as it is.
 * Per recorder, never module scope: `core` runs as more than one copy.
 */
export class Exposure {
  private readonly unexposed = new Set<Element>();
  /** The live regions around the root, outside it. */
  private readonly above: Element[] = [];

  /** Start with the regions `regionsOf` gives, and `root`'s live
   *  ancestors, read. */
  constructor(
    root: Element,
    private readonly regionsOf: () => Iterable<Element>,
  ) {
    for (let el = renderingParent(root); el; el = renderingParent(el)) {
      if (regionLevel(el) !== null) this.above.push(el);
    }
    this.refresh();
  }

  /** Note whether `region` is out of the tree now. */
  read(region: Element): void {
    if (outOfTree(region)) this.unexposed.add(region);
    else this.unexposed.delete(region);
  }

  /** Forget `region`, gone from the page or no region any more: back, it
   *  is inserted, not revealed. */
  forget(region: Element): void {
    this.unexposed.delete(region);
  }

  /**
   * The regions out of the tree when last read and in it now. Read for
   * every region before any is read again: one shown in the block counts as
   * arriving for the regions inside it. One in the root that the block
   * didn't change goes in `changed` too, at the block's start and at each
   * of its `records` that could have shown it: any attribute change, such
   * as a sibling's or another region's class, and any change outside every
   * live region, but not text written into another region. `heardAt` takes
   * the latest of those that the reads at its focus moves and interactions
   * allow.
   */
  revealed(
    changed: Map<Element, number[]>,
    records: readonly MutationRecord[],
    scope: Pick<RootScope, "inRoot" | "regionsHolding">,
  ): Set<Element> {
    const spots = [0];
    for (const [i, { type, target }] of records.entries()) {
      const text = scope.regionsHolding(target).length > 0;
      if (type === "attributes" || !text) spots.push(2 * i + 1);
    }
    const shown = new Set<Element>();
    for (const region of this.unexposed) {
      if (outOfTree(region)) continue;
      shown.add(region);
      if (!changed.has(region) && scope.inRoot(region)) {
        changed.set(region, spots);
      }
    }
    return shown;
  }

  /** Read every region again, once a block has settled, and forget those
   *  no longer there. Returns the ones newly out of the tree. */
  refresh(): Element[] {
    const all = new Set([...this.regionsOf(), ...this.above]);
    for (const region of this.unexposed) {
      if (!all.has(region)) this.unexposed.delete(region);
    }
    const hidden: Element[] = [];
    for (const region of all) {
      const was = this.unexposed.has(region);
      this.read(region);
      if (!was && this.unexposed.has(region)) hidden.push(region);
    }
    return hidden;
  }
}
