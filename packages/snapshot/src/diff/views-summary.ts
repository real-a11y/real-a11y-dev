/**
 * Human structural summary — translate the raw added/removed view lines of a
 * page diff into plain-language change statements a non-expert reviewer can
 * act on ("Heading level changed: \"Setup\" h2 → h3"). Advisory by
 * construction: the exit gate never reads this data.
 *
 * A consumption pipeline over working multisets cloned from the ViewDiffs:
 * each stage parses, pairs, emits statements, and REMOVES the lines it
 * consumed — cross-view consumption (the tabs stage eats matching tree lines,
 * the outline stage eats tree heading lines) is what prevents one real-world
 * change from double-reporting. Everything left over lands in one `other`
 * rollup per page, so the summary is TOTAL: taxonomy gaps degrade to a count,
 * never to silence.
 *
 * Statements describe MULTISET DELTAS, not element identity — a deleted
 * "Setup" h2 can pair with an unrelated new "Setup" h3 elsewhere on the page;
 * the statement is still multiset-true. All rename pairings are strictly 1:1
 * and degrade to add/remove on any ambiguity: a confidently-wrong sentence in
 * a trusted bot comment costs more than two honest lines.
 *
 * Deterministic: no Date/Intl/locale — ordering is VIEW_CHANGE_ORDER rank,
 * then codepoint compare of `message` (localeCompare's ICU tables differ
 * across Node builds; page content is arbitrary Unicode).
 */

import { INTERACTIVE_ROLES } from "@real-a11y-dev/audit";
import { ROLE_FILTER_GROUPS } from "@real-a11y-dev/core";

import type { ViewDiff } from "./views-diff.js";
import {
  controlDesc,
  countInTree,
  findStop,
  focusChange,
  groupByRoleName,
  landmarkDesc,
  liveRegionText,
  liveTextDesc,
  type Multiset,
  nameDesc,
  NO_HEADINGS,
  NOTHING_FOCUSABLE,
  outlineHeadings,
  parseRoleLine,
  plural,
  tabStops,
  take,
  takeByRoleName,
  takeGroup,
  toMultiset,
  withCount,
} from "./views-summary-lines.js";
import {
  outlineLeftovers,
  outlineLevelChanges,
  outlineRenames,
  reorderChanges,
  rollupChange,
  type StageMultisets,
  stateChanges,
  swappedStates,
  tallyBlockChange,
  flushStateTally,
  type StateTally,
} from "./views-summary-stages.js";

export type ViewChangeKind =
  | "tabs-emptied"
  | "headings-emptied"
  | "landmark-added"
  | "landmark-removed"
  | "landmark-renamed"
  | "heading-level-changed"
  | "heading-added"
  | "heading-removed"
  | "heading-renamed"
  | "heading-order-changed"
  | "focus-stop-added"
  | "focus-stop-removed"
  | "focus-stop-renamed"
  | "focus-changed"
  | "tab-order-reordered"
  | "interactive-added"
  | "interactive-removed"
  | "live-region-removed"
  | "live-region-added"
  | "live-region-changed"
  | "state-changed"
  | "other";

export interface ViewChange {
  kind: ViewChangeKind;
  /** Provenance — the view whose lines produced this statement. */
  view: "tree" | "outline" | "tabs";
  /** Pre-rendered plain-text sentence, single line. Wording may be refined in
   * patch releases — consumers key on `kind` + the structured fields. */
  message: string;
  role?: string;
  /** Raw accessible name, unescaped (page content — escape before markdown). */
  name?: string;
  /** Live-region statements: the quoted string on the region's own line,
   * unescaped. Absent when the line carries none. Not necessarily an
   * accessible name: the live roles are named by their author only, and a
   * tree line shows the text beneath an unnamed region in its place. */
  text?: string;
  /** Level ("h2"), old name, a live region's old text, or the old `{…}`
   * states block's contents
   * (`""` for none), depending on kind. A `state-changed` statement leaves
   * both `from` and `to` out when several same-name lines changed together:
   * its `message` lists each side's blocks then. */
  from?: string;
  /** Level ("h3"), new name, a live region's new text, or the new states
   * block's contents, depending on kind; see `from`. */
  to?: string;
  /** Tab stops: 1-based position, only when unambiguous. */
  position?: number;
  /** Tab stops: total stops on the relevant side. */
  of?: number;
  /** ×N coalescing of identical statements; emptied-view old counts;
   * displaced stops for reorders. */
  count?: number;
  /** `other` rollup only: leftover line counts. */
  added?: number;
  removed?: number;
}

