/**
 * Dispatcher: command table lookup → parseArgs → lazy import → error mapping.
 * `--help`/`--version` resolve before command lookup (exit 0); the per-command
 * lazy import guarantees `--help`, `--version`, and future browser-free
 * commands never load mcp or playwright code.
 */

import { createRequire } from "node:module";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { SnapshotFormatError, sanitizeText } from "@real-a11y-dev/snapshot";

import {
  COMMANDS,
  isNativeCommand,
  parseMs,
  rootHelp,
  type FlagValue,
  type FlagValues,
} from "./args.js";
import { cdpDroppedDefaultsWarning } from "./cdp-warning.js";
import {
  configSource,
  describeConfigSource,
  droppedByCdp,
  mergeDefaults,
  resolveConfig,
} from "./config.js";
import { DaemonTransportError } from "./daemon/client.js";
import { ALLOWED_ENV_OVERRIDES } from "./daemon/env-allowlist.js";
import { ensureDaemonClient, defaultSessionName } from "./daemon/spawn.js";
import { CliError, EXIT, formatCliError } from "./exit.js";
import { readPlaywrightVersion } from "./playwright-resolve.js";

/**
 * `--root` scopes a read, and two kinds of native command don't take one.
 * `snapshot` is a record of its page list: each page is read at its own
 * `urls[].rootSelector`, else the config's `defaults.root`, and one `--root`
 * across the set would re-scope every page for one run, and with it the id
 * each finding's fingerprint and a committed baseline are keyed on. The act
 * commands (`interact`, `click`, `type`, `focus`) find their target and diff
 * the result on the whole page.
 *
 * The strict parser would answer `--root` there with "Unknown option", which
 * reads like a typo rather than a flag that belongs to other commands — so
 * name the reason and point at what does scope. Pre-parse, so it beats
 * parseArgs to the punch, and client-side, so a session daemon never sees it.
 */
function assertRootApplies(name: string, flagTokens: readonly string[]): void {
  if (!isNativeCommand(name) || COMMANDS[name]?.options.root !== undefined) {
    return;
  }
  if (!flagTokens.some((t) => t === "--root" || t.startsWith("--root=")))
    return;
  if (name === "snapshot") {
    throw new CliError(
      "snapshot reads each page at its own `urls[].rootSelector` — it can't apply one --root across the set.",
      'set "rootSelector" on the entries in `urls` that need a root (or `defaults.root` for all of them), or use `real-a11y audit --root` for a one-off scoped run',
    );
  }
  throw new CliError(
    `\`${name}\` acts on the whole page: --root scopes a read, and this command takes none.`,
    "drop --root. To pick between matches use --nth (nth=<n> in an interact step). The read commands (audit, inspect, tree, outline, list, tabs) take --root.",
  );
}

/**
 * `--exclude` on `snapshot`, refused the way `--root` is and for its reason:
 * the record is of a page list, and what a page leaves out is part of how that
 * page is captured. Typed for one run it would leave no trace in the config,
 * and the next capture would bring everything back as added.
 */
function assertExcludeApplies(
  name: string,
  flagTokens: readonly string[],
): void {
  if (name !== "snapshot") return;
  if (
    !flagTokens.some((t) => t === "--exclude" || t.startsWith("--exclude="))
  ) {
    return;
  }
  throw new CliError(
    "snapshot takes no --exclude: what each page leaves out comes from the config.",
    'set `defaults.exclude` for every page, or "exclude" on the entries in `urls` that need it, or use `real-a11y audit --exclude` for a one-off run',
  );
}

function readVersion(spec: string): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require(spec) as { version?: string };
    return pkg.version;
  } catch {
    return undefined;
  }
}

function versionLine(): string {
  const cli = readVersion("../package.json") ?? "unknown";
  // Same createRequire walk as loadPlaywright() — never a bare ESM import.
  const playwright = readPlaywrightVersion();
  return `real-a11y ${cli} (playwright ${playwright ?? "not installed"})\n`;
}

/** Throw unless a daemon for `sessionName` is running or starting. */
async function assertSessionRunning(sessionName: string): Promise<void> {
  const { listSessions } = await import("./daemon/spawn.js");
  const live = (await listSessions()).some(
    (s) => s.name === sessionName && s.status !== "stale",
  );
  if (live) return;
  throw new CliError(
    `no session "${sanitizeText(sessionName, { singleLine: true })}" is running, so no timeline is recording on it`,
    "a recording ends with its session (session stop, or --session-idle-timeout); start one with real-a11y timeline start <url> --session <name>",
  );
}

const DAEMON_ENTRY = fileURLToPath(new URL("daemon/entry.js", import.meta.url));

