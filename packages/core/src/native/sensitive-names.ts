/**
 * The names a producer's sensitive fields withhold (ADR-0001): every name and
 * description that would carry a sensitive field's value, or the choice made
 * in its popup. One entry point for the extension's native tree; the browser
 * package's `prepareRawNodes` applies the same two passes.
 *
 * Pure. No DOM, no transport.
 *
 * @internal
 */

import { REDACTED_VALUE } from "../extraction/sensitivity.js";

import { hasAXText, nativeAXProperty } from "./ax-node.js";
import { NATIVE_AX_NAME_SOURCE_ROLES } from "./ax-vocabulary.js";
import type { LabelsOf } from "./labels.js";
import {
  sensitiveChoiceItems,
  sensitivePopupRoots,
} from "./sensitive-popup.js";
import {
  givesValueAway,
  indexNativeAX,
  isWithin,
  valueRegions,
  withholdRegionNames,
  type FieldStandIn,
  type NativeAXIndex,
  type RawAXNameNode,
  type ValueRegions,
} from "./value-regions.js";

/**
 * What a transport's walk of the document knows that Chromium's tree doesn't
 * say: each form control's `<label>`s (`domLabels`), where a relation
 * Chromium dropped leads from a sensitive field, and which elements mark
 * themselves chosen (`domChoiceReads`).
 *
 * @internal
 */
export interface DomReads {
  labelsOf?: LabelsOf;
  choiceTargets?: ReadonlySet<number>;
  /** What the DOM marks chosen where the tree doesn't (`domChoiceReads`). */
  chosen?: ReadonlySet<number>;
  /**
   * What sits at or under a choice item a sensitive field names by itself,
   * by the markup (`domChoiceReads`'s `items`).
   */
  choiceItems?: ReadonlySet<number>;
}

/**
 * The {@link ValueRegions} of the choice made in sensitive fields' popups
 * (`sensitivePopupRoots`), for names only. A reference counts as reading the
 * choice as it does for a field, but for one: a node inside a popup, not the
 * popup itself, NAMED from its own descendants, as an option labelled by its
 * own span is, reads its own text, not which option is chosen. Its name
 * stays. Any other reference still counts, even to one option, or from the
 * popup to a caption inside it: the page may point it at the chosen one, or
 * show the choice there (a date grid captioned with the chosen month). So
 * does every description: one only the chosen option carries (a hidden
 * "selected" span inside it) would say which it is, and dropped from every
 * option alike, a description says nothing.
 *
 * @internal
 */
export function popupChoiceRegions<T extends RawAXNameNode>(
  index: NativeAXIndex<T>,
  fieldIds: readonly string[],
  dom: DomReads = {},
): ValueRegions {
  const roots = sensitivePopupRoots(
    index,
    fieldIds,
    dom.choiceTargets,
    dom.chosen,
  );
  const regions = valueRegions(index, roots, [], dom.labelsOf);
  // A part of `raw` in its own popup that holds no popup of its own: neither
  // another popup, nor in one, nor around one, whose choice it would read.
  const ownPart = (target: T, raw: RawAXNameNode, own: string): boolean =>
    isWithin(index.byId, target.nodeId, raw.nodeId) &&
    regions.rootOf(target) === own &&
    !roots.has(target.nodeId) &&
    !regions.containing.has(target.nodeId);
  return {
    ...regions,
    references: (raw, property) => {
      // Checked first: most nodes reference nothing, and need no climb.
      if (
        property !== "labelledby" ||
        nativeAXProperty(raw, property) === undefined
      ) {
        return regions.references(raw, property);
      }
      const own = regions.rootOf(raw);
      if (own === null || own === raw.nodeId) {
        return regions.references(raw, property);
      }
      const relatedNodes = (
        nativeAXProperty(raw, property)?.relatedNodes ?? []
      ).filter((related) => {
        const id = related.backendDOMNodeId;
        const target =
          typeof id === "number" ? index.byBackendId.get(id) : undefined;
        return target === undefined || !ownPart(target, raw, own);
      });
      if (relatedNodes.length === 0) return false;
      return regions.references(
        {
          ...raw,
          properties: [
            { name: property, value: { type: "idrefList", relatedNodes } },
          ],
        },
        property,
      );
    },
  };
}

