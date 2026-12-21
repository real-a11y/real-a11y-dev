/**
 * Chromium's IDREF relations (`controls`, `details`, `errormessage`,
 * `flowto`, `activedescendant`) as `a11y.relations`.
 *
 * One reader for every native transport. Chromium resolves each reference
 * itself and sends the targets as `relatedNodes` on an `idrefList` property
 * (and omits the property when no target resolves, when a target is hidden,
 * and for `errormessage` while the source is not invalid), so nothing is
 * resolved here: a backend node id becomes the tree's node id, and a target
 * the tree doesn't hold is dropped.
 *
 * @internal Shared between `core` and the native transports.
 */

import { RELATION_KEYS } from "../a11y-properties.js";
import type { A11yInfo } from "../types.js";

/** The part of a CDP `Accessibility.AXNode` this reads. */
export interface RawNativeAXRelationNode {
  ignored?: boolean;
  backendDOMNodeId?: number;
  properties?: Array<{
    name: string;
    value?: {
      type?: string;
      value?: unknown;
      relatedNodes?: Array<{ backendDOMNodeId?: number }>;
    };
  }>;
}

/**
 * `raw`'s relations, each target as the tree's id for it (`idOf` of its
 * backend node id) and kept only when `has` says the tree holds it. Author
 * order, duplicates kept, as Chromium sends them; `activedescendant` at most
 * one id. `undefined` when no key resolves.
 */
export function nativeAXRelations(
  raw: RawNativeAXRelationNode,
  idOf: (backendDOMNodeId: number) => string,
  has: (id: string) => boolean,
): NonNullable<A11yInfo["relations"]> | undefined {
  const relations: NonNullable<A11yInfo["relations"]> = {};
  for (const key of RELATION_KEYS) {
    const property = raw.properties?.find((p) => p.name === key);
    const ids: string[] = [];
    for (const related of property?.value?.relatedNodes ?? []) {
      if (typeof related.backendDOMNodeId !== "number") continue;
      const id = idOf(related.backendDOMNodeId);
      if (has(id)) ids.push(id);
    }
    if (key === "activedescendant") ids.length = Math.min(ids.length, 1);
    if (ids.length > 0) relations[key] = ids;
  }
  return Object.keys(relations).length > 0 ? relations : undefined;
}

/**
 * The raw ids (`nodeId`) of the nodes that are a source or a target of a
 * relation that resolves to an exposed node of `rawNodes`: a `generic` among
 * them is kept rather than folded away, as the DOM producer keeps one.
 */
export function nativeAXRelatedIds<
  T extends RawNativeAXRelationNode & { nodeId: string },
>(rawNodes: readonly T[]): Set<string> {
  const related = new Set<string>();
  let byBackend: Map<number, T> | undefined;
  for (const raw of rawNodes) {
    if (raw.ignored) continue;
    for (const property of raw.properties ?? []) {
      if (!(RELATION_KEYS as readonly string[]).includes(property.name)) {
        continue;
      }
      for (const target of property.value?.relatedNodes ?? []) {
        if (typeof target.backendDOMNodeId !== "number") continue;
        byBackend ??= new Map(
          rawNodes.flatMap((n) =>
            !n.ignored && typeof n.backendDOMNodeId === "number"
              ? [[n.backendDOMNodeId, n] as const]
              : [],
          ),
        );
        const node = byBackend.get(target.backendDOMNodeId);
        if (!node) continue;
        related.add(raw.nodeId);
        related.add(node.nodeId);
      }
    }
  }
  return related;
}
