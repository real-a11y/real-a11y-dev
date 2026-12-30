/**
 * `real-a11y snapshot` — audit a whole set of pages and write a single JSON
 * artifact (`a11y-snapshot.json`) with each page's fingerprinted findings PLUS
 * the serialized views. That artifact is what `diff` consumes — findings and
 * all, which is why it's JSON, not the old markdown snapshot (which had no
 * findings for `diff` to compare). `--md` additionally/instead renders a human
 * report.
 *
 * Pages come from `A11Y_PAGES` (drop-in compat with the diff-bot guide), else
 * an `a11y.config.json` (`--config` or auto-discovered). Output goes to
 * `--output`, else `A11Y_SNAPSHOT_OUT`, else stdout.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";

import type { BrowserSession } from "@real-a11y-dev/browser";
import {
  applyBaseline,
  assertDistinctPageIds,
  belongsToUnreadPage,
  buildArtifact,
  buildBaseline,
  buildSnapshotPage,
  DEFAULT_BASELINE_PATH,
  DEFAULT_ROOT,
  loadBaseline,
  pageIdOf,
  redactUrl,
  sanitizeText,
  scopeId,
  serializeArtifact,
  serializeBaseline,
  SnapshotFormatError,
  type Baseline,
  type BaselinePage,
  type SnapshotPage,
} from "@real-a11y-dev/snapshot";

import {
  inputPolicy,
  printsStates,
  parseFailOn,
  parseFormat,
  parseOnly,
  parseOpenOptions,
  parseRules,
  type CommandFn,
  type FlagValues,
} from "../args.js";
import { type ConfigPage } from "../config.js";
import { excludeList } from "../exclude.js";
import { CliError, EXIT, exceedsThreshold } from "../exit.js";

import { progress, writeFileAtomic, writeReport } from "../output.js";
import { renderJsonl } from "../render/jsonl.js";
import { renderJUnit } from "../render/junit.js";
import { renderSnapshotMarkdown } from "../render/md.js";
import { renderSarif } from "../render/sarif.js";

import { nativeSnapshot, openPage } from "../session.js";
import { assertAllowedUrl, baseUrlOf, normalizeTarget } from "../url-gate.js";
import { CLI_VERSION } from "../version.js";

import {
  assertPageSessionsHonoured,
  ensurePageOpen,
  outputOf,
  resolvePageList,
  type Target,
} from "./common.js";
import { byPageSession, shared, type PageSessions } from "./page-sessions.js";

/**
 * The views a snapshot measures. Native carries no tab order, so `tabs` is
 * absent from every page AND declared absent here — the artifact says which
 * views it measured so a reader never mistakes "not measured" for "empty".
 * Without that, the first diff across this migration would report every
 * keyboard tab stop on every page as removed.
 */
const MEASURED_VIEWS = ["tree", "outline"] as const;

export const SNAPSHOT_FORMATS = [
  "json",
  "md",
  "sarif",
  "junit",
  "jsonl",
] as const;
type SnapshotFormat = (typeof SNAPSHOT_FORMATS)[number];

/**
 * Refuse `--update-baseline` on a run where a page could not be read.
 *
 * A baseline is rebuilt from what the run found, so a page with no read
 * would lose every finding accepted on it and the notes written on them,
 * which nothing can regenerate. A root that stops matching makes that an
 * ordinary event: rename the element a `rootSelector` names, and the next
 * update would have emptied that page's entries on its way to exit 2.
 *
 * The failures are named here because this path writes no report, which is
 * where a failed page's error is otherwise read.
 */
function refuseBaselineOfFailedRun(pages: readonly SnapshotPage[]): void {
  const failed = pages.filter((page) => page.status === "error");
  if (failed.length === 0) return;
  const clean = (text: string) => sanitizeText(text, { singleLine: true });
  const lines = failed.map(
    (page) =>
      `\n  ${clean(page.name)}: ${clean(page.error ?? "unknown error")}`,
  );
  throw new CliError(
    `--update-baseline wrote nothing: ${failed.length} of ${pages.length} ` +
      `page${pages.length === 1 ? "" : "s"} could not be read, and a baseline ` +
      `rebuilt without ${failed.length === 1 ? "it" : "them"} would drop every ` +
      `finding accepted there, notes included${lines.join("")}`,
    "fix what failed, or take the page out of the run, then update the baseline again",
  );
}