async function runWithDaemon(
  command: string,
  positionals: string[],
  flags: FlagValues,
  idleTimeoutMs: number,
): Promise<number> {
  // `runner.ts` eagerly loads the command modules, so only import it when we
  // already know we're going through the daemon.
  const { validateCommand } = await import("./daemon/runner.js");
  validateCommand(command, positionals, flags);

  const sessionName =
    typeof flags.session === "string" && flags.session !== ""
      ? flags.session
      : defaultSessionName();

  // `timeline stop` reads a recording a running session holds. With no such
  // session there is none to read, so say so rather than launch a browser
  // (and a daemon that idles for minutes) just to find that out.
  if (command === "timeline" && positionals[0] === "stop") {
    await assertSessionRunning(sessionName);
  }

  // The daemon can be mid-startup, can shut down from idleness, or can miss
  // a handshake deadline on a slow machine. Retry once for a safe retryable
  // failure: `ensureDaemonClient` transport/handshake errors, an explicit
  // `ESHUTDOWN` refusal from the daemon, or a `run` request that never connected.
  // `client.run` avoids `DaemonTransportError` once the socket has connected and
  // no data was received, because the command may already be executing.
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const client = await ensureDaemonClient(
        sessionName,
        DAEMON_ENTRY,
        idleTimeoutMs,
      );
      const { exitCode, stdout, stderr } = await client.run({
        session: sessionName,
        command,
        positionals,
        flags,
        cwd: process.cwd(),
        idleTimeoutMs,
        env: envSnapshot(),
      });
      if (stderr) process.stderr.write(stderr);
      if (stdout) process.stdout.write(stdout);
      return exitCode;
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && err instanceof DaemonTransportError) {
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function envSnapshot(): Record<string, string | undefined | null> {
  const snapshot: Record<string, string | undefined | null> = {};
  // Send every allowed variable explicitly, using `null` when the caller did
  // not set it, so the daemon clears inherited values instead of leaking them
  // between runs.
  for (const key of ALLOWED_ENV_OVERRIDES) {
    snapshot[key] = process.env[key] ?? null;
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (
      (key.startsWith("GITHUB_") || key.startsWith("PLAYWRIGHT_")) &&
      value !== undefined
    ) {
      snapshot[key] = value;
    }
  }
  // The daemon has no TTY, so when the caller does, fake it so reports keep
  // their color. Respect NO_COLOR/FORCE_COLOR if the user already set them.
  if (
    !process.env.NO_COLOR &&
    !process.env.FORCE_COLOR &&
    process.stdout.isTTY
  ) {
    snapshot.FORCE_COLOR = "1";
  }
  return snapshot;
}

function isParseArgsError(err: unknown): err is Error {
  return (
    err instanceof Error &&
    typeof (err as NodeJS.ErrnoException).code === "string" &&
    (err as NodeJS.ErrnoException).code!.startsWith("ERR_PARSE_ARGS")
  );
}

export async function run(argv: string[]): Promise<number> {
  if (argv.length === 0) {
    process.stderr.write(rootHelp());
    return EXIT.ERROR;
  }
  if (argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
    process.stdout.write(rootHelp());
    return EXIT.OK;
  }
  if (argv[0] === "--version" || argv[0] === "-V") {
    process.stdout.write(versionLine());
    return EXIT.OK;
  }

  const name = argv[0];
  const command = COMMANDS[name];
  if (!command) {
    process.stderr.write(
      `real-a11y: error: unknown command "${name}"\n\n${rootHelp()}`,
    );
    return EXIT.ERROR;
  }

  const rest = argv.slice(1);
  // Raw pre-scan (stopping at "--") catches --help even when the rest of the
  // line wouldn't parse; the post-parse check catches grouped shorts (-qh).
  const doubleDash = rest.indexOf("--");
  const flagTokens = doubleDash === -1 ? rest : rest.slice(0, doubleDash);
  if (flagTokens.includes("--help") || flagTokens.includes("-h")) {
    process.stdout.write(command.help);
    return EXIT.OK;
  }

  const verbose = flagTokens.includes("--verbose");
  try {
    assertRootApplies(name, flagTokens);
    assertExcludeApplies(name, flagTokens);
    const { values, positionals } = parseArgs({
      args: rest,
      options: command.options,
      allowPositionals: true,
      strict: true,
    });
    if ((values as FlagValues).help === true) {
      process.stdout.write(command.help);
      return EXIT.OK;
    }
    // Seed unset flags from a11y.config.json's `defaults` (browser-free; runs
    // only after the --help/--version short-circuits above). An explicit flag
    // already parsed into `values` wins; the config value fills the gap and is
    // validated by the command's own parser downstream. Scoped to this
    // command's declared flags so a default can't reach a flag it would reject.
    // Say where the config came from before anything depends on it. Printed
    // here rather than inside `resolveConfig` because that runs twice per
    // command (defaults merge, then the page list) and the memo only covers the
    // found case — so emitting it there would double the line for exactly the
    // run where it says "none found".
    //
    // A direct write, not `progress()`, so `-q` does not silence it. That is
    // the existing split, not a new one: `-q` suppresses PROGRESS (the per-page
    // `auditing …` and its timing), while a `--verbose` diagnostic describing
    // what the run is using survives it — same as the resolved Chrome binary
    // (`session.ts`) and the browser cache directory (`chrome-install.ts`).
    // `-q --verbose` is a deliberate pair: drop the narration, keep the facts.
    if (verbose) {
      process.stderr.write(`${describeConfigSource(configSource(values))}\n`);
    }
    const resolved = resolveConfig(values);
    if (resolved && values["no-config"] !== true) {
      // Pin the config file path to the caller's cwd so the daemon (which may be
      // running from a different directory) auto-discovers the same config.
      values.config = resolved.path;
    } else if (values["no-config"] !== true) {
      // No config was found in the caller's cwd. Explicitly disable
      // auto-discovery inside the daemon so a long-lived session cannot be made
      // to load a config from a different working directory.
      values["no-config"] = true;
    }
    let seededFromConfig: ReadonlySet<string> = new Set();
    if (resolved) {
      const declared = new Set(Object.keys(command.options));
      for (const excluded of command.excludeDefaults ?? []) {
        declared.delete(excluded);
      }
      seededFromConfig = mergeDefaults(values, resolved.config, declared);
      // `--cdp` keeps the config's emulation and session defaults out of the
      // run (seeding them would trip the guard against combining them). That
      // was right for its first use — your own Chrome, already signed in, with
      // its own window — but silent: against a browser that isn't signed in (a
      // fresh remote one), a config that says "logged in, on a phone" audits
      // the logged-out desktop page and exits 0. Say what was dropped — a
      // direct write, like the warnings below, so `-q` doesn't silence it.
      const dropped = droppedByCdp(values, resolved.config, declared);
      if (dropped.length > 0) {
        process.stderr.write(
          cdpDroppedDefaultsWarning(dropped, basename(resolved.path)),
        );
      }
      // `defaults.root` needs no note here: it seeds `--root` on the commands
      // that declare it, like every other default, and `audit` and `snapshot`
      // read it per page (`resolvePageList`). The act commands declare no
      // `--root`, so it never reaches them.
    }
    const idleTimeoutValue = values["session-idle-timeout"] as FlagValue;
    if (
      values.session === undefined &&
      idleTimeoutValue !== undefined &&
      !seededFromConfig.has("session-idle-timeout")
    ) {
      process.stderr.write(
        "real-a11y: warning: --session-idle-timeout has no effect without --session\n",
      );
    }

    if (values.session !== undefined) {
      const { resolveCommandTargets } = await import("./daemon/runner.js");
      let daemonTargets: { length: number } | undefined;
      let daemonErr: unknown;
      try {
        daemonTargets = resolveCommandTargets(
          name,
          positionals,
          values as FlagValues,
        );
      } catch (err) {
        daemonErr = err;
      }
      // Only parse the idle timeout when the command is actually going through
      // a daemon session, so a config typo does not break unrelated commands.
      const parsedIdleTimeoutMs =
        idleTimeoutValue !== undefined
          ? (parseMs("--session-idle-timeout", idleTimeoutValue, {
              fallback: 900_000,
              max: 3_600_000,
              min: 1,
            }) ?? 900_000)
          : 900_000;
      const sessionExplicit = !seededFromConfig.has("session");
      // `timeline` always runs on a session, a config-seeded one included:
      // `stop` names no page, so it has no target to qualify it, and the
      // one-shot path could only refuse it.
      const daemonSupported =
        (daemonTargets !== undefined && daemonTargets.length > 0) ||
        name === "timeline";
      if (daemonSupported || sessionExplicit) {
        if (daemonErr) throw daemonErr;
        return await runWithDaemon(
          name,
          positionals,
          values as FlagValues,
          parsedIdleTimeoutMs,
        );
      }
      // `defaults.session` in config does not force unsupported commands through
      // the daemon; fall through to the one-shot path.
    }
    const fn = await command.load();
    return await fn(positionals, values as FlagValues, seededFromConfig);
  } catch (err) {
    if (err instanceof CliError || err instanceof SnapshotFormatError) {
      process.stderr.write(`${formatCliError(err)}\n`);
      return err instanceof CliError
        ? (err.exitCode ?? EXIT.ERROR)
        : EXIT.ERROR;
    }
    if (isParseArgsError(err)) {
      process.stderr.write(
        `real-a11y: error: ${err.message}\n  hint: run 'real-a11y ${name} --help' for usage\n`,
      );
      return EXIT.ERROR;
    }
    const detail =
      err instanceof Error
        ? verbose
          ? (err.stack ?? err.message)
          : err.message
        : String(err);
    process.stderr.write(
      `real-a11y: error: unexpected failure — ${detail}\n` +
        (verbose ? "" : "  hint: re-run with --verbose for the stack trace\n"),
    );
    return EXIT.ERROR;
  }
}
