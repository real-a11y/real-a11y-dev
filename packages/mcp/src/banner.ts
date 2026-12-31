/**
 * The operator-facing startup lines, on stderr (stdout is the protocol). An
 * editor's MCP log is the one place an operator sees how the server was set
 * up, so the browser and the audit origins are named on every start, not only
 * when something non-default is in play: a misspelled
 * `REAL_A11Y_MCP_ALLOWED_ORIGINS` reads `any`, and a fallback to Playwright's
 * Chromium reads as one.
 */

import type {
  browserLine as BrowserLineFn,
  resolveChromeExecutable,
} from "@real-a11y-dev/browser";

import { PLAYWRIGHT_MISSING_HINT } from "./tool-output.js";

type ResolvedChrome = ReturnType<typeof resolveChromeExecutable>;

/** What the `browser:` line is worked out from, with its lookups injected. */
export interface BrowserFacts {
  cdpEndpoint: string | undefined;
  chrome: ResolvedChrome;
  headful: boolean;
  browserLine: typeof BrowserLineFn;
  playwrightVersion: () => string | undefined;
  chromeCacheDir: () => string;
  playwrightChromiumPath: () => Promise<string>;
}

/**
 * The `browser:` line, the same wording as the CLI's `--verbose` one. Without
 * Playwright no browser launches or attaches at all, so the line says that
 * first, whatever else is configured. A diagnostic, so it never throws: a
 * path lookup that fails prints "path unknown".
 */
export async function describeBrowser(facts: BrowserFacts): Promise<string> {
  const version = facts.playwrightVersion();
  if (!version) return `browser: none. ${PLAYWRIGHT_MISSING_HINT}\n`;
  if (facts.cdpEndpoint) {
    // Never the endpoint itself: a CDP URL can carry credentials.
    return facts.browserLine({ kind: "cdp" }, { cdp: "REAL_A11Y_MCP_CDP" });
  }
  if (facts.chrome) {
    return facts.browserLine({ kind: "chosen", chrome: facts.chrome });
  }
  const executablePath = facts.headful
    ? await facts.playwrightChromiumPath().catch(() => undefined)
    : undefined;
  return facts.browserLine({
    kind: "playwright",
    headless: !facts.headful,
    ...(executablePath ? { executablePath } : {}),
    playwrightVersion: version,
    cacheDir: facts.chromeCacheDir(),
  });
}

export interface BannerFacts {
  /** The {@link describeBrowser} line. */
  browser: string;
  redactInput: boolean;
  initScriptPath: string | undefined;
  storageState: string | undefined;
  allowedOrigins: readonly string[];
}

/** Every startup line, in order, each newline-terminated. */
export function bannerText(facts: BannerFacts): string {
  const lines = [
    "real-a11y MCP server running on stdio\n",
    `  ${facts.browser}`,
  ];
  if (facts.redactInput) {
    lines.push(
      "  strict mode (REAL_A11Y_REDACT_INPUT): field values and rich-text editor content are withheld from every result\n",
    );
  }
  if (facts.initScriptPath) {
    lines.push(
      `  init script: ${facts.initScriptPath} runs in every page before its own scripts\n`,
    );
  }
  if (facts.storageState) {
    // Operator-facing: confirm the session is armed. The path is fine to log;
    // the file's contents (tokens) never are.
    lines.push(
      `  authenticated session: storage state loaded from ${facts.storageState}\n`,
    );
  }
  // The pin applies with or without a storage state, so it is always named.
  lines.push(
    facts.allowedOrigins.length
      ? `  audit origins: ${facts.allowedOrigins.join(", ")}\n`
      : "  audit origins: any (REAL_A11Y_MCP_ALLOWED_ORIGINS not set)\n",
  );
  if (facts.storageState && !facts.allowedOrigins.length) {
    lines.push(
      "  warning: no REAL_A11Y_MCP_ALLOWED_ORIGINS set — audits aren't origin-pinned; a redirect could audit another site with this session.\n",
    );
  }
  return lines.join("");
}
