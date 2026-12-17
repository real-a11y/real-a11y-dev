/**
 * The view commands — tree / outline / tabs / list. Views, not gates: they
 * always exit 0 unless something actually failed.
 *
 * `tree`, `outline`, and `list` read Chromium's own accessibility tree, so they
 * agree with `audit` node for node and reach what an in-page walk can't.
 * `tabs` is the deliberate holdout: native knows whether a node is focusable
 * but not the SEQUENCE, so the tab view is built from the in-page DOM walk —
 * the only source, not a fallback.
 */

import { listByRole, type RoleFilter } from "@real-a11y-dev/audit";
import { numberTabStops } from "@real-a11y-dev/serialize";
import { redactUrl, sanitizeText } from "@real-a11y-dev/snapshot";

import {
  inputPolicy,
  printsStates,
  parseFormat,
  parseListCategory,
  parseOpenOptions,
  type CommandFn,
  type FlagValues,
} from "../args.js";
import { excludedHeader, excludeField, excludeOf } from "../exclude.js";
import { EXIT } from "../exit.js";
import { progress, writeReport } from "../output.js";
import { renderJson, type PageReport } from "../render/json.js";
import {
  createSession,
  nativeSnapshot,
  nativeTree,
  rootOfTree,
  snapshotPage,
} from "../session.js";

import {
  ensurePageOpen,
  outputOf,
  rootField,
  rootOf,
  sessionFlags,
  singleTarget,
  type Target,
} from "./common.js";

/** One view to emit: its text, the root it was read at and what it left
 *  out. */
interface View {
  command: "tree" | "outline" | "tabs";
  text: string;
  root: string;
  exclude: PageReport["exclude"];
}

/** Emit one view, either as `--format json` or as plain text. */
function writeView(
  { command, text, root, exclude }: View,
  target: Target,
  flags: FlagValues,
  finalUrl: string,
): number {
  const format = parseFormat(flags.format, ["pretty", "json"] as const);
  if (format === "json") {
    const page: PageReport = {
      name: target.name,
      url: finalUrl,
      ...rootField(root),
      ...excludeField(exclude),
      findings: [],
    };
    if (command === "tree") page.tree = text;
    else if (command === "outline") page.outline = text;
    else page.tabs = text;
    writeReport(outputOf(flags), renderJson(command, [page]));
  } else {
    // Number the tab-order view at print time — a terminal listing reads
    // better with an explicit ordinal. The stored `json` form above and the
    // shared snapshot stay canonical (unnumbered) so nothing committed churns.
    const pretty = command === "tabs" ? numberTabStops(text) : text;
    writeReport(
      outputOf(flags),
      excludedHeader(exclude) +
        (pretty.endsWith("\n") ? pretty : `${pretty}\n`),
    );
  }
  return EXIT.OK;
}

export async function runTreeOnSession(
  session: import("@real-a11y-dev/browser").BrowserSession,
  positionals: string[],
  flags: FlagValues,
): Promise<number> {
  parseFormat(flags.format, ["pretty", "json"] as const);
  const target = singleTarget(positionals, flags, "tree");
  progress(`opening ${target.name} …`, { quiet: flags.quiet === true });
  const { url: finalUrl } = await ensurePageOpen(session, target, flags);
  // A live view: each field prints what it holds (ADR-0001), unless the run
  // is in strict mode.
  const { redactInput, liveValues } = inputPolicy(flags);
  const snapshot = await nativeSnapshot(session, {
    includeGeneric: flags["include-generic"] === true,
    values: liveValues,
    states: printsStates(flags),
    redactInput,
    root: rootOf(flags),
    exclude: excludeOf(flags),
  });
  return writeView(
    {
      command: "tree",
      text: snapshot.tree,
      root: snapshot.root,
      exclude: snapshot.exclude,
    },
    target,
    flags,
    redactUrl(finalUrl),
  );
}

export async function runOutlineOnSession(
  session: import("@real-a11y-dev/browser").BrowserSession,
  positionals: string[],
  flags: FlagValues,
): Promise<number> {
  parseFormat(flags.format, ["pretty", "json"] as const);
  const target = singleTarget(positionals, flags, "outline");
  progress(`opening ${target.name} …`, { quiet: flags.quiet === true });
  const { url: finalUrl } = await ensurePageOpen(session, target, flags);
  // An outline prints no values, but strict mode still withholds a heading
  // named from what was typed into an editor.
  const snapshot = await nativeSnapshot(session, {
    includeGeneric: flags["include-generic"] === true,
    redactInput: inputPolicy(flags).redactInput,
    root: rootOf(flags),
    exclude: excludeOf(flags),
  });
  return writeView(
    {
      command: "outline",
      text: snapshot.outline,
      root: snapshot.root,
      exclude: snapshot.exclude,
    },
    target,
    flags,
    redactUrl(finalUrl),
  );
}