export interface RawViews {
  tree: string;
  outline: string;
  tabs: string;
}

export interface SummarizeViewsInput {
  views: { tree: ViewDiff; outline: ViewDiff; tabs: ViewDiff };
  /** Raw serialized views — removed-stop positions, "was N stops", the
   * still-on-page check, and the reorder passes need the full texts. */
  base: RawViews;
  pr: RawViews;
  /** The same predicate given to diffViews — every raw-text scan here must
   * skip the same lines, or ignored (volatile) lines resurface as phantom
   * reorders and wrong stop counts. */
  ignore?: (trimmedLine: string) => boolean;
}

/** Importance order — most alarming first; removals before additions
 * (removals are the higher review signal); the rollup always last. */
export const VIEW_CHANGE_ORDER: readonly ViewChangeKind[] = [
  "tabs-emptied",
  "headings-emptied",
  "landmark-removed",
  "focus-stop-removed",
  "heading-level-changed",
  "focus-changed",
  "tab-order-reordered",
  "heading-order-changed",
  "landmark-added",
  "focus-stop-added",
  "live-region-removed",
  "live-region-added",
  "live-region-changed",
  "heading-removed",
  "heading-added",
  "heading-renamed",
  "landmark-renamed",
  "focus-stop-renamed",
  "interactive-removed",
  "interactive-added",
  "state-changed",
  "other",
];

const RANK = new Map(VIEW_CHANGE_ORDER.map((k, i) => [k, i]));

const LANDMARK_ROLES: ReadonlySet<string> = new Set(
  ROLE_FILTER_GROUPS["landmark"] ?? [],
);

/** The roles that are live regions by default (WAI-ARIA 1.2 §live regions),
 * with the words a statement uses for each. `<output>` maps to `status`
 * (HTML-AAM). An `aria-live` region of another role isn't here: a tree line
 * carries no live property to know it by. */
const LIVE_REGION_LABELS: ReadonlyMap<string, string> = new Map([
  ["alert", "Alert"],
  ["log", "Log"],
  ["marquee", "Marquee"],
  ["status", "Status message"],
  ["timer", "Timer"],
]);

const LIVE_REGION_ROLES: ReadonlySet<string> = new Set(
  LIVE_REGION_LABELS.keys(),
);

/**
 * The 1:1 rename candidates between two multisets: one pair per role that has
 * exactly one distinct added line and one distinct removed line, each present
 * once. Roles outside `roles` (when given) are skipped. Any ambiguity yields no
 * pair, so those lines fall through to add/remove. Reads only; the caller
 * consumes whichever pairs it accepts.
 */
function soleRolePairs(
  added: Multiset,
  removed: Multiset,
  roles?: ReadonlySet<string>,
): { role: string; before: string; after: string }[] {
  const byRole = new Map<string, { added: string[]; removed: string[] }>();
  const bucket = (role: string) => {
    let b = byRole.get(role);
    if (!b) byRole.set(role, (b = { added: [], removed: [] }));
    return b;
  };
  for (const key of added.keys()) {
    const { role } = parseRoleLine(key);
    if (!roles || roles.has(role)) bucket(role).added.push(key);
  }
  for (const key of removed.keys()) {
    const { role } = parseRoleLine(key);
    if (!roles || roles.has(role)) bucket(role).removed.push(key);
  }
  const pairs: { role: string; before: string; after: string }[] = [];
  for (const [role, b] of byRole) {
    if (b.added.length !== 1 || b.removed.length !== 1) continue;
    const [after] = b.added;
    const [before] = b.removed;
    if (added.get(after) !== 1 || removed.get(before) !== 1) continue;
    pairs.push({ role, before, after });
  }
  return pairs;
}

// ── the pipeline ─────────────────────────────────────────────────────────────

