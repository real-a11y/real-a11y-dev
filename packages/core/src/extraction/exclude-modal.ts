/**
 * What an in-page read says of an open modal dialog once `exclude` has taken
 * something out (`TreeSource.behindModal`). The meaning is the native read's
 * (`leaveOutRows` in `browser`'s native-exclude.ts), so an audit skips the
 * same checks whichever producer built the tree.
 *
 * Only a tree of the whole page says it. One read from an element never held
 * the page, so what it lacks says nothing about a dialog.
 */

import { withinOrAbove } from "../query/around.js";
import { linearize } from "../query/linearize.js";
import type { ExtractionResult, SemanticNode } from "../types.js";
import type { ElementRefMap } from "../utils/element-ref.js";

// A cycle, through `extractDomTree`. Nothing here runs while modules load.
import { buildA11yTree } from "./a11y-extractor.js";
import { isAriaHiddenValue } from "./aria-tokens.js";
import { safeGetAttribute, safeMatches, safeTagName } from "./clobber-safe.js";
import { deepQuerySelectorAll, laidOutIn } from "./flat-tree.js";
import { headingLevel } from "./heading-level.js";
import { PANEL_HOST_ATTRIBUTE } from "./overlay-reach.js";
import { isModal } from "./overlay-scope.js";
import { getImplicitRole } from "./role-map.js";

/** What the page's tree showed of its modal dialogs, before anything went. */
export interface ModalsShown {
  /** The page's root element, and its node's id. */
  root: Element;
  rootId: string;
  /** The dialogs' own elements. */
  dialogs: ReadonlySet<Element>;
  /** Their rows, with every row inside one or above one. */
  ofModals: ReadonlySet<string>;
  /** The tree showed something beside them. */
  beside: boolean;
}

function isModalDialog(node: SemanticNode): boolean {
  return (
    (node.a11y.role === "dialog" || node.a11y.role === "alertdialog") &&
    node.a11y.states["modal"] === true
  );
}

/** The rows the accessibility view of `nodes` shows, as they stand. */
function rowsOf(
  nodes: Map<string, SemanticNode>,
  rootId: string,
): { view: ExtractionResult; rows: SemanticNode[] } {
  const view = buildA11yTree(nodes, rootId);
  return { view, rows: linearize(view, { includeNotExposed: false }) };
}

/**
 * The modal dialogs `nodes` show, read before a cut. `undefined` when there
 * is none to say anything about: no dialog is open as modal, or the tree is
 * one element's and not the page's.
 */
export function modalsShown(
  nodes: Map<string, SemanticNode>,
  root: Element,
  refs: ElementRefMap,
): ModalsShown | undefined {
  const rootId = refs.findId(root);
  if (rootId === undefined || !safeMatches(root, "html, body"))
    return undefined;
  // Most pages have none: no second view is built for them.
  if (![...nodes.values()].some(isModalDialog)) return undefined;
  const { view, rows } = rowsOf(nodes, rootId);
  const modals = rows.filter(isModalDialog);
  if (modals.length === 0) return undefined;
  const ofModals = withinOrAbove(view.nodes, modals);
  const dialogs = new Set<Element>();
  for (const row of modals) {
    const element = refs.get(row.id);
    if (element) dialogs.add(element);
  }
  return {
    root,
    rootId,
    dialogs,
    ofModals,
    beside: rows.some((row) => !ofModals.has(row.id)),
  };
}

/**
 * Whether a modal dialog hides any of the page that is not in `excluded`,
 * where what is left of `nodes` after the cut would say otherwise.
 * `undefined` when the tree shows which: a row of the page's own is still
 * there, or the dialog is and the page is hidden behind it.
 */
export function behindModalOf(
  shown: ModalsShown,
  nodes: Map<string, SemanticNode>,
  excluded: ReadonlySet<Element>,
): boolean | undefined {
  const { rows: left } = rowsOf(nodes, shown.rootId);
  if (!left.every((row) => shown.ofModals.has(row.id))) return undefined;
  const notThePages = (element: Element): boolean =>
    shown.dialogs.has(element) ||
    safeGetAttribute(element, PANEL_HOST_ATTRIBUTE) !== null;
  // The rows can't say: a dev overlay beside an app made inert gives the same
  // ones as a page that held nothing but what was left out. The document
  // can: a page is hidden behind the dialogs when it hides an <h1> or a
  // <main> that is not in what was left out.
  const behind =
    // Unless the browser is what hides it, with no mark on the page to read.
    blocksPage(shown.dialogs) ||
    hidesPage(
      shown.root,
      (element) => excluded.has(element) || notThePages(element),
    ) ||
    // With nothing beside the dialogs, a page that hides neither anywhere
    // reads as it does with no list: hidden, for all the tree can show. One
    // that hides them only in what was left out has nothing behind a dialog.
    (!shown.beside && !hidesPage(shown.root, notThePages));
  return behind === left.some(isModalDialog) ? undefined : behind;
}

/**
 * One of `dialogs` was opened with `showModal()`, which hides all of the
 * page beside it whatever the page marks, so the document can't say what it
 * took. A read moves to such a dialog where it finds one
 * (`resolveEffectiveRoot`), and is then no tree of the page's. One inside a
 * shadow root it doesn't find, and that is the one that shows as a row here.
 */
function blocksPage(dialogs: ReadonlySet<Element>): boolean {
  return [...dialogs].some(
    (dialog) => safeTagName(dialog) === "dialog" && isModal(dialog),
  );
}

/** Every element whose markup could make it an `<h1>` or a `<main>`. */
const H1_OR_MAIN = "main, h1, h2, h3, h4, h5, h6, [role]";

/**
 * Whether the page under `root` has an `<h1>` or a `<main>` that `inert` or
 * `aria-hidden` hides, as an app hides its page behind its own dialog. One in
 * an element to `skip` is not the page's. As `domHidesPage` reads a document
 * for a native tree: those two are what a read of a hidden page can't say it
 * lacks, and the attribute alone says nothing, since an icon has it too.
 *
 * Read from the document, not the tree: `inert` leaves no node in either.
 */
function hidesPage(
  root: Element,
  skip: (element: Element) => boolean,
): boolean {
  const isHidden = (element: Element): boolean => {
    let hidden = false;
    let at: Element | null | undefined = element;
    while (at) {
      if (skip(at)) return false;
      hidden ||= hidesContent(at);
      at = laidOutIn(at);
    }
    // `undefined` is one that is in nothing, which hides no page.
    return hidden && at === null;
  };
  return deepQuerySelectorAll(root, H1_OR_MAIN).some(
    (element) => isH1OrMain(element) && isHidden(element),
  );
}

/** The element takes all it holds out of the accessibility tree. */
function hidesContent(element: Element): boolean {
  return (
    safeGetAttribute(element, "inert") !== null ||
    isAriaHiddenValue(safeGetAttribute(element, "aria-hidden"))
  );
}

/**
 * The element's markup makes it a level 1 heading or a main landmark. The
 * role is the one this producer's tree would give it were it not hidden, so
 * a presentational role the element can't take (it has a `tabindex`, or a
 * global ARIA attribute) leaves it the heading it is.
 */
function isH1OrMain(element: Element): boolean {
  const role = getImplicitRole(element);
  if (role === "main") return true;
  if (role !== "heading") return false;
  const level = safeGetAttribute(element, "aria-level");
  return headingLevel(safeTagName(element), role, level) === 1;
}
