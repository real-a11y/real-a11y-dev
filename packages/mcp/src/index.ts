#!/usr/bin/env node
/**
 * Real A11y MCP server — stdio entry point.
 *
 * Wire into an MCP client config (launched from an arbitrary cwd, so use the
 * package-name form, not the bare bin):
 *
 *   {
 *     "mcpServers": {
 *       "real-a11y": { "command": "npx", "args": ["-y", "@real-a11y-dev/mcp"] }
 *     }
 *   }
 *
 * Environment:
 *   REAL_A11Y_MCP_CDP             Attach to a running Chrome over CDP (e.g. http://localhost:9222)
 *   REAL_A11Y_MCP_HEADFUL        Set to "1" to launch a visible browser instead of headless
 *   REAL_A11Y_MCP_ALLOW_FILE     Set to "1" to permit auditing file:// URLs (off by default)
 *   REAL_A11Y_MCP_STORAGE_STATE  Path to a Playwright storage-state JSON — audit pages
 *                                behind a login as that session (create it out-of-band, e.g.
 *                                `real-a11y login`; never a tool parameter)
 *   REAL_A11Y_MCP_INIT_SCRIPT    Path to a JavaScript file run in every page the server opens,
 *                                before the page's own scripts, on each load (e.g. to set the
 *                                sessionStorage a dev-only layer reads). Operator-set, never a
 *                                tool parameter. A missing or unparsable file refuses to start.
 *   REAL_A11Y_MCP_ALLOWED_ORIGINS  Comma-separated origins extraction is restricted to when a
 *                                storage state is loaded (origin pinning). Strongly recommended
 *                                with STORAGE_STATE so a redirect can't audit an unintended site.
 *   REAL_A11Y_CHROME_PATH        Launch this Chrome binary instead of Playwright's bundled
 *                                Chromium (e.g. a system Chrome). Ignored under CDP. A bad path
 *                                refuses to start rather than silently falling back.
 *   REAL_A11Y_BROWSERS_DIR       Cache directory `real-a11y install` downloaded Chrome for
 *                                Testing into, if not the platform default: on Linux
 *                                $XDG_CACHE_HOME/real-a11y (else ~/.cache/real-a11y), on macOS
 *                                ~/Library/Caches/real-a11y, on Windows %LOCALAPPDATA%\\real-a11y
 *                                (else ~\\AppData\\Local\\real-a11y).
 *   REAL_A11Y_MCP_MAX_SESSIONS   Cap on concurrently live named sessions (default 4) so an
 *                                agent typo in `session` can't accumulate browsers.
 *   REAL_A11Y_MCP_SESSION_IDLE_TIMEOUT_MS
 *                                Idle ms before all sessions close (default 900000 = 15 min;
 *                                0 disables; capped at 1 hour). The server stays up — the next
 *                                tool call relaunches, and saved findings checkpoints survive.
 *   REAL_A11Y_REDACT_INPUT       Set to "1" for the strict mode: no field value and no
 *                                rich-text editor content in any result. By default a field
 *                                shows what it holds (a password or payment field reads
 *                                "[redacted]"), the way a screen reader announces it.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import {
  BrowserSession,
  readInitScript,
  resolveChromeExecutable,
} from "@real-a11y-dev/browser";

import {
  assertValidStorageState,
  envFlag,
  envInt,
  parseAllowedOrigins,
} from "./config.js";
import { buildServer, McpSessionManager } from "./server.js";

async function main(): Promise<void> {
  const storageState = process.env.REAL_A11Y_MCP_STORAGE_STATE;
  if (storageState) assertValidStorageState(storageState);
  const allowedOrigins = parseAllowedOrigins(
    process.env.REAL_A11Y_MCP_ALLOWED_ORIGINS,
  );
  // Script the operator chose to run in every page, read once at startup.
  // Like storageState, an env setting and never a tool parameter: an agent
  // that could pass one could run any script in a page it audits, signed-in
  // pages included. A missing or unparsable file refuses to start rather than
  // audit pages in a state the operator didn't ask for.
  const initScriptPath = process.env.REAL_A11Y_MCP_INIT_SCRIPT;
  const initScripts = initScriptPath
    ? [
        readInitScript(
          initScriptPath,
          `REAL_A11Y_MCP_INIT_SCRIPT (${initScriptPath})`,
        ),
      ]
    : [];

  const cdpEndpoint = process.env.REAL_A11Y_MCP_CDP;
  const headful = process.env.REAL_A11Y_MCP_HEADFUL === "1";
  // Strict mode (ADR-0001's `redactInput`). Parsed strictly: a value that
  // doesn't say on or off refuses to start rather than guess "off".
  const redactInput = envFlag(
    "REAL_A11Y_REDACT_INPUT",
    process.env.REAL_A11Y_REDACT_INPUT,
  );
  // CDP mode reuses a running browser — there's no binary for us to pick. A
  // bad REAL_A11Y_CHROME_PATH throws here and refuses to start (below), same
  // philosophy as an invalid REAL_A11Y_MCP_STORAGE_STATE above: silently
  // falling back to a different browser than the operator configured would
  // be worse than refusing to start.
  const chrome = cdpEndpoint ? undefined : resolveChromeExecutable();

  // Every named session is built from the SAME env-derived config — the
  // `session` tool parameter selects a page context, never credentials or a
  // different browser. Sessions launch lazily on first use.
  const manager = new McpSessionManager({
    createSession: () =>
      new BrowserSession({
        cdpEndpoint,
        // Ignored when `cdpEndpoint` is set: `connectOverCDP` reuses the running
        // browser, window state and all. `open_page` reports that case separately
        // rather than repeating a launch flag that had no say in it.
        headless: !headful,
        // Auth material is env-configured, never a tool parameter — session tokens
        // never enter the agent's context. The constructor rejects storageState +
        // cdpEndpoint together (a CDP connection carries its own session).
        ...(storageState ? { storageState } : {}),
        ...(initScripts.length ? { initScripts } : {}),
        ...(allowedOrigins.length ? { allowedOrigins } : {}),
        ...(chrome ? { executablePath: chrome.executablePath } : {}),
      }),
    maxSessions: envInt(
      "REAL_A11Y_MCP_MAX_SESSIONS",
      process.env.REAL_A11Y_MCP_MAX_SESSIONS,
      4,
    ),
    idleTimeoutMs: envInt(
      "REAL_A11Y_MCP_SESSION_IDLE_TIMEOUT_MS",
      process.env.REAL_A11Y_MCP_SESSION_IDLE_TIMEOUT_MS,
      900_000,
    ),
  });
  const server = buildServer(manager, {
    authenticated: Boolean(storageState),
    headful,
    cdpAttached: Boolean(cdpEndpoint),
    redactInput,
  });

  // Tear down every session exactly once on any shutdown signal. The SDK's
  // stdio transport doesn't reliably fire onclose on stdin EOF, so wire every
  // path.
  let shuttingDown = false;
  const shutdown = async (code: number): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    // shutdown(), not stopAll(): this is process exit, so refuse new work and
    // release the registry's idle timer, not just close today's sessions.
    await manager.shutdown().catch(() => {});
    await server.close().catch(() => {});
    process.exit(code);
  };
  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));
  process.stdin.on("end", () => void shutdown(0));
  process.stdin.on("close", () => void shutdown(0));
  server.server.onclose = () => void shutdown(0);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  writeBanner({
    chrome,
    redactInput,
    initScriptPath,
    storageState,
    allowedOrigins,
  });
}

/** The operator-facing startup lines, on stderr (stdout is the protocol). */
function writeBanner({
  chrome,
  redactInput,
  initScriptPath,
  storageState,
  allowedOrigins,
}: {
  chrome: ReturnType<typeof resolveChromeExecutable>;
  redactInput: boolean;
  initScriptPath: string | undefined;
  storageState: string | undefined;
  allowedOrigins: readonly string[];
}): void {
  // stdout is the protocol channel — log to stderr only.
  process.stderr.write("real-a11y MCP server running on stdio\n");
  if (chrome) {
    process.stderr.write(
      `  browser: ${chrome.executablePath} (${chrome.source})\n`,
    );
  }
  if (redactInput) {
    process.stderr.write(
      "  strict mode (REAL_A11Y_REDACT_INPUT): field values and rich-text editor content are withheld from every result\n",
    );
  }
  if (initScriptPath) {
    process.stderr.write(
      `  init script: ${initScriptPath} runs in every page before its own scripts\n`,
    );
  }
  if (storageState) {
    // Operator-facing: confirm the session is armed. The path is fine to log;
    // the file's contents (tokens) never are.
    process.stderr.write(
      `  authenticated session: storage state loaded from ${storageState}\n`,
    );
    process.stderr.write(
      allowedOrigins.length
        ? `  audit origins restricted to: ${allowedOrigins.join(", ")}\n`
        : `  warning: no REAL_A11Y_MCP_ALLOWED_ORIGINS set — audits aren't origin-pinned; a redirect could audit another site with this session.\n`,
    );
  }
}

main().catch((err) => {
  process.stderr.write(
    `real-a11y MCP server failed to start: ${String(err)}\n`,
  );
  process.exit(1);
});
