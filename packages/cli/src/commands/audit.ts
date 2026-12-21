/**
 * `real-a11y audit <url...>` — the flagship: findings grouped by rule, exit 1
 * on errors by default. Multi-page runs share one session per storage state
 * (`page-sessions.ts`); a failed page becomes an `error` entry (exit 2) while
 * the others still report.
 *
 * Audits Chromium's own accessibility tree: whole-document (so nothing scopes
 * it), and it reaches structure no in-page walk does — a `<video controls>`'s
 * user-agent-shadow media controls among it. Findings carry locators, so the
 * reach costs nothing in actionability.
 */

import {
  fingerprintFindings,
  redactUrl,
  withSkipped,
} from "@real-a11y-dev/snapshot";

import {
  inputPolicy,
  parseFailOn,
  parseFormat,
  parseOpenOptions,
  parseRules,
  type CommandFn,
  type FlagValues,
} from "../args.js";
import { type ConfigPage } from "../config.js";
import { excludeField, excludeOf } from "../exclude.js";
import { CliError, EXIT, exceedsThreshold, formatCliError } from "../exit.js";
import { progress, writeReport } from "../output.js";
import {
  appendStepSummary,
  emitAnnotations,
  shouldAnnotate,
} from "../render/annotations.js";
import { colorEnabled } from "../render/color.js";
import { renderJson, type PageReport } from "../render/json.js";
import { renderPretty } from "../render/pretty.js";
import { nativeSnapshot, openPage } from "../session.js";

import {
  assertPageStorageStatesHonoured,
  ensurePageOpen,
  outputOf,
  pageIdentityOf,
  inspectTip,
  pageRootFrom,
  pageRootOf,
  resolveAuditTargets,
  rootField,
  type Target,
} from "./common.js";
import {
  byStorageState,
  shared,
  type PageSession,
  type PageSessions,
} from "./page-sessions.js";

/**
 * Open one audit target and return the URL the browser landed on. The first
 * target may reuse the page the session already shows; every later one is
 * navigated fresh. Both are held to the `allowedOrigins` of the session the
 * page is read in: every origin of the pages that share it, plus
 * `--audit-origin`.
 */
async function openAuditTarget(
  pageSession: PageSession,
  target: Target,
  flags: FlagValues,
  opts: { reuseCurrentPage: boolean },
): Promise<string> {
  const { session, allowedOrigins, authenticated } = pageSession;
  if (opts.reuseCurrentPage) {
    const { url } = await ensurePageOpen(session, target, flags, pageSession);
    return url;
  }
  const openOptions = parseOpenOptions(flags);
  openOptions.allowedOrigins = allowedOrigins;
  const { url } = await openPage(
    session,
    target.url,
    openOptions,
    target.fileApproved,
    authenticated,
  );
  return url;
}

/** `audit` on a `--session` daemon's one session. */
export async function runAuditOnSession(
  session: import("@real-a11y-dev/browser").BrowserSession,
  positionals: string[],
  flags: FlagValues,
): Promise<number> {
  const targets = resolveAuditTargets(positionals, flags);
  assertPageStorageStatesHonoured(
    targets.map((t) => t.page),
    flags,
  );
  return runAudit(shared(session, flags, targets), targets, flags);
}

