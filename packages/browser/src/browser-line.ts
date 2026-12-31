/**
 * The one line that names the browser a session runs, shared by the CLI's
 * `--verbose` output and the MCP server's startup banner, so the two surfaces
 * word the same choice the same way.
 */

import type { ResolvedChromeExecutable } from "./chrome.js";

/** What a session will run: its own choice, Playwright's fallback, or CDP. */
export type BrowserChoice =
  | { kind: "cdp" }
  | { kind: "chosen"; chrome: ResolvedChromeExecutable }
  | {
      kind: "playwright";
      /** Headful only: Playwright's full Chromium, if it named one. */
      executablePath?: string;
      headless: boolean;
      playwrightVersion: string;
      cacheDir: string;
    };

/** How each surface spells the settings the line names. */
export interface BrowserLineLabels {
  /** The setting that attached over CDP, e.g. `--cdp` or `REAL_A11Y_MCP_CDP`. */
  cdp: string;
}

/** Only `installed` is known to be Chrome for Testing: the overrides take any Chromium. */
const CHROME_SOURCE_LABEL: Record<ResolvedChromeExecutable["source"], string> =
  {
    flag: "from --chrome-path",
    env: "from REAL_A11Y_CHROME_PATH",
    installed: "Chrome for Testing, from real-a11y install",
  };

/**
 * The `browser:` line, newline-terminated: a binary from `--chrome-path`,
 * `REAL_A11Y_CHROME_PATH` or `real-a11y install`, Playwright's own Chromium
 * when none of those gave one, and none at all over CDP. Same
 * `<what>: <value> (<where from>)` shape as the CLI's `config:` line.
 *
 * Over CDP it names no endpoint: one can carry credentials.
 *
 * Headless, Playwright launches its separate headless shell, whose path it
 * doesn't expose: the line names the Playwright version, which pins that
 * shell's revision, rather than a path that isn't the one launched.
 */
export function browserLine(
  choice: BrowserChoice,
  labels: BrowserLineLabels = { cdp: "--cdp" },
): string {
  switch (choice.kind) {
    case "cdp":
      return `browser: the one already running, attached over ${labels.cdp} (no binary chosen)\n`;
    case "playwright": {
      const own = `Playwright ${choice.playwrightVersion}'s own Chromium`;
      const where = `no real-a11y install in ${choice.cacheDir}`;
      if (choice.headless) return `browser: ${own} headless shell (${where})\n`;
      if (!choice.executablePath) {
        return `browser: ${own}, path unknown (${where})\n`;
      }
      return `browser: ${choice.executablePath} (${own}; ${where})\n`;
    }
    case "chosen":
      return `browser: ${choice.chrome.executablePath} (${CHROME_SOURCE_LABEL[choice.chrome.source]})\n`;
  }
}
