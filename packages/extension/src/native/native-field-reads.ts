/**
 * The in-page reads of one document's fields, and what each read leaves
 * behind: the field's verdict, its value facets, and the stand-ins and rows
 * withheld for it. `readDocument` in `native-core.ts` builds the shared
 * {@link FieldReads} and runs these concurrently.
 */

import {
  type FieldStandIn,
  type NativeAXIndex,
  type NativeAXNode,
} from "@real-a11y-dev/core";

import { fieldsWithin } from "./dom-fields.js";
import type { CdpTransport, EnrichedNativeNode } from "./native-core-types.js";
import { backendNodeIdFrom } from "./native-dispatch-support.js";
import {
  fieldFacets,
  fieldValueWithheld,
  RANGE_VALUE_ROLES,
  type PageFieldRead,
} from "./native-field-values.js";
import {
  announcedAXValue,
  nativeIdOf,
  STATE_ONLY_ROLES,
  VALUE_BEARING_ROLES,
  type RawAXNode,
} from "./native-withholding.js";

/** One element's in-page classification, as `readFieldValue` in
 *  `native-core.ts` makes it. */
export type ReadFieldValue = (
  transport: CdpTransport,
  backendNodeId: number,
  objectGroup: string,
) => Promise<PageFieldRead>;

/** What the field reads of one document share while they run. */
export interface FieldReads {
  transport: CdpTransport;
  /** The group every remote object the reads resolve joins. */
  objectGroup: string;
  /** Classify one element in-page; `native-core.ts` owns `pageReadValue`'s
   *  source, so it hands the read in rather than imported from there. */
  readFieldValue: ReadFieldValue;
  firstRawById: ReadonlyMap<string, RawAXNode>;
  /** Each candidate's own in-page read. */
  verdicts: Map<string, PageFieldRead>;
  /** Fields whose value is withheld. */
  sensitiveIds: string[];
  facetsById: Map<string, Partial<EnrichedNativeNode>>;
  /** What stands in for each field withheld. */
  withheldStandIns: FieldStandIn[];
  /** Every node the page was asked about. */
  read: Set<string>;
  /** Nodes outside the tree whose value must stay out of names around them. */
  withheld: Set<string>;
}

/**
 * Read one field the tree has no node of its own for through what stands in
 * for it: the in-page read climbs out of the field's internals and classifies
 * the field. One the walk can't name is withheld unread.
 */
export async function readStandIn(
  reads: FieldReads,
  rawIndex: NativeAXIndex,
  standIn: FieldStandIn,
): Promise<void> {
  const { transport, objectGroup, withheldStandIns, readFieldValue } = reads;
  const { host, nodeIds, masked } = standIn;
  const backendNodeId = rawIndex.byId.get(nodeIds[0]!)?.backendDOMNodeId;
  // Chromium's password mask makes it a password, whatever the read says.
  if (!masked && host !== undefined && typeof backendNodeId === "number") {
    const verdict = await readFieldValue(transport, backendNodeId, objectGroup);
    if (!fieldValueWithheld(verdict)) return;
  }
  withheldStandIns.push(standIn);
}

/** Classify one node of the first pass, if it can carry a value. */
export async function readCandidate(
  reads: FieldReads,
  node: NativeAXNode,
): Promise<void> {
  const { transport, objectGroup, firstRawById, verdicts, readFieldValue } =
    reads;
  if (STATE_ONLY_ROLES.has(node.role)) return;
  const axValue = announcedAXValue(firstRawById.get(node.id));
  if (
    axValue === undefined &&
    !VALUE_BEARING_ROLES.has(node.role) &&
    !RANGE_VALUE_ROLES.has(node.role)
  ) {
    return;
  }
  const backendNodeId = backendNodeIdFrom(node.id);
  if (backendNodeId === null) return;
  const verdict = await readFieldValue(transport, backendNodeId, objectGroup);
  verdicts.set(node.id, verdict);
  // A field whose value is withheld — sensitive, or one whose in-page
  // read failed, which may be — has nothing inside it say which of it
  // is chosen either.
  if (fieldValueWithheld(verdict)) reads.sensitiveIds.push(node.id);
  reads.facetsById.set(node.id, {
    ...fieldFacets(node.role, axValue, verdict),
    valueWithheld: fieldValueWithheld(verdict),
  });
}

/** Read the fields at or inside one node that names or describes by reference
 *  and that the tree drops, withholding names where one can't be cleared. */
export async function readHiddenTarget(
  reads: FieldReads,
  index: NativeAXIndex,
  target: RawAXNode,
): Promise<void> {
  const { transport, objectGroup, read, withheld, readFieldValue } = reads;
  const fields =
    typeof target.backendDOMNodeId === "number"
      ? await fieldsWithin(transport, target.backendDOMNodeId)
      : undefined;
  if (fields === undefined) {
    withheld.add(nativeIdOf(target));
    return;
  }
  await Promise.all(
    fields.map(async (backendNodeId) => {
      const raw = index.byBackendId.get(backendNodeId);
      const id = raw ? nativeIdOf(raw) : undefined;
      if (id !== undefined && read.has(id)) return;
      if (id !== undefined) read.add(id);
      const verdict = await readFieldValue(
        transport,
        backendNodeId,
        objectGroup,
      );
      if (!fieldValueWithheld(verdict)) return;
      withheld.add(id ?? nativeIdOf(target));
    }),
  );
}

/** Each row withheld for a field it sits above shows as a withheld field's own
 *  row: no value, its page-authored hint kept. */
export function markHeldFields(
  reads: FieldReads,
  held: readonly string[],
): void {
  for (const id of held) {
    const placeholder = reads.verdicts.get(id)?.placeholder;
    reads.facetsById.set(id, {
      ...(placeholder ? { placeholder } : {}),
      valueWithheld: true,
    });
  }
}
