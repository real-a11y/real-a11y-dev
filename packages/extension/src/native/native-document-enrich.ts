/**
 * The last step of reading one document: with every field read and every
 * withholding decided, withhold the names around them, normalize what is
 * left, and fold each node's facets onto it. Pure over its input, so it takes
 * no transport; `readDocument` in native-core.ts does the reads.
 */

import {
  indexNativeAX,
  nativePageFacets,
  normalizeNativeAX,
  sensitiveChoiceRoots,
  withholdSensitiveFieldNames,
  type FieldStandIn,
  type NativeAXNode,
} from "@real-a11y-dev/core";

import type { FieldInternals } from "./dom-fields.js";
import {
  axFacets,
  controlledRegion,
  nativeRelations,
} from "./native-ax-enrichment.js";
import type { EnrichedNativeNode } from "./native-core-types.js";
import { withholdInsideSensitive } from "./native-field-values.js";
import {
  nameWithholdingRoots,
  nativeIdOf,
  type RawAXNode,
} from "./native-withholding.js";

/** What `readDocument` has settled by the time the reads are done. */
export interface DocumentReadOutcome {
  /** The document's raw nodes, text a form control draws already blanked. */
  rawDocument: RawAXNode[];
  /** The first normalization, which picked the fields to read. */
  firstPass: NativeAXNode[];
  firstRawById: Map<string, RawAXNode>;
  internals: FieldInternals | undefined;
  /** Facets read for each field, by node id. */
  facetsById: Map<string, Partial<EnrichedNativeNode>>;
  /** Fields whose own value is withheld. */
  sensitiveIds: string[];
  /** Rows withheld for a field they sit above. */
  held: string[];
  /** Rows outside the tree whose value must stay out of names around them. */
  withheld: Set<string>;
  /** Every node the page was asked about. */
  read: Set<string>;
  withheldStandIns: FieldStandIn[];
}

export function enrichDocumentNodes(
  input: DocumentReadOutcome,
): EnrichedNativeNode[] {
  const {
    firstPass,
    firstRawById,
    internals,
    facetsById,
    sensitiveIds,
    held,
    withheld,
    read,
    withheldStandIns,
  } = input;
  // Names are withheld by the reads' own verdicts. A row withheld above only
  // for a field it sits over has that field withholding the names around it
  // already; counted as a field itself, a name it takes by reference would
  // pass as a field's own label (core's `valueRegions`), with the field's
  // value in it.
  const rawNodes = withholdSensitiveFieldNames(
    input.rawDocument,
    nameWithholdingRoots(
      input.rawDocument,
      firstRawById,
      [...sensitiveIds, ...withheld],
      read,
    ),
    withheldStandIns,
    internals,
  );
  const nodes =
    rawNodes === input.rawDocument
      ? firstPass
      : normalizeNativeAX(rawNodes, internals);
  // The structural walk (which nodes survive, roles, names, tree shape) is
  // the genuinely shared part — `normalizeNativeAX` doesn't read `properties`
  // at all, so this enrichment pass is additive, not a duplicate of it. One
  // pass over the raw list, keyed by the same id `normalizeNativeAX` assigns,
  // rather than a per-node lookup.
  const rawById = new Map(rawNodes.map((raw) => [nativeIdOf(raw), raw]));
  const keptIds = new Set(nodes.map((n) => n.id));
  const enriched: EnrichedNativeNode[] = nodes.map((node) => {
    const raw = rawById.get(node.id);
    const { states, properties, description } = raw
      ? axFacets(raw)
      : { states: {}, properties: {}, description: "" };
    const relations = raw ? nativeRelations(raw, keptIds) : undefined;
    // What CDP never sends, from the DOM walk this read already made,
    // decoded against the role the tree prints. Before the withholding
    // below: `current` is a choice state.
    const read =
      raw && node.backendDOMNodeId !== null
        ? internals?.pageReadOf(node.backendDOMNodeId)
        : undefined;
    if (read) {
      const page = nativePageFacets(read.attributes, read.tag, node.role);
      Object.assign(states, page.states);
      Object.assign(properties, page.properties);
    }
    return {
      ...node,
      states,
      properties,
      description,
      ...(relations ? { relations } : {}),
      ...facetsById.get(node.id),
    };
  });
  const withheldIds = [...sensitiveIds, ...held];
  // Where each withheld field's choice is made: core's `sensitiveChoiceRoots`,
  // the browser package's rule, from every field withheld, a hidden one read
  // for a name among them, and the rows above one.
  const index = indexNativeAX(rawNodes);
  const roots = sensitiveChoiceRoots(
    index,
    [...withheldIds, ...withheld].flatMap((id) => {
      const raw = rawById.get(id);
      return raw ? [raw.nodeId] : [];
    }),
    internals?.choiceTargets,
  );
  withholdInsideSensitive(
    enriched,
    withheldIds,
    controlledRegion(roots, index, keptIds),
  );

  return enriched;
}
