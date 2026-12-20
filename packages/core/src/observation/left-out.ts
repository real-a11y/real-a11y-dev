/**
 * What a `DomObserver` knows of what its tree leaves out (`exclude`), so it
 * can stay quiet about a change in there that moves nothing the tree shows.
 */

import {
  excludedAround,
  exclusionOf,
  sameExclusion,
  stillExcluded,
  type Exclusion,
} from "../extraction/exclude.js";
import { resolveEffectiveRoot } from "../extraction/overlay-scope.js";

/**
 * The tree a `DomObserver` reports to, when it leaves something out
 * (`ExcludeOption`). A `LiveTreeExtractor` is one.
 */
export interface LeftOutTree {
  /** The selectors it leaves out. */
  readonly exclude: readonly string[];
  /**
   * Which of `leftOut` it still reads from: a change inside one of those is
   * reported like any other, since it moves a node of the tree. See
   * `LiveTreeExtractor.readFrom`.
   */
  readFrom(leftOut: ReadonlySet<Element>): ReadonlySet<Element>;
}

/**
 * One look at the page after another: what `exclude` named, where a read
 * would have started, and which of the named elements the tree read from. A
 * flush hands over to an extraction in the same task, so the last look is
 * what the tree on screen was cut of.
 */
export class LeftOutWatch {
  private leftOut: Exclusion = { matched: [], elements: new Set() };
  private scope: Element | null = null;
  private readFrom: ReadonlySet<Element> = new Set();

  constructor(
    private readonly root: Element,
    private readonly tree?: LeftOutTree,
  ) {}

  /** Whether the tree has a list at all: with none, nothing is left out. */
  get listed(): boolean {
    return Boolean(this.tree?.exclude.length);
  }

  /** Look again, and say whether any of it moved since the last look. */
  look(): boolean {
    if (!this.tree?.exclude.length) return false;
    const leftOut = exclusionOf(this.root, this.tree.exclude);
    const scope = resolveEffectiveRoot(this.root, leftOut.elements);
    const readFrom = this.tree.readFrom(leftOut.elements);
    const moved =
      scope !== this.scope ||
      !sameExclusion(leftOut, this.leftOut) ||
      readFrom.size !== this.readFrom.size ||
      [...readFrom].some((element) => !this.readFrom.has(element));
    this.leftOut = leftOut;
    this.scope = scope;
    this.readFrom = readFrom;
    return moved;
  }

  /**
   * Whether a change at `node` is one to drop: inside what the tree on screen
   * left out, where a read now would leave it out again, and nothing in the
   * tree reads from. All three: the change that makes an element match (a
   * class added to it) is one to report, and so is the one that ends it, and
   * so is one that renames a button outside.
   */
  drops(node: Node): boolean {
    const around = excludedAround(node, this.leftOut.elements);
    return (
      around !== undefined &&
      !this.readFrom.has(around) &&
      stillExcluded(around, this.tree?.exclude ?? [])
    );
  }
}
