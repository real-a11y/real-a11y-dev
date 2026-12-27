import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildSnapshotPage, scopeId } from "@real-a11y-dev/snapshot";
import { describe, expect, it } from "vitest";

import { mergeDefaults, resolveConfig } from "../config.js";
import { CliError } from "../exit.js";

import {
  inspectTip,
  isAuthenticated,
  pageIdentityOf,
  pageRootFrom,
  pageRootOf,
  rootField,
  rootOf,
  sessionFlags,
  resolveAuditTargets,
  resolvePageList,
  resolveTargets,
  type Target,
} from "./common.js";

/** Minimal capture payload — these tests only care about the derived id. */
const EMPTY_SNAPSHOT = {
  findings: [],
  tree: "",
  outline: "",
  tabOrder: "",
};

function stateFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "real-a11y-cf-"));
  const file = join(dir, "auth.json");
  writeFileSync(file, JSON.stringify({ cookies: [], origins: [] }));
  return file;
}

const target = (url: string): Target => ({
  url,
  name: url,
  fileApproved: false,
});

describe("sessionFlags", () => {
  it("returns only base config with no --storage-state (no origin pinning)", () => {
    const cfg = sessionFlags({ headful: true }, [
      target("https://app.example.com/x"),
    ]);
    expect(cfg.storageState).toBeUndefined();
    expect(cfg.allowedOrigins).toBeUndefined();
  });

  it("pins the target origins when a session is loaded", () => {
    const file = stateFile();
    const cfg = sessionFlags({ "storage-state": file }, [
      target("https://app.example.com/dashboard"),
      target("https://app.example.com/settings"),
    ]);
    expect(cfg.storageState).toBe(file);
    expect(cfg.allowedOrigins).toEqual(["https://app.example.com"]);
  });

  it("extends the allowlist with --audit-origin (normalized to origin)", () => {
    const file = stateFile();
    const cfg = sessionFlags(
      {
        "storage-state": file,
        "audit-origin": ["https://auth.example.com/cb"],
      },
      [target("https://app.example.com/x")],
    );
    expect(new Set(cfg.allowedOrigins)).toEqual(
      new Set(["https://app.example.com", "https://auth.example.com"]),
    );
  });

  it("rejects --storage-state with --cdp", () => {
    const file = stateFile();
    expect(() =>
      sessionFlags({ "storage-state": file, cdp: "http://localhost:9222" }, []),
    ).toThrow(/can't be combined with --cdp/);
  });

  it("rejects a non-origin --audit-origin value", () => {
    const file = stateFile();
    expect(() =>
      sessionFlags({ "storage-state": file, "audit-origin": ["not a url"] }, [
        target("https://app.example.com"),
      ]),
    ).toThrow(CliError);
  });

  it("ignores file:/data: targets when computing the allowlist", () => {
    const file = stateFile();
    const cfg = sessionFlags({ "storage-state": file }, [
      target("file:///C:/site/index.html"),
    ]);
    expect(cfg.allowedOrigins).toEqual([]);
  });
});

describe("isAuthenticated", () => {
  it("is true exactly when --storage-state is present", () => {
    expect(isAuthenticated({ "storage-state": "auth.json" })).toBe(true);
    expect(isAuthenticated({})).toBe(false);
  });
});

describe("the root a read is scoped to", () => {
  it("rootOf: --root, else the whole document", () => {
    expect(rootOf({})).toBe("body");
    expect(rootOf({ root: "main" })).toBe("main");
  });

  it("pageRootOf: a typed --root, then the page's own selector, then body", () => {
    expect(pageRootOf({}, {})).toBe("body");
    expect(pageRootOf({ rootSelector: "#app" }, {})).toBe("#app");
    // A deliberate override for this run beats the route's own selector.
    expect(pageRootOf({ rootSelector: "#app" }, { root: "main" })).toBe("main");
    expect(pageRootOf({}, { root: "main" })).toBe("main");
  });

  it("pageRootFrom: the page list only when the page's own selector is the one read", () => {
    // What a refusal names: `rootSelector "#app"`, not a `--root` the
    // user never typed (and that `snapshot` would refuse).
    expect(pageRootFrom({ rootSelector: "#app" }, {})).toBe("page");
    expect(pageRootFrom({ rootSelector: "#app" }, { root: "main" })).toBe(
      "flag",
    );
    expect(pageRootFrom({}, { root: "main" })).toBe("flag");
    expect(pageRootFrom({}, {})).toBe("flag");
  });

  it("inspectTip: suggests the inspect that reads the same root", () => {
    expect(inspectTip("https://example.com/shop", {})).toBe(
      "tip: run 'real-a11y inspect https://example.com/shop' to see the semantic tree",
    );
    expect(
      inspectTip("https://example.com/shop", { root: "body" }),
    ).not.toContain("--root");
    expect(inspectTip("https://example.com/shop", { root: "main" })).toBe(
      "tip: run 'real-a11y inspect https://example.com/shop --root \"main\"' to see the semantic tree",
    );
    expect(
      inspectTip("https://example.com/shop", {
        root: "main",
        exclude: [
          { selector: "#dev-overlay", elements: 1 },
          { selector: ".chat", elements: 0 },
        ],
      }),
    ).toContain(
      '/shop --root "main" --exclude "#dev-overlay" --exclude ".chat"',
    );
    // One line, and a URL's credentials stay out of it.
    const tip = inspectTip(
      "https://user:secret@example.com/shop?token=abc123",
      {
        root: "#a\n::error::forged",
        exclude: [{ selector: "#b\n::error::forged", elements: 1 }],
      },
    );
    expect(tip.split("\n")).toHaveLength(1);
    expect(tip).not.toContain("secret");
    expect(tip).not.toContain("abc123");
  });

  it("rootField: present for a scoped read, absent for the whole document", () => {
    expect(rootField("main")).toEqual({ root: "main" });
    // A whole-page report stays byte for byte what it was.
    expect(rootField("body")).toEqual({});
  });
});

describe("resolveAuditTargets", () => {
  /** Write an a11y.config.json into a temp dir and return its path. */
  function configFile(config: unknown): string {
    const dir = mkdtempSync(join(tmpdir(), "real-a11y-cfg-"));
    const file = join(dir, "a11y.config.json");
    writeFileSync(file, JSON.stringify(config));
    return file;
  }

  it("carries the per-URL rootSelector through to the target", () => {
    // Regression: audit collapsed config pages to {url, name, fileApproved},
    // so `rootSelector` never reached snapshotPage and every page was audited
    // at `body` — contradicting the documented "rootSelector scopes the audit".
    const config = configFile({
      urls: [
        { name: "example", url: "https://example.com/" },
        {
          name: "iana-learn",
          url: "https://www.iana.org/domains/reserved",
          rootSelector: "main",
        },
      ],
    });
    const targets = resolveAuditTargets([], { config });
    expect(targets).toHaveLength(2);
    expect(targets[0].page.rootSelector).toBeUndefined();
    expect(targets[1].page.rootSelector).toBe("main");
  });

  it("gives a page with no rootSelector the config's defaults.root", () => {
    // `defaults.root` is every page's fallback, under its own selector. It is
    // settled where the pages are, for `audit` and `snapshot` alike, and for
    // a positional URL as for a config entry.
    const config = configFile({
      defaults: { root: "#app" },
      urls: [
        { name: "home", url: "https://example.com/" },
        { name: "docs", url: "https://example.com/docs", rootSelector: "main" },
      ],
    });
    const targets = resolveAuditTargets([], { config });
    expect(targets.map((t) => t.page.rootSelector)).toEqual(["#app", "main"]);
    expect(pageRootOf(targets[0].page, {})).toBe("#app");
    expect(pageRootOf(targets[1].page, {})).toBe("main");
    // A typed --root overrides both.
    expect(pageRootOf(targets[1].page, { root: "nav" })).toBe("nav");

    const positional = resolvePageList(["https://example.com/pricing"], {
      config,
    });
    expect(positional.pages[0].rootSelector).toBe("#app");
    // `--no-config` leaves the page whole.
    const bare = resolvePageList(["https://example.com/pricing"], {
      "no-config": true,
    });
    expect(bare.pages[0].rootSelector).toBeUndefined();
  });

  it("keeps the config name so audit and snapshot fingerprint alike", () => {
    // The page name is part of the v1 fingerprint tuple. Overwriting it with
    // the redacted URL made audit's fingerprints unable to match snapshot's
    // (or the MCP's) for the very same config entry.
    const config = configFile({
      urls: [{ name: "example", url: "https://example.com/" }],
    });
    const targets = resolveAuditTargets([], { config });
    expect(targets[0].name).toBe("example");
    expect(targets[0].url).toBe("https://example.com/");
  });

  it("redacts a name that defaulted to the URL", () => {
    // A bare string entry defaults `name` to the URL, so the name still has to
    // go through redaction — otherwise userinfo and secret query params would
    // ride into the artifact and the baseline under `name`, right beside a
    // carefully redacted `url`.
    const config = configFile({
      urls: ["https://user:pw@example.com/?token=abc123"],
    });
    const targets = resolveAuditTargets([], { config });
    expect(targets[0].name).not.toContain("pw");
    expect(targets[0].name).not.toContain("abc123");
    // URLSearchParams percent-encodes the brackets on the way out.
    expect(targets[0].name).toContain("REDACTED");
  });

  it("settles the name identically for audit and snapshot", () => {
    // The name is the v1 fingerprint's page component and diff's join key, so
    // the two commands must derive it from the same value. `snapshot` builds
    // its targets straight off `resolvePageList`'s `page.name`, so comparing
    // that to audit's `target.name` is the real parity check.
    //
    // Regression: audit re-derived the name with `redactUrl` while snapshot
    // used it raw, so a bare entry like "http://localhost:3000" became
    // ".../" in audit and "..." in snapshot — divergent fingerprints for one
    // configured route.
    const config = configFile({
      urls: [
        "http://localhost:3000",
        { name: "dashboard", url: "http://localhost:3000/app" },
      ],
    });
    const { pages } = resolvePageList([], { config });
    const targets = resolveAuditTargets([], { config });
    expect(targets.map((t) => t.name)).toEqual(pages.map((p) => p.name));
    // …and the bare entry is canonicalized exactly once, on both sides.
    expect(pages[0].name).toBe("http://localhost:3000/");
    expect(pages[1].name).toBe("dashboard");
  });

  it("settles positional names too, so a secret can't reach an artifact", () => {
    const { pages } = resolvePageList(
      ["https://user:pw@example.com/?token=abc123"],
      {},
    );
    expect(pages[0].name).not.toContain("pw");
    expect(pages[0].name).not.toContain("abc123");
  });

  it("throws with guidance when nothing supplies a URL", () => {
    expect(() => resolveAuditTargets([], { "no-config": true })).toThrow(
      CliError,
    );
  });

  describe("a base URL (--base-url, defaults.baseUrl)", () => {
    /** The flags run.ts hands a command: the config's defaults merged in. */
    function flagsFor(
      config: string,
      typed: Record<string, string> = {},
    ): Record<string, string | boolean | string[] | undefined> {
      const values: Record<string, string | boolean | string[] | undefined> = {
        config,
        ...typed,
      };
      mergeDefaults(
        values,
        resolveConfig({ config })!.config,
        new Set(["base-url", "storage-state"]),
      );
      return values;
    }

    const relativeConfig = (baseUrl?: string) =>
      configFile({
        ...(baseUrl ? { defaults: { baseUrl } } : {}),
        urls: [
          { name: "home", url: "/" },
          "/orders?tab=2",
          { name: "abs", url: "https://example.com/x" },
        ],
      });

    it("resolves each relative url against defaults.baseUrl and leaves an absolute one alone", () => {
      const targets = resolveAuditTargets(
        [],
        flagsFor(relativeConfig("http://localhost:3000")),
      );
      expect(targets.map((t) => t.url)).toEqual([
        "http://localhost:3000/",
        "http://localhost:3000/orders?tab=2",
        "https://example.com/x",
      ]);
      // The name is the entry as written, the same on every origin.
      expect(targets.map((t) => t.name)).toEqual([
        "home",
        "/orders?tab=2",
        "abs",
      ]);
    });

    it("lets a typed --base-url win over defaults.baseUrl", () => {
      const targets = resolveAuditTargets(
        [],
        flagsFor(relativeConfig("http://localhost:3000"), {
          "base-url": "http://localhost:4100",
        }),
      );
      expect(targets[1].url).toBe("http://localhost:4100/orders?tab=2");
    });

    it("gives a page the same identity on two base URLs, so diff pairs them", () => {
      const config = relativeConfig();
      const a = resolveAuditTargets(
        [],
        flagsFor(config, {
          "base-url": "http://localhost:3000",
        }),
      );
      const b = resolveAuditTargets(
        [],
        flagsFor(config, {
          "base-url": "https://preview.example.com",
        }),
      );
      expect(a.map((t) => pageIdentityOf(t, t.page))).toEqual(
        b.map((t) => pageIdentityOf(t, t.page)),
      );
    });

    it("pins the base URL's origin under --storage-state", () => {
      const targets = resolveAuditTargets(
        [],
        flagsFor(relativeConfig(), {
          "base-url": "http://localhost:4100",
          "storage-state": stateFile(),
        }),
      );
      const cfg = sessionFlags(
        { "storage-state": stateFile() },
        targets.slice(0, 2),
      );
      expect(cfg.allowedOrigins).toEqual(["http://localhost:4100"]);
    });

    it("resolves positional and A11Y_PAGES targets too", () => {
      const flags = { "no-config": true, "base-url": "http://localhost:4100" };
      expect(resolveTargets(["/cart"], flags)[0].url).toBe(
        "http://localhost:4100/cart",
      );
      const prev = process.env.A11Y_PAGES;
      process.env.A11Y_PAGES = JSON.stringify([{ name: "cart", url: "/cart" }]);
      try {
        expect(resolveAuditTargets([], flags)[0].url).toBe(
          "http://localhost:4100/cart",
        );
      } finally {
        if (prev === undefined) delete process.env.A11Y_PAGES;
        else process.env.A11Y_PAGES = prev;
      }
    });

    it("redacts a secret in a relative entry's name, as it would an absolute one's", () => {
      const config = configFile({
        defaults: { baseUrl: "http://localhost:3000" },
        urls: ["/reset?token=s3cr3t&tab=2#access_token=x"],
      });
      const [t] = resolveAuditTargets([], flagsFor(config));
      expect(t.name).not.toContain("s3cr3t");
      expect(t.name).toMatch(/^\/reset\?token=/);
      expect(t.name).toContain("tab=2");
    });

    it("without a base URL, a relative url is still a local path", () => {
      const config = configFile({ urls: ["/no-such-route-863"] });
      expect(() => resolveAuditTargets([], flagsFor(config))).toThrow(
        /no such file/,
      );
    });

    it("refuses a base URL that isn't http(s) before opening anything", () => {
      expect(() =>
        resolveAuditTargets([], flagsFor(relativeConfig("localhost:3000"))),
      ).toThrow(/--base-url expects an http\(s\) URL/);
    });
  });

  describe("pageIdentityOf — one derivation for every command", () => {
    // Regression: `audit`/`inspect` derived identity from the LANDED url while
    // `snapshot` handed `buildSnapshotPage` the REQUESTED one, so a redirect
    // that changed the path gave one finding two "stable" ids depending on
    // which command reported it. The parity assertion below is the real guard —
    // it fails if either side's derivation moves.
    const target = (url: string): Target => ({
      url,
      name: url,
      fileApproved: false,
    });

    it("agrees with buildSnapshotPage, which derives inside the package", () => {
      for (const url of [
        "https://example.com/pricing",
        "https://example.com/pricing/",
        "https://user:pw@example.com/cb?token=abc123",
        "https://example.com/search?q=cats#top",
        "data:text/html,<button></button>",
      ]) {
        const t = target(url);
        expect(pageIdentityOf(t)).toBe(
          buildSnapshotPage(t.name, t.url, EMPTY_SNAPSHOT).id,
        );
      }
    });

    it("honours an explicit config id, exactly as the snapshot path does", () => {
      const t = target("https://example.com/");
      expect(
        pageIdentityOf(t, { id: "marketing", name: "H", url: t.url }),
      ).toBe("marketing");
      expect(
        buildSnapshotPage(t.name, t.url, EMPTY_SNAPSHOT, { id: "marketing" })
          .id,
      ).toBe("marketing");
    });

    it("scopes the identity by the root, as buildSnapshotPage does", () => {
      // `audit --root main` and a `snapshot` of a route whose rootSelector is
      // `main` read the same element, so a finding in it carries one id.
      for (const url of [
        "https://example.com/pricing",
        "data:text/html,<button></button>",
      ]) {
        const t = target(url);
        expect(pageIdentityOf(t, undefined, "main")).toBe(
          buildSnapshotPage(t.name, t.url, EMPTY_SNAPSHOT, { root: "main" }).id,
        );
      }
      const t = target("https://example.com/pricing");
      expect(pageIdentityOf(t, undefined, "main")).toBe(
        scopeId("/pricing", "main"),
      );
      expect(pageIdentityOf(t, undefined, "main")).not.toBe(pageIdentityOf(t));
      // The whole document adds nothing, and an explicit id stays as given.
      expect(pageIdentityOf(t, undefined, "body")).toBe(pageIdentityOf(t));
      expect(
        pageIdentityOf(t, { id: "marketing", name: "H", url: t.url }, "main"),
      ).toBe("marketing");
    });

    it("keeps a secret out of the identity", () => {
      expect(
        pageIdentityOf(target("https://example.com/cb?token=abc123")),
      ).not.toContain("abc123");
    });
  });

  describe("A11Y_PAGES carries an optional page id", () => {
    // Two pages resolving to one identity is a hard error, and the remedy is an
    // explicit `id`. Without one HERE, that refusal named something only a
    // config file could provide — while A11Y_PAGES is the documented drop-in
    // for the CI guide and what this repo's own audit script uses. The error
    // would have been unactionable without rewriting the whole setup.
    const withEnv = <T>(value: string, fn: () => T): T => {
      const prev = process.env.A11Y_PAGES;
      process.env.A11Y_PAGES = value;
      try {
        return fn();
      } finally {
        if (prev === undefined) delete process.env.A11Y_PAGES;
        else process.env.A11Y_PAGES = prev;
      }
    };

    it("passes an explicit id through, so a route collision is fixable", () => {
      const { pages } = withEnv(
        JSON.stringify([
          { name: "A", url: "http://a.test/" },
          { id: "b-home", name: "B", url: "http://b.test/" },
        ]),
        () => resolvePageList([], {}),
      );
      expect(pages.map((p) => p.id)).toEqual([undefined, "b-home"]);
    });

    it("rejects a non-string or empty id at the edge", () => {
      // Same rule as the config path, so the two page sources can't disagree
      // about what an id is.
      expect(() =>
        withEnv(
          JSON.stringify([{ id: "", name: "A", url: "http://a.test/" }]),
          () => resolvePageList([], {}),
        ),
      ).toThrow(/id must be a non-empty string/);
      expect(() =>
        withEnv(
          JSON.stringify([{ id: 5, name: "A", url: "http://a.test/" }]),
          () => resolvePageList([], {}),
        ),
      ).toThrow(/id must be a non-empty string/);
    });

    it("passes a rootSelector through, as a config entry carries one", () => {
      // Dropped, a page someone scoped here was read whole, with nothing to
      // say so.
      const { pages } = withEnv(
        JSON.stringify([
          { name: "A", url: "http://a.test/" },
          { name: "B", url: "http://b.test/", rootSelector: "main" },
        ]),
        () => resolvePageList([], {}),
      );
      expect(pages.map((p) => p.rootSelector)).toEqual([undefined, "main"]);
      expect(pageRootOf(pages[1], {})).toBe("main");
      expect(pageRootFrom(pages[1], {})).toBe("page");
    });

    it("passes a page's exclude through, and refuses one that is no list", () => {
      const read = (exclude: unknown) => {
        process.env.A11Y_PAGES = JSON.stringify([
          { name: "A", url: "http://a.test/", exclude },
        ]);
        return resolvePageList([], { "no-config": true }).pages;
      };
      expect(read([".chat"])[0].exclude).toEqual([".chat"]);
      expect(read(undefined)[0]).not.toHaveProperty("exclude");
      for (const bad of [".chat", [1], null]) {
        expect(() => read(bad)).toThrow(
          "A11Y_PAGES[0].exclude must be an array of strings",
        );
      }
    });

    it("rejects a non-string or empty rootSelector at the edge", () => {
      for (const rootSelector of ["", 5, null, ["main"]]) {
        expect(() =>
          withEnv(
            JSON.stringify([
              { name: "A", url: "http://a.test/", rootSelector },
            ]),
            () => resolvePageList([], {}),
          ),
        ).toThrow(/A11Y_PAGES\[0\]\.rootSelector must be a non-empty string/);
      }
    });
  });
});

describe("mergeDefaults seeded-flag reporting", () => {
  function configAt(config: unknown): { dir: string; file: string } {
    const dir = mkdtempSync(join(tmpdir(), "real-a11y-seed-"));
    const file = join(dir, "a11y.config.json");
    writeFileSync(file, JSON.stringify(config));
    return { dir, file };
  }

  it("reports which flags came from config defaults, not the command line", () => {
    // A seeded value is indistinguishable from a typed one once it lands in
    // `values`, so the caller is told which flags it filled in. (`audit` and
    // `snapshot` go further for `root` and never seed it: see
    // `excludeDefaults` in the command table.)
    const { file } = configAt({
      defaults: { root: "#app" },
      urls: ["https://example.com/"],
    });
    const resolved = resolveConfig({ config: file })!;
    const values: Record<string, unknown> = {};
    const seeded = mergeDefaults(values, resolved.config, new Set(["root"]));
    expect(values.root).toBe("#app");
    expect(seeded.has("root")).toBe(true);
  });

  it("does not report a flag the user typed", () => {
    const { file } = configAt({
      defaults: { root: "#app" },
      urls: ["https://example.com/"],
    });
    const resolved = resolveConfig({ config: file })!;
    // A value already present is user-typed; `mergeDefaults` must leave it be.
    const values: Record<string, unknown> = { root: "main" };
    const seeded = mergeDefaults(values, resolved.config, new Set(["root"]));
    expect(values.root).toBe("main");
    expect(seeded.has("root")).toBe(false);
  });
});