/**
 * `--update-baseline`: accept the current state as the new baseline and stop.
 * It writes the baseline file (not the artifact) and never gates. A run that
 * could not read a page accepts nothing.
 */
function writeUpdatedBaseline(
  snapshotPages: readonly SnapshotPage[],
  baselinePages: readonly BaselinePage[],
  {
    baselinePath,
    output,
  }: { baselinePath: string | undefined; output: string | undefined },
): number {
  refuseBaselineOfFailedRun(snapshotPages);
  const writePath = baselinePath ?? DEFAULT_BASELINE_PATH;
  // `-o` is rejected up front (validateSnapshot). The environment variable
  // is often set once for a whole CI job, so it only earns a warning: failing
  // every baseline refresh in that job would cost more than it tells.
  if (output !== undefined) {
    process.stderr.write(
      `real-a11y: warning: A11Y_SNAPSHOT_OUT is not used by --update-baseline, which writes only the baseline (pass --baseline <file> to choose where)\n`,
    );
  }
  let old: Baseline | undefined;
  if (existsSync(resolve(writePath))) {
    // A prior baseline this build can't read is NOT fatal here — this command
    // exists to replace it, and the old entries are only ever consulted for
    // the +new/-stale counts. Refusing would be a dead end: the error on the
    // gating path sends you to `--update-baseline`, and if that also refused
    // there'd be no way out but deleting the file by hand.
    //
    // It is still reported. Those counts are how you review what changed, and
    // "+41 new" means something quite different when nothing was carried over.
    try {
      old = loadBaseline(writePath);
    } catch (err) {
      if (!(err instanceof SnapshotFormatError)) throw err;
      process.stderr.write(
        `real-a11y: warning: the existing baseline could not be read, so it is being ` +
          `replaced wholesale rather than updated — every entry below counts as new, ` +
          `and any "note" you wrote on an entry is NOT carried over. Recover them from ` +
          `version control before committing: a note is the only part of a baseline ` +
          `nothing can regenerate.\n` +
          `  ${err.message}\n`,
      );
    }
  }
  const { baseline, added, removed } = buildBaseline(baselinePages, old);
  // One line names the file and the counts. `writeReport` would add a
  // "report written to" line, and a baseline isn't a report.
  const written = writeFileAtomic(writePath, serializeBaseline(baseline));
  process.stderr.write(
    `baseline ${written}: +${added} new, -${removed} stale\n`,
  );
  return EXIT.OK;
}

export function resolveSnapshotTargets(
  positionals: readonly string[],
  flags: FlagValues,
): { targets: (Target & { page: ConfigPage })[]; configPath?: string } {
  const {
    pages: configPages,
    source,
    configPath,
    defaultExclude,
  } = resolvePageList(positionals, flags);
  if (configPages.length === 0) {
    throw new CliError(
      "snapshot needs URLs to audit",
      "pass a URL (real-a11y snapshot <url>), add `urls` to a11y.config.json, or set A11Y_PAGES",
    );
  }

  const baseUrl = baseUrlOf(flags);
  const targets = configPages.map((page) => {
    const url = normalizeTarget(page.url, baseUrl, source === "arg");
    const fileApproved = assertAllowedUrl(url, {
      // Snapshot treats every file:// target as config-sourced: positional
      // file arguments still require --allow-file, matching pre-refactor behavior.
      source: "config",
      allowFile: flags["allow-file"] === true,
    });
    // What this page leaves out is settled here, from the config alone: no
    // flag adds to it (`assertExcludeApplies`).
    const exclude = excludeList(defaultExclude, page.exclude);
    return { url, name: page.name, fileApproved, page: { ...page, exclude } };
  });
  if (targets.some((t) => t.fileApproved)) {
    process.env.REAL_A11Y_MCP_ALLOW_FILE = "1";
  } else {
    delete process.env.REAL_A11Y_MCP_ALLOW_FILE;
  }

  return { targets, configPath };
}

