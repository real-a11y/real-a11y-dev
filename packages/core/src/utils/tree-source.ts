import type { TreeProducerKind, TreeSource } from "../types.js";

/**
 * The provenance stamp on an `ExtractionResult`, for either producer:
 * which one built the tree, the Chromium milestone a native tree was read
 * from, whether it was built in strict mode, and which document a native
 * tree was read from. One builder, so the two
 * producers stamp alike, and a key never appears holding `undefined`.
 */
export function treeSource(
  producer: TreeProducerKind,
  {
    chrome,
    redactInput,
    document,
  }: { chrome?: string; redactInput?: boolean; document?: string } = {},
): TreeSource {
  return {
    producer,
    ...(chrome ? { chrome } : {}),
    ...(redactInput ? { redactInput: true } : {}),
    ...(document ? { document } : {}),
  };
}
