/**
 * The field reads of one document, and the document read built on them:
 * Chromium's raw AX nodes for one frame session in, normalized and enriched
 * rows out. Moved out of `native-core.ts` unchanged; `readNativeTree` and
 * `readFrames` there call {@link readDocument} for the top frame and for
 * every frame they graft under it.
 */

import {
  fieldStandIns,
  indexNativeAX,
  normalizeNativeAX,
  withholdBrowserText,
  type FieldStandIn,
  type NativeAXIndex,
  type NativeAXNode,
} from "@real-a11y-dev/core";

import { fieldsWithin, type FieldInternals } from "./dom-fields.js";
import type { CdpTransport, EnrichedNativeNode } from "./native-core-types.js";
import {
  IN_PAGE_READ_VALUE_SOURCE,
  withheldFields,
  withholdAboveWithheld,
} from "./native-core.js";
import { backendNodeIdFrom } from "./native-dispatch-support.js";
import { enrichDocumentNodes } from "./native-document-enrich.js";
import {
  fieldFacets,
  fieldValueWithheld,
  RANGE_VALUE_ROLES,
  type PageFieldRead,
} from "./native-field-values.js";
import {
  announcedAXValue,
  hidesUnreadNode,
  nativeIdOf,
  referencedOutsideTree,
  STATE_ONLY_ROLES,
  VALUE_BEARING_ROLES,
  type RawAXNode,
} from "./native-withholding.js";

/** Numbers each tree read's remote-object group, so releasing one read's
 *  group never frees objects a concurrent read is still using. */
let fieldReadCount = 0;

