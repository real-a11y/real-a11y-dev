// How the timeline recorder tells that a live region arrived holding its
// text: inserted with it, or shown with it from out of the accessibility
// tree. Kept apart from the recorder, which decides when regions are read.

import { renderingParent } from "../extraction/flat-tree.js";
import { getImplicitRole } from "../extraction/role-map.js";

import { outOfTree, regionLevel } from "./timeline-regions.js";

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
    if (!level) continue;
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
 * with it. Per recorder, never module scope: `core` runs as more than one
 * copy.
 */
export class Exposure {
  private readonly unexposed = new WeakSet<Element>();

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

  /** The `regions` out of the tree when last read and in it now. Read for
   *  every region before any is read again: one shown in the block counts
   *  as arriving for the regions inside it. */
  revealed(regions: Iterable<Element>): Set<Element> {
    const shown = new Set<Element>();
    for (const region of regions) {
      if (this.unexposed.has(region) && !outOfTree(region)) shown.add(region);
    }
    return shown;
  }
}
