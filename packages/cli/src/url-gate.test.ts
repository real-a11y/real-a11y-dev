import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CliError } from "./exit.js";
import {
  assertAllowedUrl,
  assertFinalUrl,
  baseUrlOf,
  normalizeTarget,
  redactTarget,
} from "./url-gate.js";

describe("normalizeTarget", () => {
  it("passes real URLs through", () => {
    expect(normalizeTarget("https://example.com/x")).toBe(
      "https://example.com/x",
    );
    expect(normalizeTarget("data:text/html,hi")).toBe("data:text/html,hi");
  });

  it("turns an existing local path into a file: URL", () => {
    const dir = mkdtempSync(join(tmpdir(), "real-a11y-"));
    const file = join(dir, "index.html");
    writeFileSync(file, "<main></main>");
    const url = normalizeTarget(file);
    expect(url.startsWith("file:///")).toBe(true);
    expect(url.endsWith("index.html")).toBe(true);
  });

  it("suggests https:// for bare domains", () => {
    try {
      normalizeTarget("example.com");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).hint).toContain("https://example.com");
    }
  });

  it("suggests https:// for host:port shorthand — localhost:3000 must never read as a scheme", () => {
    for (const input of [
      "localhost:3000",
      "example.com:8080/x",
      "127.0.0.1:8080",
    ]) {
      try {
        normalizeTarget(input);
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(CliError);
        expect((err as CliError).hint).toContain(`https://${input}`);
      }
    }
  });

  it("passes real foreign schemes through so the gate can name them", () => {
    expect(normalizeTarget("ftp://host/x")).toBe("ftp://host/x");
  });

  it("errors on missing files", () => {
    expect(() => normalizeTarget("./no/such/file.html")).toThrow(CliError);
  });
});

describe("assertAllowedUrl", () => {
  it("allows web schemes from any source", () => {
    expect(
      assertAllowedUrl("https://x", { source: "config", allowFile: false }),
    ).toBe(false);
  });

  it("allows arg-authored file: without a flag — the human is the authority", () => {
    expect(
      assertAllowedUrl("file:///tmp/x.html", {
        source: "arg",
        allowFile: false,
      }),
    ).toBe(true);
  });

  it("blocks config-supplied file: unless --allow-file", () => {
    expect(() =>
      assertAllowedUrl("file:///x", { source: "config", allowFile: false }),
    ).toThrow(CliError);
    expect(
      assertAllowedUrl("file:///x", { source: "config", allowFile: true }),
    ).toBe(true);
  });

  it("refuses other schemes", () => {
    expect(() =>
      assertAllowedUrl("chrome://settings", { source: "arg", allowFile: true }),
    ).toThrow(/refusing to open/);
  });
});

describe("assertFinalUrl", () => {
  it("accepts web landings and approved file landings only", () => {
    expect(() =>
      assertFinalUrl("https://x/after-redirect", false),
    ).not.toThrow();
    expect(() => assertFinalUrl("file:///x", true)).not.toThrow();
    expect(() => assertFinalUrl("file:///etc/passwd", false)).toThrow(
      /landed on/,
    );
  });
});

describe("baseUrlOf", () => {
  it("is undefined when no base URL is set", () => {
    expect(baseUrlOf({})).toBeUndefined();
  });

  it("accepts an http(s) URL, with or without a path", () => {
    expect(baseUrlOf({ "base-url": "http://localhost:4100" })).toBe(
      "http://localhost:4100/",
    );
    expect(baseUrlOf({ "base-url": "https://preview.example.com/app/" })).toBe(
      "https://preview.example.com/app/",
    );
  });

  it("refuses anything that isn't an absolute http(s) URL, out loud", () => {
    for (const value of [
      "localhost:4100",
      "/orders",
      "file:///srv/site/",
      "data:text/html,hi",
      "",
    ]) {
      try {
        baseUrlOf({ "base-url": value });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(CliError);
        expect((err as CliError).message).toContain("--base-url");
      }
    }
  });
});

