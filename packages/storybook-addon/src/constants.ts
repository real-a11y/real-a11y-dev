import type { SemanticNode, TreeViewMode } from "@real-a11y-dev/core";
import type { TimelineReading } from "@real-a11y-dev/serialize";

/** Unique addon id — used for the panel and the channel events. */
export const ADDON_ID = "real-a11y/semantic-navigator";
export const PANEL_ID = `${ADDON_ID}/panel`;
/** The Semantic Timeline panel: what a story's play function did, and what you did, in order. */
export const TIMELINE_PANEL_ID = `${ADDON_ID}/timeline-panel`;
/**
 * The story parameter the panel reads: `markChanges: false` turns its change
 * marks off.
 */
export const PARAM_KEY = "realA11y";

/** Channel events exchanged between the preview iframe and the manager UI. */
export const EVENTS = {
  /** Preview → manager: structured extraction result (on every DOM change while the panel is open). */
  TREE_UPDATED: `${ADDON_ID}/tree-updated`,
  /** Preview → manager: preview iframe (re)booted — re-send REQUEST_TREE if the panel is still open. */
  PREVIEW_READY: `${ADDON_ID}/preview-ready`,
  /** Preview → manager: what the user did on the story (`"act"` for a press or a key, `"click"`, or `"type"` for typing in a field), while the panel is open — so the panel can tell the updates they caused. */
  USER_INPUT: `${ADDON_ID}/user-input`,
  /** Manager → preview: start observing, in the mode it carries, and send the current tree (panel shown). A no-op while already observing in that mode. */
  REQUEST_TREE: `${ADDON_ID}/request-tree`,
  /** Manager → preview: tear down the observer — panel unmounted / hidden. */
  STOP_TREE: `${ADDON_ID}/stop-tree`,
  /** Manager → preview: request a fresh extraction with a new view mode. */
  SET_MODE: `${ADDON_ID}/set-mode`,
  /** Manager → preview: highlight a DOM element by node id. */
  HIGHLIGHT_NODE: `${ADDON_ID}/highlight-node`,
  /** Manager → preview: clear the highlight overlay. */
  CLEAR_HIGHLIGHT: `${ADDON_ID}/clear-highlight`,
  /** Manager → preview: dispatch the primary action on a node. */
  ACTIVATE_NODE: `${ADDON_ID}/activate-node`,
  /** Preview → manager: the play function's timeline, as a run of it settles and when the play function ends, while the timeline panel is shown. */
  TIMELINE_UPDATED: `${ADDON_ID}/timeline-updated`,
  /** Preview → manager: what you do to the story by hand, recorded while the timeline panel is shown and no play function plays — only the lines since the last it sent (`LiveTimelinePayload`). */
  TIMELINE_LIVE_UPDATED: `${ADDON_ID}/timeline-live-updated`,
  /** Manager → preview: the timeline panel is shown — send both timelines, and each change to them, and record what you do to the story, until STOP_TIMELINE. */
  REQUEST_TIMELINE: `${ADDON_ID}/request-timeline`,
  /** Manager → preview: the timeline panel is hidden — stop sending, and stop recording what you do. A play function is still recorded. */
  STOP_TIMELINE: `${ADDON_ID}/stop-timeline`,
  /** Manager → preview: clear the lines recorded of what you did. The play function's are kept. */
  CLEAR_TIMELINE: `${ADDON_ID}/clear-timeline`,
} as const;

/**
 * Where a story's timeline is (`TimelinePayload.status`): `"idle"` before a
 * play function has run for the story — or when it has none — `"recording"`
 * while one runs, and how the last run ended: `"played"`, `"errored"` (it
 * threw: the lines run up to the error) or `"aborted"` (it was stopped).
 */
export type TimelineStatus =
  "idle" | "recording" | "played" | "errored" | "aborted";

/** Payload sent from preview → manager with the timeline of the story's play
 *  function. What you do to the story yourself comes separately, as a
 *  `LiveTimelinePayload`. */