/** What every stage reads and the changes it appends to. */
interface PipelineCtx {
  m: StageMultisets;
  base: RawViews;
  pr: RawViews;
  ignore: SummarizeViewsInput["ignore"];
  baseStops: ReturnType<typeof tabStops>;
  prStops: ReturnType<typeof tabStops>;
  changes: ViewChange[];
  /** A stop or landmark renamed whose block changed too reports a state
   * change as well; tallied here, pushed once the stages that rename are
   * done. */
  renameStates: StateTally;
}

/** 0 — sentinels. An added sentinel is a headline; a removed sentinel (the
 * page gained its first heading/stop) is dropped silently — the individual
 * added statements tell that story. */
function sentinelStage(ctx: PipelineCtx): void {
  const { m, base, ignore, baseStops, changes } = ctx;
  if (take(m.tabsAdded, NOTHING_FOCUSABLE)) {
    const was = baseStops.length;
    changes.push({
      kind: "tabs-emptied",
      view: "tabs",
      message: `Nothing on this page is keyboard-focusable any more (was ${plural(was, "tab stop")})`,
      count: was,
    });
  }
  take(m.tabsRemoved, NOTHING_FOCUSABLE);
  if (take(m.outlineAdded, NO_HEADINGS)) {
    const was = outlineHeadings(base.outline, ignore).length;
    changes.push({
      kind: "headings-emptied",
      view: "outline",
      message: `This page no longer has any headings (was ${was})`,
      count: was,
    });
  }
  take(m.outlineRemoved, NO_HEADINGS);
}

/** 1a: renames — same role, exactly one removed + one added, both named. */
function tabRenameStage(ctx: PipelineCtx): void {
  const { m, changes, renameStates } = ctx;
  for (const { role, before, after } of soleRolePairs(
    m.tabsAdded,
    m.tabsRemoved,
  )) {
    const oldName = parseRoleLine(before).name ?? "";
    const newName = parseRoleLine(after).name ?? "";
    if (oldName === "" || newName === "") continue; // bare lines are indistinguishable
    take(m.tabsRemoved, before);
    take(m.tabsAdded, after);
    tallyBlockChange(renameStates, { view: "tabs", before, after });
    takeByRoleName(m.treeRemoved, role, oldName);
    takeByRoleName(m.treeAdded, role, newName);
    changes.push({
      kind: "focus-stop-renamed",
      view: "tabs",
      message: `Tab stop renamed: ${role} "${oldName}" → "${newName}"`,
      role,
      from: oldName,
      to: newName,
    });
  }
}

/** 1b: removed stops — position from the BASE side; the still-on-page
 * cross-check against the PR tree picks the variant (an element that stays
 * visible but leaves the tab order is the most dangerous structural change).
 * Grouped by role and name, so stops that differ only in their block make
 * one statement. */
function tabRemovedStage(ctx: PipelineCtx): void {
  const { m, pr, ignore, baseStops, changes } = ctx;
  for (const group of groupByRoleName(m.tabsRemoved)) {
    const { role, name, keys, n } = group;
    takeGroup(m.tabsRemoved, group);
    takeByRoleName(m.treeRemoved, role, name, n);
    const { position, of } =
      keys.length === 1
        ? findStop(baseStops, keys[0])
        : { of: baseStops.length };
    const still = countInTree(pr.tree, ignore, role, name);
    const variant =
      still === 0
        ? " (element removed from the page)"
        : still === 1
          ? " — still on the page but no longer keyboard-focusable (check this is intentional)"
          : " — may still be on the page but no longer keyboard-focusable";
    const pos =
      n === 1 && position !== undefined
        ? ` (was stop ${position} of ${of})`
        : "";
    changes.push({
      kind: "focus-stop-removed",
      view: "tabs",
      message: withCount(
        `Keyboard tab stop removed: ${controlDesc(role, name)}${pos}${variant}`,
        n,
      ),
      role,
      ...(name !== "" ? { name } : {}),
      ...(pos !== "" ? { position, of } : {}),
      ...(n > 1 ? { count: n } : {}),
    });
  }
}

