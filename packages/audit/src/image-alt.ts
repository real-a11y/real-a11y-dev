/** `image-alt`: an exposed image with no accessible name. */
import {
  isNativeIframeRole,
  linearize,
  type ExtractionResult,
  type SemanticNode,
} from "@real-a11y-dev/core";

import { imageAltMessage } from "./image-alt-message.js";
import { locate } from "./locate.js";

import type { Finding } from "./index.js";

/**
 * Roles whose children are presentational (WAI-ARIA 1.2 §5.2.9, the
 * `childrenPresentational` roles in aria-query): "User agents SHOULD NOT expose
 * descendants of this element through the platform accessibility API."
 * `link` is deliberately absent — its children are not presentational.
 */
const PRESENTATIONAL_CHILDREN_ROLES: ReadonlySet<string> = new Set([
  "button",
  "checkbox",
  "doc-pagebreak",
  "graphics-symbol",
  "img",
  "menuitemcheckbox",
  "menuitemradio",
  "meter",
  "option",
  "progressbar",
  "radio",
  "scrollbar",
  "separator",
  "slider",
  "switch",
  "tab",
]);

/**
 * True when the nearest ancestor of `node` with presentational children has a
 * name of its own. Assistive technology meets that ancestor by its name and
 * never the image inside it, even though Chromium keeps the image (an icon
 * `<svg>` in a named `<button>`) in its tree. Only the nearest one counts, so an
 * image in an unnamed button is reported wherever that button sits. The walk
 * stays inside the image's own document: it stops at a native iframe row.
 */
function insideNamedPresentationalParent(
  tree: ExtractionResult,
  node: SemanticNode,
): boolean {
  for (
    let parent = node.parentId ? tree.nodes.get(node.parentId) : undefined;
    parent;
    parent = parent.parentId ? tree.nodes.get(parent.parentId) : undefined
  ) {
    // A native tree grafts each frame's document under its iframe row. The
    // presentational-children rule stops at the document's edge, so a named
    // button around an <iframe> says nothing about the frame's images.
    if (isNativeIframeRole(parent.a11y.role)) return false;
    if (PRESENTATIONAL_CHILDREN_ROLES.has(parent.a11y.role))
      return parent.a11y.name.trim().length > 0;
  }
  return false;
}

/** `image-alt`: an `img` node with no accessible name. Appends to `findings`. */
export function imageAltFindings(
  tree: ExtractionResult,
  findings: Finding[],
): void {
  for (const node of linearize(tree)) {
    if (node.a11y.role !== "img") continue;
    if (node.a11y.name.trim().length > 0) continue;
    // Contract: report every exposed image with no name. The rule relies on
    // the producers to keep decorative `alt=""` images out of the tree
    // (HTML-AAM §3.5.57). A focusable image with no name is reported too.
    // An image inside a named button, tab, option… is not: that ancestor's
    // children are presentational (WAI-ARIA 1.2 §5.2.9), so AT never meets the
    // image. An image in an unnamed one is still reported, since its text
    // alternative is what would name the control.
    if (insideNamedPresentationalParent(tree, node)) continue;
    const tag = node.dom?.tagName;
    findings.push({
      rule: "image-alt",
      severity: "warning",
      role: "img",
      ...(tag ? { tagName: tag } : {}),
      message: imageAltMessage(tag),
      ...locate(node, tree),
    });
  }
}