export interface TimelinePayload {
  /** The story the timeline is of; null until the preview has rendered one. */
  storyId: string | null;
  status: TimelineStatus;
  /**
   * One line per event, in the order the page made them, in the format
   * `testing`'s `recordTimeline` snapshots: `focus     button "Save"`,
   * `announce  status "Saved"`, `click     button "Save"`, `type      textbox
   * "Name"`, `press     Tab`. No field's value, and no typed character in a
   * `press`, `click` or `type` line; a focused name built from typed text
   * prints as it is, as in `recordTimeline` (no strict mode). Empty while
   * nothing is recorded.
   */
  lines: string[];
  /**
   * Each line read back, for the panel to style its row: the line's parts
   * (kind, role, name or announced text, `{…}` tokens, `[hidden]`), each a
   * slice of the line, and what it marks (focus on nothing, a node assistive
   * tech can't reach, a region that arrived holding its text, an assertive
   * announcement). Nothing a line doesn't print. One per line, in order.
   * Absent from a preview older than the manager, whose rows then show each
   * line unstyled. Its shape is the panel's own and may change from one
   * release to the next: tooling that reads the timeline reads `lines`.
   */
  readings?: TimelineReading[];
}

/**
 * Payload sent from preview → manager with what you did to the story by hand:
 * the panel's second section, after the play function's run. Recorded only
 * while the timeline panel is shown and no play function plays, and kept
 * until the story changes, a play function runs, or the panel is cleared.
 * Each payload holds only the lines since the last one: the manager keeps
 * the first `start` lines it has and appends these.
 */
export interface LiveTimelinePayload {
  /** The story the lines are of; null until the preview has rendered one. */
  storyId: string | null;
  /** Whether it is recording now. */
  recording: boolean;
  /**
   * How many of the section's lines come before `lines`. 0 sends the whole
   * section: in answer to a request, and after the story changes, a play
   * function runs or the panel is cleared.
   */
  start: number;
  /** The lines, in `TimelinePayload.lines`'s format. */
  lines: string[];
  /** Each line read back, as `TimelinePayload.readings`. */
  readings?: TimelineReading[];
}

/**
 * A `SemanticNode` with `ui` state reset to defaults — safe to JSON-serialize
 * and send over the Storybook channel.
 *
 * `SemanticNode` itself contains no live DOM references (element refs live in
 * a separate WeakMap inside the extractor). The only transformation needed is
 * converting `Map<string, SemanticNode>` to an array, since Maps serialize
 * as `{}` in JSON.
 */
export type SerializableNode = SemanticNode;

/** Serializable form of ExtractionResult — safe to pass over the channel. */
export interface SerializableTree {
  /** The nodes as a JSON-safe `[id, node][]` array. */
  nodes: [string, SerializableNode][];
  rootId: string;
}

/** Payload sent from preview → manager on every DOM update. */
export interface TreeUpdatePayload {
  tree: SerializableTree;
  /** Which mode was used for this extraction. */
  mode: TreeViewMode;
  /** Timestamp (ms since epoch) of the extraction. */
  extractedAt: number;
  /**
   * Which rows are the story's, for the panel's change marks. `rootId` is the
   * story root's own row. `outside` lists the rows of the preview page around
   * the story, which an extraction widened to the whole page brings — for an
   * overlay the story mounts outside its root, such as a menu portaled to
   * `<body>` — and empty unless one did. Neither is ever marked new or gone.
   */
  storyRows?: { rootId: string; outside: string[] };
  /**
   * Whether the story had rendered when the tree was read: false for a tree
   * read on its way in, after the story changed and before it first rendered.
   * The panel's change marks compare nothing with such a tree, so the story's
   * first render isn't marked as a change.
   */
  storyRendered?: boolean;
}

/** The view mode the manager sends to the preview to request re-extraction. */
export type TreeMode = TreeViewMode;