/**
 * `--update-baseline` writes the baseline and no report, so a flag that only
 * shapes the report would be dropped without a word. `-o` is refused for the
 * same reason (see `validateSnapshot`). A config's `defaults.format` never
 * lands here: an explicit `--update-baseline` keeps it out of the run
 * (`EXCLUDED_BY` in `config.ts`), so any `--format` seen here was typed.
 */
function refuseReportFlagsBesideUpdate(flags: FlagValues): void {
  if (flags["update-baseline"] !== true) return;
  const typed = [
    flags.format !== undefined ? `--format ${String(flags.format)}` : "",
    flags.md === true ? "--md" : "",
    flags.only !== undefined ? `--only ${String(flags.only)}` : "",
  ].filter(Boolean);
  if (typed.length === 0) return;
  const many = typed.length > 1;
  throw new CliError(
    `--update-baseline writes the baseline, not a report — ${typed.join(" and ")} ${many ? "have" : "has"} nothing to shape`,
    `drop ${many ? "them" : "it"}, or run the snapshot without --update-baseline for a report`,
  );
}

/**
 * Fail fast on snapshot flags and the page list before the browser opens.
 */
export function validateSnapshot(
  positionals: readonly string[],
  flags: FlagValues,
): { targets: (Target & { page: ConfigPage })[]; configPath?: string } {
  const resolved = resolveSnapshotTargets(positionals, flags);
  assertPageSessionsHonoured(
    resolved.targets.map((t) => t.page),
    flags,
  );
  refuseReportFlagsBesideUpdate(flags);
  const format = parseFormat(flags.format, SNAPSHOT_FORMATS);
  if (flags.md === true && flags.format !== undefined && format !== "md") {
    throw new CliError(
      `--md conflicts with --format ${format} — pick one`,
      "(--md is shorthand for --format md)",
    );
  }
  const effectiveFormat: SnapshotFormat =
    flags.md === true && flags.format === undefined ? "md" : format;
  if (effectiveFormat === "sarif" && !resolved.configPath) {
    throw new CliError(
      "--format sarif needs a config file — SARIF results anchor to repo file paths, and the config (or its pages' sourcePath) is that anchor",
      "run with --config a11y.config.json instead of A11Y_PAGES",
    );
  }
  // `-o` names the report; `--update-baseline` writes no report, only the
  // baseline, whose path is `--baseline` (the same flag the gating run reads
  // it back from). Accepting `-o` here and dropping it was a silent no-op.
  if (flags["update-baseline"] === true && typeof flags.output === "string") {
    throw new CliError(
      "--update-baseline writes the baseline, not a report — -o has nothing to write",
      "drop -o, and pass --baseline <file> to choose where the baseline goes",
    );
  }
  const only = parseOnly(flags.only);
  if (only && effectiveFormat !== "md" && effectiveFormat !== "json") {
    throw new CliError(
      `--only ${only} shapes the md report or the json export — --format ${effectiveFormat} is findings-shaped by construction`,
      "use --format md for a filtered report, or --format json for a partial artifact",
    );
  }
  parseOpenOptions(flags);
  outputOf(flags);
  return resolved;
}

/** What one target's capture needs from the invocation around it. */
interface CaptureContext {
  sessions: PageSessions;
  flags: FlagValues;
  rules: ReturnType<typeof parseRules>;
  values: boolean;
  redactInput: boolean;
  openOptions: ReturnType<typeof parseOpenOptions>;
  quiet: boolean;
}

/**
 * Open one target and read it into a page. A `CliError` (the page would not
 * open, the root matched nothing) becomes an error page instead of aborting
 * the run; anything else propagates.
 */
