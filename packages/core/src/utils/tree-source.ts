import type { TreeProducerKind, TreeSource } from "../types.js";

/**
 * The provenance stamp on an `ExtractionResult`, for either producer:
 * which one built the tree, the Chromium milestone a native tree was read
 * from, whether it was built in strict mode, which document a native
 * tree was read from, and the selector a native tree was scoped to. One
 * builder, so the two producers stamp alike, and a key never appears holding
 * `undefined`.
 */
export function treeSource(
  producer: TreeProducerKind,
  {
    chrome,
    redactInput,
    document,
    root,
  }: {
    chrome?: string;
    redactInput?: boolean;
    document?: string;
    root?: string;
  } = {},
): TreeSource {
  return {
    producer,
    ...(chrome ? { chrome } : {}),
    ...(redactInput ? { redactInput: true } : {}),
    ...(document ? { document } : {}),
    ...(root ? { root } : {}),
  };
}
