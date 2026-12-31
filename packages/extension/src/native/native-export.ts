/**
 * Adapt a native-producer tree into the shape `@real-a11y-dev/serialize`
 * already knows how to render, so Copy/export reuses `serializeTree` /
 * `serializeOutline` instead of duplicating their formatting for a second
 * node shape. Two producers, one report format.
 *
 * `dom` / `interaction` / `ui` stay absent on every adapted node — exactly
 * what a native `SemanticNode` looks like elsewhere in this codebase (see
 * `SemanticNode`'s own doc comment) — and `linearize`/`getOutline` already
 * guard for that. `getTabSequence` also degrades gracefully (no
 * `interaction.isFocusable` on any node → empty sequence), but that reads as
 * "nothing focusable" rather than "we don't have this data", which is
 * actively misleading — callers should omit the tab-sequence view for a
 * native tree rather than serialize it. See `NATIVE_VIEWS` in `../sidepanel/
 * export.ts`.
 */

import type { ExtractionResult, SemanticNode } from "@real-a11y-dev/core";

import type { NativeNode } from "./native-actions.js";
import { nativeParentIndex } from "./native-tree-utils.js";

/**
 * Adapt a native tree (as held by the panel's `nativeNodes`/`nativeRootId`
 * state) into an `ExtractionResult` `serializeTree`/`serializeOutline` can
 * consume directly. `isExposedToAT: true` is a safe constant here: unlike
 * the DOM producer's walk (which visits every element and marks some
 * generic/unexposed), a native tree only ever contains nodes Chromium's own
 * AX tree already exposed — there is nothing further to distinguish.
 */
export function nativeToExtractionResult(
  nodes: Map<string, NativeNode>,
  rootId: string,
): ExtractionResult {
  const parentOf = nativeParentIndex(nodes);
  const semanticNodes = new Map<string, SemanticNode>();

  // Only structure, names, descriptions and states cross over. A field's
  // value (`value`, `rawValue`, `redacted`) and its placeholder deliberately
  // don't: a copied report is pasted into issues and PRs, and ADR-0001 leaves
  // values out of anything posted, which also means a sensitive field can't
  // leak through an export. The DOM producer's export leaves them out too.
  for (const node of nodes.values()) {
    // `properties` carries a field's `placeholder` (read from the page, like
    // the DOM producer's): it stays out of the copied report too.
    const { placeholder: _placeholder, ...properties } = node.properties ?? {};
    semanticNodes.set(node.id, {
      id: node.id,
      parentId: parentOf.get(node.id) ?? null,
      childIds: node.childIds ?? [],
      depth: node.depth,
      a11y: {
        role: node.role,
        name: node.name,
        description: node.description ?? "",
        states: node.states ?? {},
        properties,
        isExposedToAT: true,
      },
    });
  }

  // Chromium marks the focused node with the `focused` AX property, which
  // lands in `a11y.states` above. Promote it to the tree-level pointer
  // `serializeTree`'s `[focused]` marker actually reads — the same
  // promotion `@real-a11y-dev/browser`'s own native adapter does (see
  // `native-tree.ts`'s identical comment) — otherwise a native tree knows
  // where focus is and the export just doesn't say so.
  const focused = [...semanticNodes.values()].find(
    (node) => node.a11y.states.focused === true,
  );

  return {
    nodes: semanticNodes,
    rootId,
    ...(focused ? { focusedId: focused.id } : {}),
    source: { producer: "native" },
  };
}