async function captureSnapshotPage(
  ctx: CaptureContext,
  target: Target & { page: ConfigPage },
  reuseCurrentPage: boolean,
): Promise<{ page: SnapshotPage; carriesStates: boolean }> {
  const { flags, rules, values, redactInput, openOptions } = ctx;
  progress(`snapshotting ${target.name} …`, { quiet: ctx.quiet });
  // Outside the `try`: a browser that won't launch fails the run, as it
  // always has, rather than becoming one page's error entry.
  const pageSession = await ctx.sessions.sessionFor(target);
  const { session, allowedOrigins, authenticated } = pageSession;
  // The page's own `rootSelector` (which `resolvePageList` defaulted to
  // the config's `defaults.root`), else `body`: the root the read is cut
  // at, the root the artifact records, and part of the page's derived id.
  // `snapshot` takes no `--root`, so nothing overrides it.
  const root = target.page.rootSelector ?? DEFAULT_ROOT;
  // Redacted once, out here, because BOTH branches need it. The error branch
  // builds its page by hand and has to derive its id from the same safe url
  // `buildSnapshotPage` uses internally: an id built from the raw url carries
  // `?token=…` straight into the artifact, every fingerprint tuple and the
  // committed baseline — around `redactUrl`, into the files this tool posts
  // into PR comments — and it wouldn't even join, since the healthy capture
  // of that same page derives its id from the redacted url.
  const safeUrl = redactUrl(target.url);
  try {
    // Only the first target in a snapshot run benefits from session reuse;
    // later targets must be freshly navigated so redirects or duplicate URLs
    // in the page list do not inherit a previous entry's DOM state.
    if (reuseCurrentPage) {
      await ensurePageOpen(session, target, flags, pageSession);
    } else {
      openOptions.allowedOrigins = allowedOrigins;
      await openPage(
        session,
        target.url,
        openOptions,
        target.fileApproved,
        authenticated,
      );
    }
    const snap = await nativeSnapshot(session, {
      ...(rules ? { rules } : {}),
      values,
      states: printsStates(flags),
      redactInput,
      root,
      rootFrom: "page",
      exclude: target.page.exclude,
    });
    return {
      carriesStates: snap.states === true,
      page: buildSnapshotPage(target.name, target.url, snap, {
        // The root the read was cut at: `body` for a selector that named
        // the document's own `<body>` or `<html>`, which is read whole.
        root: snap.root,
        tabOrder: false,
        ...(target.page.id ? { id: target.page.id } : {}),
        ...(target.page.sourcePath
          ? { sourcePath: target.page.sourcePath }
          : {}),
      }),
    };
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    return {
      carriesStates: false,
      page: {
        // A page that failed to open still needs an identity, or it can't be
        // joined against its healthy self in the base artifact — which is
        // exactly when you want the diff to say "this one broke". Derived from
        // `safeUrl`, and scoped by the root as `buildSnapshotPage` scopes it,
        // for that join to actually land (see above).
        id: target.page.id ?? scopeId(pageIdOf(safeUrl) ?? target.name, root),
        name: target.name,
        url: safeUrl,
        root,
        status: "error",
        error: err.message,
        findings: [],
        tree: "",
        outline: "",
      },
    };
  }
}

/**
 * --baseline: suppress accepted findings (kept in the artifact, out of the
 * gate) and warn about entries that no longer match.
 */
function applyBaselineAndWarn(
  baselinePath: string,
  baselinePages: BaselinePage[],
  snapshotPages: readonly SnapshotPage[],
  quiet: boolean,
): void {
  const { suppressed, stale } = applyBaseline(
    baselinePages,
    loadBaseline(baselinePath),
  );
  if (suppressed > 0 && !quiet) {
    process.stderr.write(`baseline: ${suppressed} finding(s) suppressed\n`);
  }
  // A page that could not be read matched nothing because nothing was
  // read. Its entries are not stale, and pruning them is the one thing
  // `--update-baseline` refuses to do on a run like this.
  const fixed = stale.filter(
    (entry) => !belongsToUnreadPage(entry.pageId, snapshotPages),
  );
  if (fixed.length > 0) {
    process.stderr.write(
      `real-a11y: warning: ${fixed.length} baseline entr${
        fixed.length === 1 ? "y no longer matches" : "ies no longer match"
      } — run --update-baseline to prune\n`,
    );
  }
}

/** Everything the rendered report depends on beyond the pages themselves. */
interface ReportOptions {
  effectiveFormat: SnapshotFormat;
  only: ReturnType<typeof parseOnly>;
  failOn: ReturnType<typeof parseFailOn>;
  configPath: string | undefined;
  rules: ReturnType<typeof parseRules>;
  device: string | undefined;
  values: boolean;
  treesCarryStates: boolean;
}