/**
 * Every name and description that would say which choice a sensitive field's
 * popup holds, withheld ({@link popupChoiceRegions}); and every description
 * inside such a popup dropped, whatever it is built from (`aria-describedby`,
 * `aria-description`, `title`). One only the chosen option carries would say
 * which it is; dropped from every node alike, a description says nothing.
 *
 * @internal
 */
export function withholdPopupChoiceNames<T extends RawAXNameNode>(
  rawNodes: T[],
  index: NativeAXIndex<T>,
  fieldIds: readonly string[],
  dom: DomReads = {},
): T[] {
  const regions = popupChoiceRegions(index, fieldIds, dom);
  const named =
    regions.roots.size === 0
      ? rawNodes
      : withholdRegionNames(rawNodes, regions).map((raw) => {
          if (!raw.description || !regions.inside(raw)) return raw;
          const { description: _dropped, ...rest } = raw;
          return rest as T;
        });
  const items = sensitiveChoiceItems(index, fieldIds, dom.choiceItems);
  return items.size === 0 ? named : withholdItemReads(named, index, items);
}

/**
 * Every name and description read by reference from a node at or under one
 * of `items`, choice items a sensitive field reaches by itself
 * (`sensitiveChoiceItems`, by backend id), withheld as
 * {@link withholdRegionNames} withholds them: a name reads `[redacted]` (a
 * text run's goes empty), a description is dropped. The items' own names
 * stay, as in the DOM producer, and so does a name a node reads from a part
 * of itself (an option labelled by its own span); a node inside an item
 * reading a part beside it does not.
 */
function withholdItemReads<T extends RawAXNameNode>(
  rawNodes: T[],
  index: NativeAXIndex<T>,
  items: ReadonlySet<number>,
): T[] {
  // Only a reader inside an item labelled by a part of itself (an option by
  // its own span) reads its own text: not one around the item (a group
  // labelled by the option it holds). A target Chromium left out counts
  // against it.
  const reads = (raw: T, property: "labelledby" | "describedby"): boolean =>
    (nativeAXProperty(raw, property)?.relatedNodes ?? []).some((related) => {
      const id = related.backendDOMNodeId;
      if (typeof id !== "number" || !items.has(id)) return false;
      const target = index.byBackendId.get(id);
      return !(
        property === "labelledby" &&
        typeof raw.backendDOMNodeId === "number" &&
        items.has(raw.backendDOMNodeId) &&
        target !== undefined &&
        isWithin(index.byId, target.nodeId, raw.nodeId)
      );
    });
  return rawNodes.map((raw) => {
    let out = raw;
    if (hasAXText(String(raw.name?.value ?? "")) && reads(raw, "labelledby")) {
      const textRun = NATIVE_AX_NAME_SOURCE_ROLES.has(raw.role?.value ?? "");
      out = { ...out, name: { value: textRun ? "" : REDACTED_VALUE } };
    }
    if (raw.description?.value && reads(raw, "describedby")) {
      const { description: _dropped, ...rest } = out;
      out = rest as T;
    }
    return out;
  });
}

/**
 * {@link withholdRegionNames} for a producer's sensitive fields: `fieldIds` are
 * the raw ids of the fields it classified as sensitive (or could not
 * classify). Only a field that {@link givesValueAway} withholds names around
 * it; then the choice made in such a field's popup does
 * ({@link withholdPopupChoiceNames}), in a pass of its own. `standIns` stand in for
 * such fields that have no node of their own in the tree (`fieldStandIns`),
 * and already give their value away. `dom` is what the transport's walk of
 * the document adds ({@link DomReads}).
 *
 * @internal
 */
export function withholdSensitiveFieldNames<T extends RawAXNameNode>(
  rawNodes: T[],
  fieldIds: readonly string[],
  standIns: readonly FieldStandIn[] = [],
  dom: DomReads = {},
): T[] {
  const index = indexNativeAX(rawNodes);
  const roots = new Set<string>();
  for (const id of fieldIds) {
    const field = index.byId.get(id);
    if (field && givesValueAway(field, index.byId)) roots.add(id);
  }
  for (const { nodeIds } of standIns) {
    for (const id of nodeIds) if (index.byId.has(id)) roots.add(id);
  }
  const named = withholdRegionNames(
    rawNodes,
    valueRegions(index, roots, standIns, dom.labelsOf),
  );
  return withholdPopupChoiceNames(named, index, fieldIds, dom);
}
