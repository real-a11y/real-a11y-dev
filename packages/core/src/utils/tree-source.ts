import type {
  ExcludedSelector,
  TreeProducerKind,
  TreeSource,
} from "../types.js";

/**
 * The provenance stamp on an `ExtractionResult`, for either producer:
 * which one built the tree, the Chromium milestone a native tree was read
 * from, whether it was built in strict mode, which document a native
 * tree was read from, the selector a native tree was scoped to, and what was
 * left out of it. One builder, so the two producers stamp alike, and a key
 * never appears holding `undefined`.
 */
export function treeSource(
  producer: TreeProducerKind,
  {
    chrome,
    redactInput,
    document,
    root,
    exclude,
    behindModal,
    focusLeftOut,
  }: {
    chrome?: string;
    redactInput?: boolean;
    document?: string;
    root?: string;
    exclude?: readonly ExcludedSelector[];
    behindModal?: boolean;
    focusLeftOut?: boolean;
  } = {},
): TreeSource {
  return {
    producer,
    ...(chrome ? { chrome } : {}),
    ...(redactInput ? { redactInput: true } : {}),
    ...(document ? { document } : {}),
    ...(root ? { root } : {}),
    ...(exclude?.length ? { exclude } : {}),
    ...(behindModal !== undefined ? { behindModal } : {}),
    ...(focusLeftOut ? { focusLeftOut: true } : {}),
  };
}
