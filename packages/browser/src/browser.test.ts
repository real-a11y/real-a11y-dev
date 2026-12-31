import { afterEach, describe, expect, it } from "vitest";

import { assertOpenableUrl, BrowserSession } from "./browser.js";

describe("assertOpenableUrl", () => {
  const original = process.env.REAL_A11Y_MCP_ALLOW_FILE;
  afterEach(() => {
    if (original === undefined) delete process.env.REAL_A11Y_MCP_ALLOW_FILE;
    else process.env.REAL_A11Y_MCP_ALLOW_FILE = original;
  });

  it("allows http, https, and data URLs", () => {
    expect(() => assertOpenableUrl("https://example.com/")).not.toThrow();
    expect(() => assertOpenableUrl("http://example.com/")).not.toThrow();
    expect(() => assertOpenableUrl("data:text/html,<h1>hi</h1>")).not.toThrow();
  });

  it("refuses file:// by default and points at the opt-in flag", () => {
    delete process.env.REAL_A11Y_MCP_ALLOW_FILE;
    expect(() => assertOpenableUrl("file:///etc/passwd")).toThrow(
      /REAL_A11Y_MCP_ALLOW_FILE/,
    );
  });

  it("permits file:// only when REAL_A11Y_MCP_ALLOW_FILE=1", () => {
    process.env.REAL_A11Y_MCP_ALLOW_FILE = "1";
    expect(() => assertOpenableUrl("file:///tmp/page.html")).not.toThrow();
  });

  it("refuses other schemes even with the file flag set", () => {
    process.env.REAL_A11Y_MCP_ALLOW_FILE = "1";
    expect(() => assertOpenableUrl("chrome://settings")).toThrow(/Refusing/);
    expect(() => assertOpenableUrl("ftp://example.com/x")).toThrow(/Refusing/);
  });

  it("rejects a string that isn't an absolute URL", () => {
    expect(() => assertOpenableUrl("not a url")).toThrow(/valid absolute URL/);
  });
});

describe("assertAllowedOrigin", () => {
  // The pin applies whether or not a storage state is loaded, so the refusal
  // can't claim there is an authenticated session.
  it("refuses an origin off the pin without claiming a signed-in session", () => {
    const session = new BrowserSession({
      allowedOrigins: ["http://127.0.0.1:4542"],
    });
    expect(() => session.assertAllowedOrigin("http://localhost:4542/")).toThrow(
      "Refusing to audit http://localhost:4542: not an allowed audit origin (a redirect may have left the intended site).",
    );
    expect(() =>
      session.assertAllowedOrigin("http://127.0.0.1:4542/page"),
    ).not.toThrow();
  });
});
