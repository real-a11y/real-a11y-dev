/**
 * The two ends of `keyPageRows` in `native-key-page-rows.ts`: numbering each session's
 * documents over CDP, and writing the numbers of the documents matched to a
 * frame onto the rows. The matching between them stays in `keyPageRows`.
 */

import { splitNativeNodeId, nativeFrameSuffix } from "@real-a11y-dev/core";

import { nativeIdForBackendNode } from "./native-ax-enrichment.js";
import type { EnrichedNativeNode } from "./native-core-types.js";
import { backendNodeIdFrom } from "./native-dispatch-support.js";
import type { NumberedDocument, ReadSession } from "./native-read-shapes.js";
import {
  cdpFrameDocuments,
  cdpPageKeys,
  type CdpDomNode,
} from "./page-keys.js";

/** Every document each session's `DOM.getDocument` root holds, numbered, in
 *  the order `cdpFrameDocuments` gives them. */
export function numberDocuments(
  roots: readonly (CdpDomNode | undefined)[],
  sessions: readonly ReadSession[],
): NumberedDocument[] {
  // Parents first, as `cdpFrameDocuments` gives them: a frame's document is
  // matched by its mark only once the document around it is.
  const documents: NumberedDocument[] = [];
  roots.forEach((root, session) => {
    if (!root) return;
    const { suffix, ownerId } = sessions[session]!;
    const byNode = new Map<CdpDomNode, NumberedDocument>();
    for (const found of cdpFrameDocuments(root)) {
      const { document, ownerBackendNodeId } = found;
      const numbered = cdpPageKeys(document);
      if (!numbered) continue;
      const around = found.within ? byNode.get(found.within) : undefined;
      const key =
        ownerBackendNodeId !== undefined
          ? around?.keys.get(ownerBackendNodeId)
          : undefined;
      const entry: NumberedDocument = {
        session,
        ...numbered,
        url: document.documentURL ?? "",
        ownerId:
          ownerBackendNodeId !== undefined
            ? `${nativeIdForBackendNode(ownerBackendNodeId)}${suffix}`
            : ownerId,
        ...(around && key !== undefined
          ? { within: { document: around, key } }
          : {}),
        framed: ownerBackendNodeId !== undefined,
        ...(around ? { inside: around } : {}),
      };
      byNode.set(document, entry);
      documents.push(entry);
    }
  });
  return documents;
}

/** Write each matched document's element numbers onto the rows, and mark the
 *  `html-iframe` row of each with the frame it shows. */
export function applyPageKeys(
  frameOf: ReadonlyMap<NumberedDocument, number>,
  sessions: readonly ReadSession[],
  nodes: readonly EnrichedNativeNode[],
): void {
  // By session, each numbered element's number and frame. Backend ids are
  // unique across every document a session's renderer holds.
  const numbered = sessions.map(
    () => new Map<number, { key: number; frameId: number }>(),
  );
  for (const [document, frameId] of frameOf) {
    for (const [backendNodeId, key] of document.keys) {
      numbered[document.session]!.set(backendNodeId, { key, frameId });
    }
  }
  const sessionOf = new Map(sessions.map((s, index) => [s.suffix, index]));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    const { localId, frame } = splitNativeNodeId(node.id);
    const backendNodeId = backendNodeIdFrom(localId);
    const session = sessionOf.get(nativeFrameSuffix(frame));
    if (backendNodeId === null || session === undefined) continue;
    const at = numbered[session]!.get(backendNodeId);
    if (!at) continue;
    node.pageKey = at.key;
    if (at.frameId !== 0) node.pageFrame = at.frameId;
  }
  for (const [document, frameId] of frameOf) {
    const owner =
      document.ownerId !== undefined ? byId.get(document.ownerId) : undefined;
    if (owner) owner.embedsPageFrame = frameId;
  }
}