describe("normalizeTarget with a base URL", () => {
  const base = "http://localhost:4100/";

  it("resolves a path-absolute entry against the base origin", () => {
    expect(normalizeTarget("/orders", base)).toBe(
      "http://localhost:4100/orders",
    );
    expect(normalizeTarget("/", base)).toBe("http://localhost:4100/");
  });

  it("resolves the way the URL Standard does: a base path is kept only for a relative entry", () => {
    const app = "https://preview.example.com/app/";
    expect(normalizeTarget("orders?tab=2", app)).toBe(
      "https://preview.example.com/app/orders?tab=2",
    );
    expect(normalizeTarget("/orders", app)).toBe(
      "https://preview.example.com/orders",
    );
  });

  it("leaves an absolute URL alone", () => {
    expect(normalizeTarget("https://example.com/x", base)).toBe(
      "https://example.com/x",
    );
    expect(normalizeTarget("data:text/html,hi", base)).toBe(
      "data:text/html,hi",
    );
    expect(normalizeTarget("file:///srv/a.html", base)).toBe(
      "file:///srv/a.html",
    );
  });

  it("resolves a page-list entry against the base even when a local file has that name", () => {
    // `./package.json` exists in the package directory the tests run from.
    expect(normalizeTarget("./package.json", base)).toBe(
      "http://localhost:4100/package.json",
    );
  });

  it("refuses a typed target that names a local file, so a config's base URL can't reread it", () => {
    try {
      normalizeTarget("./package.json", base, true);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).message).toContain("is a local file");
      expect((err as CliError).hint).toMatch(/^pass file:\/\/\//);
    }
    // A typed path that is no file resolves as a page.
    expect(normalizeTarget("/orders", base, true)).toBe(
      "http://localhost:4100/orders",
    );
  });

  it("refuses a bare domain rather than reading it as a path on the base", () => {
    for (const input of ["www.example.com/pricing", "index.html"]) {
      try {
        normalizeTarget(input, base);
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(CliError);
        expect((err as CliError).hint).toContain(`./${input}`);
      }
    }
    expect(normalizeTarget("./index.html", base)).toBe(
      "http://localhost:4100/index.html",
    );
  });

  it("refuses a backslash path, which an http base would read as another host", () => {
    for (const input of ["\\\\nas\\site\\index.html", "site\\a.html"]) {
      expect(() => normalizeTarget(input, base)).toThrow(/is a local path/);
    }
  });

  it("never prints a base URL's credentials", () => {
    try {
      normalizeTarget("C:\\a.html", "https://user:s3cret@preview.example.com/");
      expect.unreachable();
    } catch (err) {
      expect((err as CliError).message).not.toContain("s3cret");
    }
    try {
      baseUrlOf({ "base-url": "ftp://user:s3cret@host/" });
      expect.unreachable();
    } catch (err) {
      expect((err as CliError).message).not.toContain("s3cret");
    }
  });

  it("refuses a Windows drive path, which has no meaning against a base URL", () => {
    try {
      normalizeTarget("C:\\site\\a.html", base);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).hint).toContain("file:");
    }
  });

  it("still suggests https:// for host:port shorthand", () => {
    try {
      normalizeTarget("localhost:3000/x", base);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).hint).toContain("https://localhost:3000/x");
    }
  });
});

describe("base URL review follow-ups", () => {
  const base = "http://localhost:4100/";

  it("refuses a domain followed straight by a query or fragment", () => {
    for (const input of ["example.com#pricing", "example.com?tab=2"]) {
      expect(() => normalizeTarget(input, base)).toThrow(/reads as a site/);
    }
  });

  it("refuses an empty target and a scheme with nothing after it", () => {
    for (const input of ["", "  ", "https:", "http:"]) {
      expect(() => normalizeTarget(input, base)).toThrow(
        /is not a URL or a path/,
      );
    }
    // Query- and fragment-only references still resolve.
    expect(normalizeTarget("?tab=2", base)).toBe(
      "http://localhost:4100/?tab=2",
    );
  });

  it("prints no secret from a refused target or base URL", () => {
    expect(() => normalizeTarget("site\\a.html?token=s3cret", base)).toThrow(
      /token=%5BREDACTED%5D|token=\[REDACTED\]/,
    );
    try {
      baseUrlOf({ "base-url": "ftp//user:s3cret@host/" });
      expect.unreachable();
    } catch (err) {
      expect((err as CliError).message).not.toContain("s3cret");
    }
  });
});

describe("redactTarget", () => {
  it("drops userinfo from a scheme-relative target", () => {
    expect(redactTarget("//user:s3cret@host/x")).toBe("//host/x");
  });

  it("masks a secret query parameter in a relative target and keeps the path as written", () => {
    const out = redactTarget("/reset?token=s3cret&tab=2");
    expect(out).not.toContain("s3cret");
    expect(out.startsWith("/reset?token=")).toBe(true);
    expect(out).toContain("tab=2");
    expect(redactTarget("/orders")).toBe("/orders");
    expect(redactTarget("Login")).toBe("Login");
  });
});

describe("redactTarget leaves query parameters alone", () => {
  it("keeps a URL and an address inside the query of a bare-domain hint", () => {
    const input =
      "example.com?next=https://preview.example&email=alice@example.org";
    expect(redactTarget(input)).toBe(input);
    try {
      normalizeTarget(input, "http://localhost:4100/");
      expect.unreachable();
    } catch (err) {
      expect((err as CliError).hint).toContain(`https://${input}`);
    }
  });
});

describe("redactTarget, nested and malformed credentials", () => {
  it("strips userinfo behind extra slashes in a base URL that doesn't parse as http(s)", () => {
    for (const value of [
      "foo:///user:s3cret@host/",
      "http:///user:s3cret@host/",
    ]) {
      try {
        baseUrlOf({ "base-url": value });
      } catch (err) {
        expect((err as CliError).message).not.toContain("s3cret");
      }
      expect(redactTarget(value)).not.toContain("s3cret");
    }
  });

  it("redacts a credentialed URL inside a query parameter, in the hint and the error", () => {
    const input = "example.com?next=https://user:s3cret@preview.example/&tab=2";
    try {
      normalizeTarget(input, "http://localhost:4100/");
      expect.unreachable();
    } catch (err) {
      expect((err as CliError).message).not.toContain("s3cret");
      expect((err as CliError).hint).not.toContain("s3cret");
      expect((err as CliError).hint).toContain("preview.example");
      expect((err as CliError).hint).toContain("tab=2");
    }
  });
});