async function runAudit(
  sessions: PageSessions,
  targets: (Target & { page: ConfigPage })[],
  flags: FlagValues,
): Promise<number> {
  const rules = parseRules(flags.rules);
  const failOn = parseFailOn(flags["fail-on"], "error");
  const format = parseFormat(flags.format, ["pretty", "json"] as const);
  const output = outputOf(flags);
  const quiet = flags.quiet === true;

  const pages: PageReport[] = [];
  let isFirstAuditTarget = true;
  for (const target of targets) {
    progress(`auditing ${target.name} …`, { quiet });
    const started = Date.now();
    // A typed `--root`, else the route's own `rootSelector`, else the whole
    // document — see `pageRootOf`.
    const root = pageRootOf(target.page, flags);
    // Outside the `try`: a browser that won't launch fails the run, as it
    // always has, rather than becoming one page's error entry.
    const pageSession = await sessions.sessionFor(target);
    try {
      // Only the first target in an audit run benefits from session reuse; later
      // targets must be freshly navigated so redirects or duplicate URLs do not
      // inherit a previous entry's DOM state. Flip the flag before opening so a
      // failed first target does not let the second one silently reuse stale DOM.
      const reuseCurrentPage = isFirstAuditTarget;
      isFirstAuditTarget = false;
      const finalUrl = await openAuditTarget(pageSession, target, flags, {
        reuseCurrentPage,
      });
      // Findings print names, never values; strict mode still withholds a
      // name computed from what was typed into an editor.
      const snapshot = await nativeSnapshot(pageSession.session, {
        ...(rules ? { rules } : {}),
        redactInput: inputPolicy(flags).redactInput,
        root,
        rootFrom: pageRootFrom(target.page, flags),
        exclude: excludeOf(flags, target.page),
      });
      // Fingerprint under the page's IDENTITY, through the one shared
      // derivation — keyed on the label instead, a finding carried a different
      // "stable" id per command, and derived here rather than in
      // `pageIdentityOf` it drifted again the moment `audit` reached for the
      // landed url while `snapshot` used the requested one.
      //
      // The displayed `url` stays the LANDED address (`finalUrl`): that is
      // where these findings actually came from. Only the identity keys on the
      // requested one — see `pageIdentityOf` for why the two differ.
      //
      // Scoped by the root, as the snapshot path is: two entries differing
      // only by root are read at different elements and hold different
      // findings, and a finding inside `main` carries the id `snapshot` gives
      // it for a route whose `rootSelector` is `main`. By the root the read
      // was cut at (`snapshot.root`), which is `body` for a selector that
      // named the document's own `<body>` or `<html>`.
      pages.push({
        name: target.name,
        url: redactUrl(finalUrl),
        ...rootField(snapshot.root),
        ...excludeField(snapshot.exclude),
        findings: fingerprintFindings(
          pageIdentityOf(target, target.page, snapshot.root),
          snapshot.findings,
        ),
        ...withSkipped(snapshot.skipped),
      });
      if (flags.verbose === true) {
        progress(`  done in ${Date.now() - started}ms`, { quiet });
      }
    } catch (err) {
      if (!(err instanceof CliError)) throw err;
      // The report entry keeps multi-page context; the stderr line keeps
      // the error-catalog contract (errors are visible on stderr).
      process.stderr.write(`${formatCliError(err)}\n`);
      pages.push({
        name: target.name,
        // The target we tried to open — the success path reports the URL the
        // browser landed on, which doesn't exist here. Not `target.name`:
        // that's a display label for a named config entry, so this field
        // would stop being a URL for exactly the routes that have one.
        url: redactUrl(target.url),
        ...rootField(root),
        findings: [],
        error: err.hint ? `${err.message} (${err.hint})` : err.message,
      });
    }
  }

  const content =
    format === "json"
      ? renderJson("audit", pages)
      : renderPretty(pages, { color: output === undefined && colorEnabled() });
  writeReport(output, content);

  if (shouldAnnotate(flags)) {
    emitAnnotations(pages);
    appendStepSummary("audit", pages);
  }
  if (format === "pretty" && !quiet && process.stdout.isTTY) {
    // One page per target, so the first page is the first target's.
    process.stderr.write(`${inspectTip(targets[0].url, pages[0])}\n`);
  }

  if (pages.some((p) => p.error)) return EXIT.ERROR;
  const findings = pages.flatMap((p) => p.findings);
  return exceedsThreshold(findings, failOn) ? EXIT.FINDINGS : EXIT.OK;
}

export function validateAudit(
  positionals: readonly string[],
  flags: FlagValues,
): (Target & { page: ConfigPage })[] {
  const targets = resolveAuditTargets(positionals, flags);
  assertPageStorageStatesHonoured(
    targets.map((t) => t.page),
    flags,
  );
  parseRules(flags.rules);
  parseFailOn(flags["fail-on"], "error");
  parseFormat(flags.format, ["pretty", "json"] as const);
  parseOpenOptions(flags);
  outputOf(flags);
  return targets;
}

export const auditCommand: CommandFn = async (
  positionals,
  flags,
  seeded = new Set(),
) => {
  const targets = validateAudit(positionals, flags);
  const sessions = byStorageState(targets, flags, seeded);
  try {
    return await runAudit(sessions, targets, flags);
  } finally {
    await sessions.close();
  }
};