/** What the field reads of one document share while they run. */
interface FieldReads {
  transport: CdpTransport;
  /** The group every remote object the reads resolve joins. */
  objectGroup: string;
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
async function readStandIn(
  reads: FieldReads,
  rawIndex: NativeAXIndex,
  standIn: FieldStandIn,
): Promise<void> {
  const { transport, objectGroup, withheldStandIns } = reads;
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
async function readCandidate(
  reads: FieldReads,
  node: NativeAXNode,
): Promise<void> {
  const { transport, objectGroup, firstRawById, verdicts } = reads;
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
async function readHiddenTarget(
  reads: FieldReads,
  index: NativeAXIndex,
  target: RawAXNode,
): Promise<void> {
  const { transport, objectGroup, read, withheld } = reads;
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
function markHeldFields(reads: FieldReads, held: readonly string[]): void {
  for (const id of held) {
    const placeholder = reads.verdicts.get(id)?.placeholder;
    reads.facetsById.set(id, {
      ...(placeholder ? { placeholder } : {}),
      valueWithheld: true,
    });
  }
}

/**
 * Normalize and enrich one document's raw AX nodes, read over `transport` —
 * the session that document lives in, which is the one its field values
 * are read through. Every frame gets the whole of it, so a card field in a
 * cross-origin payment frame is withheld exactly as one in the top frame.
 */
export async function readDocument(
  transport: CdpTransport,
  rawDocument: RawAXNode[],
  // The walk of `transport`'s documents: see `fieldInternals`.
  walk: Promise<FieldInternals | undefined>,
): Promise<EnrichedNativeNode[]> {
  // First of all, the text a form control draws inside itself, which the AX
  // tree can't tell from a `<div>` of the page's.
  const internals = await walk;
  const hostOf = internals?.hostOf;
  // What stands in for a field the tree has no node of its own for, found
  // before its text is blanked: it counts by what it holds.
  const rawIndex = indexNativeAX(rawDocument);
  const standIns = fieldStandIns(rawIndex, hostOf);
  const full = { nodes: withholdBrowserText(rawDocument, hostOf) };
  // Which fields are sensitive is known only after reading them in the page,
  // and the reads are chosen from the normalized tree. So: normalize once to
  // pick and classify the fields, keep their values out of every OTHER
  // node's name on the raw nodes (core's `withholdSensitiveFieldNames` —
  // Chromium names a cell or a `<label>`-wrapped checkbox after an embedded
  // card field's value), then normalize what is left. Names have to be
  // withheld before normalizing, while each still says which node it came
  // from; a text run blanked there is never promoted into anything.
  // The walk also says each `<input>`'s type, for a `DateTime`'s role.
  const firstPass = normalizeNativeAX(full.nodes, internals);
  const firstRawById = new Map(full.nodes.map((raw) => [nativeIdOf(raw), raw]));

  // Field values (see `fieldFacets`) — each candidate classified in-page by
  // `pageReadValue` before any value is used, concurrently, so a form-heavy
  // page costs one round of parallel CDP calls rather than N sequential ones
  // stacked onto the tree read. A range role is a candidate even with no AX
  // value: its `aria-valuetext`, which CDP never carries, may be all it has.
  // Every remote object the pass resolves joins one group, released after it
  // — otherwise each read would pin its elements for the life of the session.
  await transport.send("DOM.enable");
  const objectGroup = `sn-field-values-${++fieldReadCount}`;
  const sensitiveIds: string[] = [];
  const facetsById = new Map<string, Partial<EnrichedNativeNode>>();
  // Every node the page was asked about, and those outside the tree whose
  // value must stay out of names around them (see below).
  const read = new Set<string>();
  const withheld = new Set<string>();
  // What stands in for each field withheld, read in the same round.
  const withheldStandIns: FieldStandIn[] = [];
  // Each candidate's own in-page read, and the rows withheld for a field
  // they sit in besides.
  const verdicts = new Map<string, PageFieldRead>();
  let held: string[];
  const reads: FieldReads = {
    transport,
    objectGroup,
    firstRawById,
    verdicts,
    sensitiveIds,
    facetsById,
    withheldStandIns,
    read,
    withheld,
  };
  try {
    await Promise.all([
      // A field the tree has no node of its own for (core's `fieldStandIns`)
      // is read through what stands in for it: see {@link readStandIn}.
      ...standIns.map((standIn) => readStandIn(reads, rawIndex, standIn)),
      ...firstPass.map((node) => readCandidate(reads, node)),
    ]);
    // A row a withheld field sits in where its own read couldn't see it, in a
    // shadow root or a slot or moved in by `aria-owns`, is withheld too, and
    // shows nothing at all ({@link withholdAboveWithheld}).
    const index = indexNativeAX(full.nodes);
    held = withholdAboveWithheld(
      verdicts,
      firstRawById,
      index,
      withheldFields(
        verdicts,
        firstRawById,
        withheldStandIns,
        full.nodes,
        internals,
      ),
      internals,
    );
    markHeldFields(reads, held);
    // A node the tree drops is never a candidate above, but `aria-labelledby`
    // and `aria-describedby` still read it: an `aria-hidden` card input names
    // the region labelled by it after the card, and Chromium sends no value
    // for it to judge by. So the FIELDS at or inside such a target that the
    // pass above didn't read are read now, and those fields are what withhold
    // names, never the target: a `<label>` wrapping a password is what names
    // the password, and the label counted as sensitive would withhold the
    // password's own name. Only a target hiding an ignored node is looked
    // into ({@link hidesUnreadNode}), so a plain `<label>` costs nothing. A
    // hidden field withholds names unless it reads as not sensitive, empty or
    // not: the names come from the AX snapshot, the verdict from a read made
    // after it, and a card field the page cleared in between still has its
    // number in them. Chromium sends no value for an ignored field to judge
    // the snapshot by, so core's `givesValueAway` counts one as giving its
    // value away whatever it holds, as the CLI's native tree does. One the
    // DOM agent can't list, or that has no AX node to withhold by, leaves the
    // target withholding instead — failing closed.
    for (const id of facetsById.keys()) read.add(id);
    await Promise.all(
      referencedOutsideTree(full.nodes, index, firstPass, firstRawById)
        .filter((target) => hidesUnreadNode(target, index.byId, read))
        .map((target) => readHiddenTarget(reads, index, target)),
    );
  } finally {
    await transport
      .send("Runtime.releaseObjectGroup", { objectGroup })
      .catch(() => {});
  }

  return enrichDocumentNodes({
    rawDocument: full.nodes,
    firstPass,
    firstRawById,
    internals,
    facetsById,
    sensitiveIds,
    held,
    withheld,
    read,
    withheldStandIns,
  });
}

/**
 * Resolve one node's backing element and classify it in-page per
 * `pageReadValue`. Returns `{}` — unclassified, so no value is shown — for
 * anything that doesn't resolve: a failed resolve during a read-only
 * enrichment pass has nothing useful to do with a per-node failure, so it
 * degrades to "no value" rather than surfacing an error.
 */
async function readFieldValue(
  transport: CdpTransport,
  backendNodeId: number,
  objectGroup: string,
): Promise<PageFieldRead> {
  try {
    const resolved = await transport.send<{ object?: { objectId?: string } }>(
      "DOM.resolveNode",
      { backendNodeId, objectGroup },
    );
    const objectId = resolved.object?.objectId;
    if (!objectId) return {};
    const res = await transport.send<{
      result?: { value?: PageFieldRead };
    }>("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: IN_PAGE_READ_VALUE_SOURCE,
      returnByValue: true,
    });
    return res.result?.value ?? {};
  } catch {
    return {};
  }
}