/**
 * json + --only: a partial artifact — the filtered axis is stripped from
 * the pages and `meta.only` marks it so `diff` can refuse it outright.
 * Built AFTER the gate's findings are captured; never fed to the renderers
 * (md filters at render time; sarif/junit/jsonl reject --only).
 */
function buildPartialArtifact(
  snapshotPages: SnapshotPage[],
  only: NonNullable<ReportOptions["only"]>,
  opts: ReportOptions,
): ReturnType<typeof buildArtifact> {
  const { rules, device, values, treesCarryStates } = opts;
  return buildArtifact(
    snapshotPages.map((p) => {
      if (only !== "views") return { ...p, tree: "", outline: "" };
      // The findings axis goes, skips with it: they describe findings.
      const { skipped: _skipped, ...views } = p;
      return { ...views, findings: [] };
    }),
    {
      toolName: "@real-a11y-dev/cli",
      toolVersion: CLI_VERSION,
      views: MEASURED_VIEWS,
      ...(rules ? { rules } : {}),
      ...(device ? { device } : {}),
      // A findings-only artifact keeps no tree, so it carries neither
      // values nor blocks.
      ...(values && only !== "findings" ? { values } : {}),
      ...(treesCarryStates && only !== "findings" ? { states: true } : {}),
      only,
    },
  );
}

/** Build the artifact and render it in the requested format. */
function renderSnapshotReport(
  snapshotPages: SnapshotPage[],
  opts: ReportOptions,
): string {
  const { effectiveFormat, only, failOn, configPath, rules, values } = opts;
  const { device, treesCarryStates } = opts;
  const artifact = buildArtifact(snapshotPages, {
    toolName: "@real-a11y-dev/cli",
    toolVersion: CLI_VERSION,
    views: MEASURED_VIEWS,
    ...(rules ? { rules } : {}),
    ...(device ? { device } : {}),
    ...(values ? { values } : {}),
    ...(treesCarryStates ? { states: true } : {}),
  });
  const partial =
    only && effectiveFormat === "json"
      ? buildPartialArtifact(snapshotPages, only, opts)
      : undefined;
  return effectiveFormat === "md"
    ? renderSnapshotMarkdown(artifact, only)
    : effectiveFormat === "sarif"
      ? renderSarif(artifact, { configPath: configPath as string })
      : effectiveFormat === "junit"
        ? renderJUnit(artifact, { failOn })
        : effectiveFormat === "jsonl"
          ? renderJsonl(artifact)
          : serializeArtifact(partial ?? artifact);
}

/** The exit code a finished run earns: error pages, then the findings gate. */
function snapshotExitCode(
  snapshotPages: readonly SnapshotPage[],
  failOn: ReturnType<typeof parseFailOn>,
  only: ReturnType<typeof parseOnly>,
): number {
  if (snapshotPages.some((p) => p.status === "error")) return EXIT.ERROR;
  const active = snapshotPages
    .flatMap((p) => p.findings)
    .filter((f) => !f.suppressed);
  const gateFired = exceedsThreshold(active, failOn);
  // A views-only report carries no findings content, so a gating exit would
  // be inexplicable from the output alone — say why on stderr, where CI logs
  // show it next to the exit code. (The gate always runs on the FULL
  // findings; --only never changes what gates, only what's reported.)
  if (gateFired && only === "views") {
    const errors = active.filter((f) => f.severity === "error").length;
    process.stderr.write(
      `real-a11y: gate: ${active.length} unsuppressed finding(s) — ${errors} error(s) — at/above --fail-on ${failOn}; the report is views-only, drop --only views to see them\n`,
    );
  }
  return gateFired ? EXIT.FINDINGS : EXIT.OK;
}

/** `snapshot` on a `--session` daemon's one session. */
export async function runSnapshotOnSession(
  session: BrowserSession,
  positionals: readonly string[],
  flags: FlagValues,
): Promise<number> {
  const resolved = resolveSnapshotTargets(positionals, flags);
  assertPageSessionsHonoured(
    resolved.targets.map((t) => t.page),
    flags,
  );
  return runSnapshot(shared(session, flags, resolved.targets), flags, resolved);
}

