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

  it("resolves a schemeless entry against the base even when a local file has that name", () => {
    const dir = mkdtempSync(join(tmpdir(), "real-a11y-"));
    const file = join(dir, "index.html");
    writeFileSync(file, "<main></main>");
    expect(normalizeTarget(file, base)).toBe(
      new URL(file.replaceAll("\\", "/"), base).href,
    );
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
