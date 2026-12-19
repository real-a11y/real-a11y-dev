/**
 * Whose name a change reaches, for a live tree: see {@link nameHostAround}.
 */

import { safeParentElement } from "../extraction/clobber-safe.js";
import {
  htmlAamNameOwner,
  isNameFromContentHost,
  textRunHost,
} from "../extraction/dom-extractor.js";

import { closesName, withinBody } from "./value-readers.js";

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
 * Falls back to `el` when no enclosing host exists. Nothing above `scope`,
 * the element the tree is read from, is looked at.
 */
export function nameHostAround(el: Element, scope: Element): Element {
  let node: Element | null = el;
  let outermostHost: Element | null = null;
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