export async function runTabsOnSession(
  session: import("@real-a11y-dev/browser").BrowserSession,
  positionals: string[],
  flags: FlagValues,
): Promise<number> {
  parseFormat(flags.format, ["pretty", "json"] as const);
  const target = singleTarget(positionals, flags, "tabs");
  progress(`opening ${target.name} …`, { quiet: flags.quiet === true });
  const { url: finalUrl } = await ensurePageOpen(session, target, flags);
  // The tab order is the in-page walk's, so --redact-input reaches it there:
  // a name that would carry a value or editor text reads "[redacted]", as it
  // does in `tree`.
  const { redactInput, liveValues } = inputPolicy(flags);
  // The in-page walk starts at this root, so it is the root as asked for.
  const root = rootOf(flags);
  const { tabOrder: text, exclude } = await snapshotPage(session, root, {
    values: liveValues,
    states: printsStates(flags),
    redactInput,
    exclude: excludeOf(flags),
  });
  return writeView(
    { command: "tabs", text, root, exclude },
    target,
    flags,
    redactUrl(finalUrl),
  );
}

export async function runListOnSession(
  session: import("@real-a11y-dev/browser").BrowserSession,
  positionals: string[],
  flags: FlagValues,
): Promise<number> {
  const category = parseListCategory(positionals[0]);
  const format = parseFormat(flags.format, ["pretty", "json"] as const);
  const target = singleTarget(positionals.slice(1), flags, "list");
  progress(`opening ${target.name} …`, { quiet: flags.quiet === true });
  const { url: finalUrl } = await ensurePageOpen(session, target, flags);
  const { redactInput, liveValues } = inputPolicy(flags);
  const tree = await nativeTree(session, {
    redactInput,
    root: rootOf(flags),
    exclude: excludeOf(flags),
  });
  const { exclude } = tree.source;
  // The root the tree was cut at: `body` for a selector that named the
  // document's own `<body>` or `<html>`.
  const root = rootOfTree(tree);
  const text = sanitizeText(
    listByRole(tree, category as RoleFilter, { values: liveValues }),
  );
  if (format === "json") {
    const page: PageReport = {
      name: target.name,
      url: redactUrl(finalUrl),
      ...rootField(root),
      ...excludeField(exclude),
      findings: [],
      items: text === "" ? [] : text.split("\n"),
    };
    writeReport(outputOf(flags), renderJson("list", [page]));
  } else {
    writeReport(
      outputOf(flags),
      excludedHeader(exclude) + (text.endsWith("\n") ? text : `${text}\n`),
    );
  }
  return EXIT.OK;
}

async function withOneShotCommand<T>(
  command: string,
  positionals: string[],
  flags: FlagValues,
  runner: (session: Awaited<ReturnType<typeof createSession>>) => Promise<T>,
): Promise<T> {
  const target = singleTarget(positionals, flags, command);
  parseFormat(flags.format, ["pretty", "json"] as const);
  parseOpenOptions(flags);
  outputOf(flags);
  const session = await createSession(sessionFlags(flags, [target]));
  try {
    return await runner(session);
  } finally {
    await session.close();
  }
}

export const treeCommand: CommandFn = async (positionals, flags) =>
  withOneShotCommand("tree", positionals, flags, (session) =>
    runTreeOnSession(session, positionals, flags),
  );

export const outlineCommand: CommandFn = async (positionals, flags) =>
  withOneShotCommand("outline", positionals, flags, (session) =>
    runOutlineOnSession(session, positionals, flags),
  );

export const tabsCommand: CommandFn = async (positionals, flags) =>
  withOneShotCommand("tabs", positionals, flags, (session) =>
    runTabsOnSession(session, positionals, flags),
  );

export const listCommand: CommandFn = async (positionals, flags) => {
  parseListCategory(positionals[0]);
  parseFormat(flags.format, ["pretty", "json"] as const);
  parseOpenOptions(flags);
  outputOf(flags);
  const target = singleTarget(positionals.slice(1), flags, "list");
  const session = await createSession(sessionFlags(flags, [target]));
  try {
    return await runListOnSession(session, positionals, flags);
  } finally {
    await session.close();
  }
};
