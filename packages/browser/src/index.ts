/**
 * @real-a11y-dev/browser — drive a real browser for Real A11y.
 *
 * `BrowserSession` navigates a live Chromium with Playwright, injects the
 * pre-built page-bundle (which sets `window.__realA11y__`), and routes every
 * accessibility query through `page.evaluate()`. A real browser is required —
 * the extraction engine relies on `getComputedStyle`/layout to decide what is
 * exposed to assistive tech, which a server-side jsdom cannot reproduce.
 *
 * This is the single way the CLI and the MCP server drive a real browser.
 */

export * from "./browser.js";
export * from "./chrome.js";
export { browserLine } from "./browser-line.js";
export type { BrowserChoice, BrowserLineLabels } from "./browser-line.js";
export {
  isPlaywrightMissing,
  playwrightChromiumPath,
  playwrightVersion,
} from "./playwright-load.js";
export { nativeTree, buildNativeTree } from "./native-tree.js";
export { NativeExcludeError } from "./native-exclude.js";
export { NativeRootError } from "./native-root.js";
export { scopedTreeIsEmpty } from "./native-scope.js";
export type {
  NativeBuildOptions,
  NativeDomInfo,
  NativeExclude,
  NativeFramePayload,
  NativeReadOptions,
  NativeRoot,
  NativeTreeOptions,
} from "./native-tree.js";
export type { NativeRootRefusal } from "./native-root.js";
export { CdpActionBackend, backendNodeIdFrom } from "./cdp-action-backend.js";
export {
  captureNativeCheckpoint,
  diffNativeCheckpoint,
  documentWasReplaced,
} from "./native-checkpoint.js";
export type {
  NativeCheckpoint,
  NativeCheckpointDiff,
  NativeCheckpointDiffOptions,
} from "./native-checkpoint.js";
export { isLeftOut, resolveTarget } from "./resolve-target.js";
export type {
  ResolveTargetQuery,
  ResolveTargetResult,
  TargetCandidate,
} from "./resolve-target.js";
export {
  asTimelineEvent,
  startPageTimeline,
  timelineBundleSource,
} from "./timeline.js";
export type {
  PageTimeline,
  PageTimelineOptions,
  PageTimelineResult,
  TimelineEnd,
} from "./timeline.js";
