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
 * with it. Those inside the root are read whenever a block changes them,
 * and every one still out of the tree once each block settles
 * ({@link refresh}), so a region a block showed without changing it (a
 * sibling's state, `:checked + .message`) is known to be shown before it
 * is written into. The live regions above the root are read then too.
 * Per recorder, never module scope: `core` runs as more than one copy.
 */
export class Exposure {
  private readonly unexposed = new Set<Element>();
  /** The live regions around the root, outside it. */
  private readonly above: Element[] = [];

  /** Start with `root`'s regions as `regions` and its live ancestors read. */
  constructor(root: Element, regions: Iterable<Element>) {
    for (let el = renderingParent(root); el; el = renderingParent(el)) {
      if (regionLevel(el) !== null) this.above.push(el);
    }
    for (const region of [...regions, ...this.above]) this.read(region);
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

  /** The regions out of the tree when last read and in it now. Read for
   *  every region before any is read again: one shown in the block counts
   *  as arriving for the regions inside it. */
  revealed(): Set<Element> {
    const shown = new Set<Element>();
    for (const region of this.unexposed) {
      if (!outOfTree(region)) shown.add(region);
    }
    return shown;
  }

  /** Read again every region out of the tree when last read, and those
   *  above the root, once a block has settled. */
  refresh(): void {
    for (const region of [...this.unexposed, ...this.above]) {
      if (region.isConnected) this.read(region);
      else this.forget(region);
    }
  }
}