async function runSnapshot(
  sessions: PageSessions,
  flags: FlagValues,
  resolved: {
    targets: (Target & { page: ConfigPage })[];
    configPath?: string;
  },
): Promise<number> {
  // rules/device (and every other policy flag) already carry the config
  // `defaults` — run.ts merged them into `flags` before dispatch.
  const rules = parseRules(flags.rules);
  const { targets, configPath } = resolved;
  if (targets.some((t) => t.fileApproved)) {
    process.env.REAL_A11Y_MCP_ALLOW_FILE = "1";
  }
  const openOptions = parseOpenOptions(flags);
  // `--md` predates `--format` here and stays as an alias for `--format md`.
  // The validation (md conflict, sarif config, --only compatibility) is
  // performed by `validateSnapshot` before a browser session is created.
  const format = parseFormat(flags.format, SNAPSHOT_FORMATS);
  const effectiveFormat: SnapshotFormat =
    flags.md === true && flags.format === undefined ? "md" : format;
  const only = parseOnly(flags.only);
  const output =
    typeof flags.output === "string"
      ? flags.output
      : process.env.A11Y_SNAPSHOT_OUT;
  const quiet = flags.quiet === true;
  const failOn = parseFailOn(flags["fail-on"], "never");
  const baselinePath =
    typeof flags.baseline === "string" ? flags.baseline : undefined;
  const updateBaseline = flags["update-baseline"] === true;

  // An artifact is committed, uploaded and posted into PR comments, so field
  // values stay out of it unless this run asked (`--values` /
  // `defaults.values`) — and never under strict mode (ADR-0001).
  const { redactInput } = inputPolicy(flags);
  const values = flags.values === true && !redactInput;
  // Whether the captured trees carry `{…}` blocks, read back from each
  // projected snapshot rather than from the flag, so `meta.states` describes
  // the trees written: a run where no page opened wrote none, and records
  // none. `diff` reads it to tell a pair captured differently.
  let treesCarryStates = false;

  const snapshotPages: SnapshotPage[] = [];
  const ctx: CaptureContext = {
    sessions,
    flags,
    rules,
    values,
    redactInput,
    openOptions,
    quiet,
  };
  for (const [index, target] of targets.entries()) {
    const captured = await captureSnapshotPage(ctx, target, index === 0);
    if (captured.carriesStates) treesCarryStates = true;
    snapshotPages.push(captured.page);
  }

  // Identity collisions are fatal on every path, and this is the earliest point
  // all the pages exist. `buildArtifact` runs the same guard, but it is only
  // reached below the `--update-baseline` return — so without this the two
  // commands disagreed about whether one config was valid, and the one that
  // WRITES a file was the permissive one: it would blend two colliding pages
  // into a single baseline bucket and report nothing.
  assertDistinctPageIds(snapshotPages);

  const baselinePages = snapshotPages.map((p) => ({
    id: p.id,
    name: p.name,
    findings: p.findings,
    // A baselined finding for a check this capture skipped is carried, not
    // pruned or reported stale.
    ...(p.skipped ? { skipped: p.skipped } : {}),
  }));

  // --update-baseline writes the baseline, not the artifact, and stops.
  if (updateBaseline) {
    return writeUpdatedBaseline(snapshotPages, baselinePages, {
      baselinePath,
      output,
    });
  }

  if (baselinePath) {
    applyBaselineAndWarn(baselinePath, baselinePages, snapshotPages, quiet);
  }

  writeReport(
    output,
    renderSnapshotReport(snapshotPages, {
      effectiveFormat,
      only,
      failOn,
      configPath,
      rules,
      device: openOptions.device,
      values,
      treesCarryStates,
    }),
  );

  return snapshotExitCode(snapshotPages, failOn, only);
}

export const snapshotCommand: CommandFn = async (
  positionals,
  flags,
  seeded = new Set(),
) => {
  const resolved = validateSnapshot(positionals, flags);
  const sessions = byPageSession(resolved.targets, flags, seeded);
  try {
    return await runSnapshot(sessions, flags, resolved);
  } finally {
    await sessions.close();
  }
};
