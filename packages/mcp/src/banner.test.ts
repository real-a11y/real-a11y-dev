import { browserLine } from "@real-a11y-dev/browser";
import { describe, expect, it } from "vitest";

import { bannerText, describeBrowser, type BrowserFacts } from "./banner.js";

function facts(over: Partial<BrowserFacts> = {}): BrowserFacts {
  return {
    cdpEndpoint: undefined,
    chrome: undefined,
    headful: false,
    browserLine,
    playwrightVersion: () => "1.66.1",
    chromeCacheDir: () => "/cache/real-a11y",
    playwrightChromiumPath: async () => "/pw/chromium-1260/chrome",
    ...over,
  };
}

describe("describeBrowser — the banner names the browser on every path", () => {
  it("names Playwright's headless shell when nothing is installed", async () => {
    expect(await describeBrowser(facts())).toBe(
      "browser: Playwright 1.66.1's own Chromium headless shell (no real-a11y install in /cache/real-a11y)\n",
    );
  });

  it("names the path Playwright expects when headful", async () => {
    expect(await describeBrowser(facts({ headful: true }))).toBe(
      "browser: /pw/chromium-1260/chrome (Playwright 1.66.1's own Chromium; no real-a11y install in /cache/real-a11y)\n",
    );
  });

  it("says the path is unknown, rather than failing, when Playwright can't name one", async () => {
    const line = await describeBrowser(
      facts({
        headful: true,
        playwrightChromiumPath: () => Promise.reject(new Error("boom")),
      }),
    );
    expect(line).toBe(
      "browser: Playwright 1.66.1's own Chromium, path unknown (no real-a11y install in /cache/real-a11y)\n",
    );
  });

  it("names a chosen binary and where it came from", async () => {
    expect(
      await describeBrowser(
        facts({ chrome: { executablePath: "/usr/bin/chrome", source: "env" } }),
      ),
    ).toBe("browser: /usr/bin/chrome (from REAL_A11Y_CHROME_PATH)\n");
    expect(
      await describeBrowser(
        facts({
          chrome: { executablePath: "/cft/chrome", source: "installed" },
        }),
      ),
    ).toBe(
      "browser: /cft/chrome (Chrome for Testing, from real-a11y install)\n",
    );
  });

  it("says it attached over REAL_A11Y_MCP_CDP, and never prints the endpoint", async () => {
    const line = await describeBrowser(
      facts({
        cdpEndpoint: "wss://user:secret@remote.example/devtools?token=t",
      }),
    );
    expect(line).toBe(
      "browser: the one already running, attached over REAL_A11Y_MCP_CDP (no binary chosen)\n",
    );
    expect(line).not.toMatch(/secret|token|remote\.example/);
  });

  it("says no browser can run when Playwright isn't installed, whatever else is set", async () => {
    for (const over of [
      {},
      { cdpEndpoint: "http://localhost:9222" },
      {
        chrome: { executablePath: "/usr/bin/chrome", source: "env" as const },
      },
    ]) {
      const line = await describeBrowser(
        facts({ ...over, playwrightVersion: () => undefined }),
      );
      expect(line).toMatch(
        /^browser: none\. Playwright isn't installed beside the server\. /,
      );
    }
  });
});

const BROWSER =
  "browser: Playwright 1.66.1's own Chromium headless shell (no real-a11y install in /cache)\n";

function banner(over: Partial<Parameters<typeof bannerText>[0]> = {}): string {
  return bannerText({
    browser: BROWSER,
    redactInput: false,
    initScriptPath: undefined,
    storageState: undefined,
    allowedOrigins: [],
    ...over,
  });
}

describe("bannerText — the audit origins are named on every start", () => {
  it("names the pin when one is set, with no storage state", () => {
    expect(banner({ allowedOrigins: ["http://127.0.0.1:4542"] })).toBe(
      [
        "real-a11y MCP server running on stdio\n",
        `  ${BROWSER}`,
        "  audit origins: http://127.0.0.1:4542\n",
      ].join(""),
    );
  });

  it("says any origin is audited when no pin is set, so a misspelled variable shows", () => {
    expect(banner()).toBe(
      [
        "real-a11y MCP server running on stdio\n",
        `  ${BROWSER}`,
        "  audit origins: any (REAL_A11Y_MCP_ALLOWED_ORIGINS not set)\n",
      ].join(""),
    );
  });

  it("prints the pin once beside a storage state", () => {
    const text = banner({
      storageState: "/auth.json",
      allowedOrigins: ["https://app.example.com", "https://sso.example.com"],
    });
    expect(text).toBe(
      [
        "real-a11y MCP server running on stdio\n",
        `  ${BROWSER}`,
        "  authenticated session: storage state loaded from /auth.json\n",
        "  audit origins: https://app.example.com, https://sso.example.com\n",
      ].join(""),
    );
  });

  it("keeps the no-pin warning beside a storage state", () => {
    expect(banner({ storageState: "/auth.json" })).toBe(
      [
        "real-a11y MCP server running on stdio\n",
        `  ${BROWSER}`,
        "  authenticated session: storage state loaded from /auth.json\n",
        "  audit origins: any (REAL_A11Y_MCP_ALLOWED_ORIGINS not set)\n",
        "  warning: no REAL_A11Y_MCP_ALLOWED_ORIGINS set — audits aren't origin-pinned; a redirect could audit another site with this session.\n",
      ].join(""),
    );
  });

  it("keeps the strict-mode and init-script lines between the browser and the session", () => {
    expect(
      banner({ redactInput: true, initScriptPath: "/init.js" })
        .split("\n")
        .map((line) => line.trim().split(/[ :(]/)[0]),
    ).toEqual(["real-a11y", "browser", "strict", "init", "audit", ""]);
  });
});