/** 1c: added stops — position from the PR side. */
function tabAddedStage(ctx: PipelineCtx): void {
  const { m, prStops, changes } = ctx;
  for (const group of groupByRoleName(m.tabsAdded)) {
    const { role, name, keys, n } = group;
    takeGroup(m.tabsAdded, group);
    takeByRoleName(m.treeAdded, role, name, n);
    const { position, of } =
      keys.length === 1 ? findStop(prStops, keys[0]) : { of: prStops.length };
    const pos =
      n === 1 && position !== undefined
        ? ` (now stop ${position} of ${of})`
        : "";
    changes.push({
      kind: "focus-stop-added",
      view: "tabs",
      message: withCount(
        `Keyboard tab stop added: ${controlDesc(role, name)}${pos}`,
        n,
      ),
      role,
      ...(name !== "" ? { name } : {}),
      ...(pos !== "" ? { position, of } : {}),
      ...(n > 1 ? { count: n } : {}),
    });
  }
}

/** 2a: landmark renames — same role, exactly one removed + one added. */
function landmarkRenameStage(ctx: PipelineCtx): void {
  const { m, changes, renameStates } = ctx;
  for (const { role, before, after } of soleRolePairs(
    m.treeAdded,
    m.treeRemoved,
    LANDMARK_ROLES,
  )) {
    const oldName = parseRoleLine(before).name ?? "";
    const newName = parseRoleLine(after).name ?? "";
    take(m.treeRemoved, before);
    take(m.treeAdded, after);
    // A renamed landmark whose block changed too reports both.
    tallyBlockChange(renameStates, { view: "tree", before, after });
    changes.push({
      kind: "landmark-renamed",
      view: "tree",
      message: `Landmark renamed: ${role} ${nameDesc(oldName)} → ${nameDesc(newName)}`,
      role,
      from: oldName,
      to: newName,
    });
  }
}

interface TreeDrain {
  roles: ReadonlySet<string>;
  kind: ViewChangeKind;
  describe: (role: string, name: string) => string;
}

/** Drain the tree lines whose role is in `roles` into one statement per role
 * and name. Grouped by role and name, so lines that differ only in their
 * level or block make one statement. */
function drainTreeRoles(
  changes: ViewChange[],
  ms: Multiset,
  { roles, kind, describe }: TreeDrain,
): void {
  for (const group of groupByRoleName(ms)) {
    const { role, name, n } = group;
    if (!roles.has(role)) continue;
    takeGroup(ms, group);
    changes.push({
      kind,
      view: "tree",
      message: withCount(describe(role, name), n),
      role,
      ...(name !== "" ? { name } : {}),
      ...(n > 1 ? { count: n } : {}),
    });
  }
}

/** 2b: landmark add/remove. 2c: interactive elements the tabs view can't see
 * (menuitem, option, tab — arrow-key targets inside composite widgets).
 * Focusable ones were already consumed by the tabs stage. */
function treeAddRemoveStage(ctx: PipelineCtx): void {
  const { changes, m } = ctx;
  drainTreeRoles(changes, m.treeRemoved, {
    roles: LANDMARK_ROLES,
    kind: "landmark-removed",
    describe: (role, name) =>
      role === "main"
        ? 'Landmark removed: main — skip-to-content and "jump to main" navigation may break'
        : `Landmark removed: ${landmarkDesc(role, name)}`,
  });
  drainTreeRoles(changes, m.treeAdded, {
    roles: LANDMARK_ROLES,
    kind: "landmark-added",
    describe: (role, name) => `New landmark: ${landmarkDesc(role, name)}`,
  });
  drainTreeRoles(changes, m.treeRemoved, {
    roles: INTERACTIVE_ROLES,
    kind: "interactive-removed",
    describe: (role, name) =>
      `Interactive element removed: ${controlDesc(role, name)}`,
  });
  drainTreeRoles(changes, m.treeAdded, {
    roles: INTERACTIVE_ROLES,
    kind: "interactive-added",
    describe: (role, name) =>
      `Interactive element added: ${controlDesc(role, name)}`,
  });
}

/** 2d: live regions — a message that appears, goes away or changes. Only
 * the region's own line is read: the multiset carries no position, so a
 * line added inside a `log` can't be pinned to it without guessing, and is
 * left to the rollup. The statement names a change between two captures, not
 * an announcement: whether one was made is the timeline's to say. */
