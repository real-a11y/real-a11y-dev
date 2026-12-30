/**
 * The live-region stage of the views summary: a message that appears, goes
 * away or changes its text. Split out of views-summary.ts, which runs it
 * after the tree stage; like every stage, it consumes the shared multisets in
 * place and appends to the caller's `changes`.
 */

import {
  liveRegionText,
  liveTextDesc,
  type Multiset,
  parseRoleLine,
  soleRolePairs,
  take,
  withCount,
} from "./views-summary-lines.js";
import {
  type StageMultisets,
  type StateTally,
  tallyBlockChange,
} from "./views-summary-stages.js";
import type { ViewChange, ViewChangeKind } from "./views-summary.js";

/** What the stage reads besides the multisets. */
export interface LiveRegionContext {
  /** Whether each side's tree prints field values (`= "…"`). */
  values: { base: boolean; pr: boolean };
  /** Where a region whose block changed with its text tallies that change. */
  renameStates: StateTally;
}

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

/** 2d: live regions — a message that appears, goes away or changes. Only
 * the region's own line is read: the multiset carries no position, so a
 * line added inside a `log` can't be pinned to it without guessing, and is
 * left to the rollup. The statement names a change between two captures, not
 * an announcement: whether one was made is the timeline's to say. */
export function liveRegionStage(
  m: StageMultisets,
  changes: ViewChange[],
  { values, renameStates }: LiveRegionContext,
): void {
  const label = (role: string) => LIVE_REGION_LABELS.get(role) ?? role;
  // Removed lines are the base's, added lines the PR's: each side's text is
  // read the way that side was printed.
  const removedText = (line: string) => liveRegionText(line, values.base);
  const addedText = (line: string) => liveRegionText(line, values.pr);
  // A region whose role and text are on both sides differs in something else
  // (a printed value, a level): not a message change, and not a region that
  // went away and came back. Set aside before anything pairs or drains, then
  // returned for the rollup.
  const aside = setAsideSameText(m, removedText, addedText);
  for (const { role, before, after } of soleRolePairs(
    m.treeAdded,
    m.treeRemoved,
    LIVE_REGION_ROLES,
  )) {
    const from = removedText(before);
    const to = addedText(after);
    if (from === to) continue; // set aside above; never reached
    take(m.treeRemoved, before);
    take(m.treeAdded, after);
    // A region whose block changed with its text (`{busy}` cleared as the
    // message arrived) reports the state change as well.
    tallyBlockChange(renameStates, { view: "tree", before, after });
    changes.push({
      kind: "live-region-changed",
      view: "tree",
      message: `${label(role)} changed: ${liveTextDesc(from)} → ${liveTextDesc(to)}`,
      role,
      from,
      to,
    });
  }
  const drain = (
    ms: Multiset,
    text: (line: string) => string,
    kind: ViewChangeKind,
    verb: string,
  ) => {
    const groups = new Map<string, { role: string; text: string; n: number }>();
    for (const [key, n] of [...ms]) {
      const { role } = parseRoleLine(key);
      if (!LIVE_REGION_ROLES.has(role)) continue;
      const t = text(key);
      const id = `${role}\u0000${t}`;
      const group = groups.get(id) ?? { role, text: t, n: 0 };
      group.n += n;
      groups.set(id, group);
      take(ms, key, n);
    }
    for (const { role, text: t, n } of groups.values()) {
      changes.push({
        kind,
        view: "tree",
        message: withCount(`${label(role)} ${verb}: ${liveTextDesc(t)}`, n),
        role,
        ...(t !== "" ? { text: t } : {}),
        ...(n > 1 ? { count: n } : {}),
      });
    }
  };
  drain(m.treeRemoved, removedText, "live-region-removed", "removed");
  drain(m.treeAdded, addedText, "live-region-added", "added");
  for (const [key, n] of aside.removed) {
    m.treeRemoved.set(key, (m.treeRemoved.get(key) ?? 0) + n);
  }
  for (const [key, n] of aside.added) {
    m.treeAdded.set(key, (m.treeAdded.get(key) ?? 0) + n);
  }
}

/** Take out the live-region lines whose role and text appear on both sides,
 * as many of each as the smaller side holds, and return them. Matching on
 * role and text alone pairs no two different regions: either way the same
 * text is on the page before and after. Keys are visited in sorted order, so
 * which lines are taken is deterministic. */
function setAsideSameText(
  m: StageMultisets,
  removedText: (line: string) => string,
  addedText: (line: string) => string,
): { removed: Multiset; added: Multiset } {
  const byIdentity = (ms: Multiset, text: (line: string) => string) => {
    const out = new Map<string, string[]>();
    for (const key of [...ms.keys()].sort()) {
      const { role } = parseRoleLine(key);
      if (!LIVE_REGION_ROLES.has(role)) continue;
      const id = `${role}\u0000${text(key)}`;
      out.set(id, [...(out.get(id) ?? []), key]);
    }
    return out;
  };
  const removed: Multiset = new Map();
  const added: Multiset = new Map();
  const addedById = byIdentity(m.treeAdded, addedText);
  for (const [id, removedKeys] of byIdentity(m.treeRemoved, removedText)) {
    const addedKeys = addedById.get(id);
    if (!addedKeys) continue;
    const count = (ms: Multiset, keys: string[]) =>
      keys.reduce((sum, k) => sum + (ms.get(k) ?? 0), 0);
    const n = Math.min(
      count(m.treeRemoved, removedKeys),
      count(m.treeAdded, addedKeys),
    );
    const moveFrom = (
      from: Multiset,
      to: Multiset,
      keys: string[],
      want: number,
    ) => {
      for (const key of keys) {
        if (want === 0) break;
        const got = take(from, key, want);
        if (got > 0) to.set(key, (to.get(key) ?? 0) + got);
        want -= got;
      }
    };
    moveFrom(m.treeRemoved, removed, removedKeys, n);
    moveFrom(m.treeAdded, added, addedKeys, n);
  }
  return { removed, added };
}
