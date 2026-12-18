// Deterministic text serialization of the Semantic Navigator tree.
export {
  serializeTree,
  serializeOutline,
  serializeTabSequence,
  numberTabStops,
  serializeTreeDiff,
} from "./serialize.js";
// The timeline view's lines, from core's recorder's events (ADR-0002).
// Internal: `testing`'s `recordTimeline` writes its snapshot with it.
export { serializeTimeline } from "./timeline.js";
// Those lines read back into the parts a view styles and the marks it shows,
// so every view of them (the extension's TIMELINE view, the Storybook
// addon's Semantic Timeline panel) reads a line one way. Internal.
export {
  readTimelineLine,
  timelineParts,
  TIMELINE_MARKS,
} from "./timeline-parts.js";
export type {
  TimelineMark,
  TimelineParts,
  TimelineReading,
} from "./timeline-parts.js";
// `redact` applied to one string as the serializers apply it to a name.
// Internal: the CLI's `timeline stop --format json` redacts its events with
// it, so they match the lines.
export { redactString } from "./serialize.js";
export type {
  SerializeInput,
  SerializeOptions,
  TreeDiffSerializeOptions,
} from "./serialize.js";

export { extract } from "./extract.js";
// A snapshot's `Excluded:` header, for a reader of its text that wants the
// view alone (testing's contract matcher). Internal.
export { splitExcluded } from "./excluded-header.js";

// The `{…}` states block's grammar, shared with every reader of serialized
// lines (testing's contract parser, the snapshot diff, the parity harness) so
// they agree with the writer on one definition. Internal: not re-exported by
// any published package.
export {
  leadingStatesBlock,
  splitStatesBlock,
  statesTokens,
  tokenProducers,
  unprintableToken,
} from "./states-block.js";
export type { KeyProducers, SplitStatesBlock } from "./states-block.js";

// Typographic normalization for accessible-name COMPARISON — folds smart
// quotes / dashes / NBSP so an authored name matches a rendered one. Exported
// because `@real-a11y-dev/testing`'s name matchers consume it; the serialized
// output itself is never folded.
export { foldTypography } from "./normalize.js";

// Re-export the core types serialization consumers commonly need.
export type {
  SemanticNode,
  ExtractionResult,
  TreeViewMode,
  OutlineEntry,
  TreeDiff,
  NodeChange,
} from "@real-a11y-dev/core";