function liveRegionStage(ctx: PipelineCtx): void {
  const { m, changes } = ctx;
  const label = (role: string) => LIVE_REGION_LABELS.get(role) ?? role;
  // A pair whose text is the same differs in something else (a printed
  // value, a level): not a message change, and not a region that went away
  // and came back. Set aside so the drains below skip it, then returned for
  // the rollup.
  const aside: { before: string; after: string }[] = [];
  for (const { role, before, after } of soleRolePairs(
    m.treeAdded,
    m.treeRemoved,
    LIVE_REGION_ROLES,
  )) {
    const from = liveRegionText(before);
    const to = liveRegionText(after);
    take(m.treeRemoved, before);
    take(m.treeAdded, after);
    if (from === to) {
      aside.push({ before, after });
      continue;
    }
    changes.push({
      kind: "live-region-changed",
      view: "tree",
      message: `${label(role)} changed: ${liveTextDesc(from)} → ${liveTextDesc(to)}`,
      role,
      from,
      to,
    });
  }
  const drain = (ms: Multiset, kind: ViewChangeKind, verb: string) => {
    const groups = new Map<string, { role: string; text: string; n: number }>();
    for (const [key, n] of ms) {
      const { role } = parseRoleLine(key);
      if (!LIVE_REGION_ROLES.has(role)) continue;
      const text = liveRegionText(key);
      const id = `${role}\u0000${text}`;
      const group = groups.get(id) ?? { role, text, n: 0 };
      group.n += n;
      groups.set(id, group);
      take(ms, key, n);
    }
    for (const { role, text, n } of groups.values()) {
      changes.push({
        kind,
        view: "tree",
        message: withCount(`${label(role)} ${verb}: ${liveTextDesc(text)}`, n),
        role,
        ...(text !== "" ? { text } : {}),
        ...(n > 1 ? { count: n } : {}),
      });
    }
  };
  drain(m.treeRemoved, "live-region-removed", "removed");
  drain(m.treeAdded, "live-region-added", "added");
  for (const { before, after } of aside) {
    m.treeRemoved.set(before, (m.treeRemoved.get(before) ?? 0) + 1);
    m.treeAdded.set(after, (m.treeAdded.get(after) ?? 0) + 1);
  }
}

export function summarizeViews(input: SummarizeViewsInput): ViewChange[] {
  const { views, base, pr, ignore } = input;
  const changes: ViewChange[] = [];

  // Focus is stripped from the multiset views (see page-diff.ts) so it never
  // shows as add/remove churn — surface the transition as its own statement.
  const focus = focusChange(base.tree, pr.tree, ignore);
  if (focus) changes.push(focus);

  // The stages consume these multisets in place.
  const m: StageMultisets = {
    treeAdded: toMultiset(views.tree.added),
    treeRemoved: toMultiset(views.tree.removed),
    outlineAdded: toMultiset(views.outline.added),
    outlineRemoved: toMultiset(views.outline.removed),
    tabsAdded: toMultiset(views.tabs.added),
    tabsRemoved: toMultiset(views.tabs.removed),
  };
  const baseStops = tabStops(base.tabs, ignore);
  const prStops = tabStops(pr.tabs, ignore);
  const ctx: PipelineCtx = {
    m,
    base,
    pr,
    ignore,
    baseStops,
    prStops,
    changes,
    renameStates: new Map(),
  };

  sentinelStage(ctx);

  // 0b — state changes, before anything pairs lines by role and name: a line
  // whose only difference is its `{…}` states block is one element whose
  // states changed.
  stateChanges(m, changes);

  // 1 — tabs stage (positions make these the richest statements; they consume
  // the matching tree lines so the tree stage never re-reports the element).
  tabRenameStage(ctx);
  tabRemovedStage(ctx);
  tabAddedStage(ctx);

  // 2 — tree stage: landmarks, then interactive leftovers, then live regions. Tree lines with
  // role `heading` are untouched here — the outline stage owns headings.
  landmarkRenameStage(ctx);
  treeAddRemoveStage(ctx);
  liveRegionStage(ctx);

  // Order matters: each outline stage consumes lines the previous one left.
  outlineLevelChanges(m, changes);
  outlineRenames(m, changes);
  outlineLeftovers(m, changes);
  reorderChanges({ views, base, pr, ignore, baseStops, prStops }, changes);
  swappedStates({ views, base, pr, ignore }, changes);
  flushStateTally(ctx.renameStates, changes);
  rollupChange(m, changes);

  changes.sort(
    (a, b) =>
      (RANK.get(a.kind) ?? 99) - (RANK.get(b.kind) ?? 99) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
  return changes;
}
