import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { COMMANDS, parseOpenOptions, type FlagValues } from "./args.js";
import { cdpDroppedDefaultsWarning } from "./cdp-warning.js";
import { sessionFlags } from "./commands/common.js";
import {
  clearConfigCache,
  CONFIG_FILENAME,
  configSource,
  DEFAULTABLE_FLAGS,
  describeConfigSource,
  droppedByCdp,
  loadConfig,
  mergeDefaults,
  REFUSED_BESIDE_CDP,
  resolveConfig,
  type A11yConfig,
} from "./config.js";
import { CliError } from "./exit.js";

function writeConfig(content: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "real-a11y-cfg-"));
  const file = join(dir, "a11y.config.json");
  writeFileSync(
    file,
    typeof content === "string" ? content : JSON.stringify(content),
  );
  return file;
}

describe("loadConfig", () => {
  it("loads a valid config and records its directory", () => {
    const file = writeConfig({
      urls: [{ name: "Home", url: "http://localhost:3000" }],
      rules: ["image-alt"],
      failOn: "error",
    });
    const config = loadConfig(file);
    expect(config.urls).toEqual([
      { name: "Home", url: "http://localhost:3000" },
    ]);
    // Top-level rules/failOn/device are back-compat shorthand — they fold into
    // `defaults`, the single home the merge layer reads.
    expect(config.defaults.rules).toEqual(["image-alt"]);
    expect(config.defaults.failOn).toBe("error");
    expect(config.dir).toBe(file.replace(/[/\\]a11y\.config\.json$/, ""));
  });

  it("accepts exclude under defaults and on a page, as a list of selectors", () => {
    const config = loadConfig(
      writeConfig({
        defaults: { exclude: ["#dev-overlay"] },
        urls: [{ url: "http://x/", exclude: [".chat", "#promo"] }],
      }),
    );
    expect(config.defaults.exclude).toEqual(["#dev-overlay"]);
    expect(config.urls[0].exclude).toEqual([".chat", "#promo"]);
    for (const bad of ["#dev-overlay", [1], { a: 1 }, null]) {
      expect(() =>
        loadConfig(writeConfig({ defaults: { exclude: bad } })),
      ).toThrow("defaults.exclude must be an array of strings");
      expect(() =>
        loadConfig(writeConfig({ urls: [{ url: "http://x/", exclude: bad }] })),
      ).toThrow("urls[0].exclude must be an array of strings");
    }
  });

  it("accepts storageState on a page: a path next to the config, or null", () => {
    const file = writeConfig({
      urls: [
        { url: "http://x/dashboard", storageState: ".auth/member.json" },
        { url: "http://x/login", storageState: null },
        { url: "http://x/about" },
      ],
    });
    const { urls, dir } = loadConfig(file);
    expect(urls[0].storageState).toBe(resolve(dir, ".auth/member.json"));
    expect(urls[1].storageState).toBeNull();
    expect("storageState" in urls[2]).toBe(false);
    for (const bad of ["", 1, true, ["a.json"], { path: "a.json" }]) {
      expect(() =>
        loadConfig(
          writeConfig({ urls: [{ url: "http://x/", storageState: bad }] }),
        ),
      ).toThrow(
        "urls[0].storageState must be a path to a saved session, or null to read the page signed out",
      );
    }
  });

  it("accepts initScript: a default and a page's own next to the config, or null", () => {
    const file = writeConfig({
      defaults: { initScript: "a11y/hide-dev-overlay.js" },
      urls: [
        { url: "http://x/orders", initScript: "a11y/orders-empty.js" },
        { url: "http://x/raw", initScript: null },
        { url: "http://x/about" },
      ],
    });
    const { urls, dir, defaults } = loadConfig(file);
    expect(defaults.initScript).toBe("a11y/hide-dev-overlay.js");
    expect(urls[0].initScript).toBe(resolve(dir, "a11y/orders-empty.js"));
    expect(urls[1].initScript).toBeNull();
    expect("initScript" in urls[2]).toBe(false);
    for (const bad of ["", 1, true, ["a.js"]]) {
      expect(() =>
        loadConfig(
          writeConfig({ urls: [{ url: "http://x/", initScript: bad }] }),
        ),
      ).toThrow(
        "urls[0].initScript must be a path to a script, or null to leave defaults.initScript out of the page",
      );
    }
  });

  it("accepts bare-string urls and an object; name defaults to the url", () => {
    const { urls } = loadConfig(
      writeConfig({
        urls: ["http://localhost:3000/", { url: "http://x/about" }],
      }),
    );
    expect(urls).toEqual([
      { name: "http://localhost:3000/", url: "http://localhost:3000/" },
      { name: "http://x/about", url: "http://x/about" },
    ]);
  });

  it("is valid with no url list (a defaults-only config)", () => {
    const { urls, defaults } = loadConfig(
      writeConfig({ defaults: { device: "iPhone 13" } }),
    );
    expect(urls).toEqual([]);
    expect(defaults.device).toBe("iPhone 13");
  });

  it("accepts `pages` as a legacy alias for `urls`", () => {
    const { urls } = loadConfig(
      writeConfig({ pages: [{ name: "H", url: "http://x" }] }),
    );
    expect(urls).toEqual([{ name: "H", url: "http://x" }]);
  });

  it("fails closed on an unknown top-level key (a typo must not un-gate)", () => {
    const file = writeConfig({
      urls: [{ name: "H", url: "http://x" }],
      failon: "error", // typo
    });
    try {
      loadConfig(file);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).message).toMatch(/unknown key "failon"/);
    }
  });

  it("rejects unknown keys inside a url entry", () => {
    const file = writeConfig({
      urls: [{ name: "H", url: "http://x", waitUntil: "load" }],
    });
    expect(() => loadConfig(file)).toThrow(
      /unknown key "waitUntil" in urls\[0\]/,
    );
  });

  it("rejects an explicitly empty url list (each name kept in the error)", () => {
    expect(() => loadConfig(writeConfig({ urls: [] }))).toThrow(
      /"urls" must be a non-empty/,
    );
    expect(() => loadConfig(writeConfig({ pages: [] }))).toThrow(
      /"pages" must be a non-empty/,
    );
  });

  it("rejects a url list that is not an array", () => {
    expect(() => loadConfig(writeConfig({ urls: "http://x" }))).toThrow(
      /"urls" must be a non-empty array/,
    );
  });

  it("caps the url list at 100 entries, naming the key it read", () => {
    const list = (n: number) =>
      Array.from({ length: n }, (_, i) => `http://x/${i}`);
    expect(loadConfig(writeConfig({ urls: list(100) })).urls).toHaveLength(100);
    expect(() => loadConfig(writeConfig({ pages: list(101) }))).toThrow(
      /"pages" has 101 entries — the cap is 100/,
    );
  });

  it("reads `urls` and ignores `pages` when both are set", () => {
    const { urls } = loadConfig(
      writeConfig({ urls: ["http://x/urls"], pages: [] }),
    );
    expect(urls).toEqual([{ name: "http://x/urls", url: "http://x/urls" }]);
  });

  it("validates rules, failOn, and url field types", () => {
    expect(() =>
      loadConfig(
        writeConfig({
          urls: [{ name: "H", url: "http://x" }],
          rules: ["nope"],
        }),
      ),
    ).toThrow(/unknown rule/);
    expect(() =>
      loadConfig(
        writeConfig({
          urls: [{ name: "H", url: "http://x" }],
          failOn: "sometimes",
        }),
      ),
    ).toThrow(/"failOn" must be/);
    expect(() =>
      loadConfig(writeConfig({ urls: [{ name: 5, url: "http://x" }] })),
    ).toThrow(/urls\[0\]\.name must be a string/);
    expect(() => loadConfig(writeConfig({ urls: [{ name: "H" }] }))).toThrow(
      /urls\[0\]\.url must be a string/,
    );
  });

  it("rejects an empty page id rather than treating it as absent", () => {
    // Callers read it two ways — `id ?? derive()` keeps "", `id ? … : derive()`
    // drops it — so an empty id made a page's identity depend on which branch
    // saw it: a page that loaded derived one, the same page failing to open
    // kept "" and tripped the "no id" guard. Rejected at the edge so both agree.
    expect(() =>
      loadConfig(
        writeConfig({ urls: [{ id: "", name: "H", url: "http://x" }] }),
      ),
    ).toThrow(/urls\[0\]\.id must not be empty/);
    expect(() =>
      loadConfig(
        writeConfig({ urls: [{ id: 5, name: "H", url: "http://x" }] }),
      ),
    ).toThrow(/urls\[0\]\.id must be a string/);
  });

  it("compile-checks redact patterns", () => {
    expect(() =>
      loadConfig(
        writeConfig({ urls: [{ name: "H", url: "http://x" }], redact: ["("] }),
      ),
    ).toThrow(/invalid regex/);
  });

  it("rejects non-JSON and non-object configs", () => {
    expect(() => loadConfig(writeConfig("not json"))).toThrow(/not valid JSON/);
    expect(() => loadConfig(writeConfig([1, 2]))).toThrow(
      /must be a JSON object/,
    );
  });

  it("errors clearly on a missing file", () => {
    expect(() => loadConfig(join(tmpdir(), "nope-config-12345.json"))).toThrow(
      /not found or unreadable/,
    );
  });

  it("rejects a config file over the 1 MB cap before parsing it", () => {
    // Not valid JSON either: the size check has to win.
    expect(() => loadConfig(writeConfig("x".repeat(1_000_001)))).toThrow(
      /config is larger than 1 MB/,
    );
  });
});

const PAGES = [{ name: "H", url: "http://x" }];

describe("config defaults", () => {
  it("loads an allowlisted defaults block (no url list required)", () => {
    const { defaults } = loadConfig(
      writeConfig({
        defaults: { device: "iPhone 13", failOn: "warning", maxLines: 20 },
      }),
    );
    expect(defaults).toEqual({
      device: "iPhone 13",
      failOn: "warning",
      maxLines: 20,
    });
  });

  it("fails closed on an unknown or mistyped defaults key", () => {
    expect(() =>
      loadConfig(writeConfig({ defaults: { devise: "x" } })),
    ).toThrow(/unknown key "devise" in defaults/);
    expect(() =>
      loadConfig(writeConfig({ defaults: { headful: "yes" } })),
    ).toThrow(/defaults.headful must be true or false/);
    expect(() =>
      loadConfig(writeConfig({ defaults: { rules: ["nope"] } })),
    ).toThrow(/unknown rule/);
    expect(() =>
      loadConfig(writeConfig({ defaults: { failOn: "sometimes" } })),
    ).toThrow(/defaults.failOn must be/);
  });

  it("accepts a finite number default and rejects anything else", () => {
    expect(
      loadConfig(writeConfig({ defaults: { settleMs: 250, maxLines: 20 } }))
        .defaults,
    ).toEqual({ settleMs: 250, maxLines: 20 });
    expect(() =>
      loadConfig(writeConfig({ defaults: { timeoutMs: "5000" } })),
    ).toThrow(/^defaults\.timeoutMs must be a number$/);
    // JSON has no NaN or Infinity, but a huge literal parses to Infinity.
    expect(() =>
      loadConfig(writeConfig('{"defaults":{"maxPages":1e999}}')),
    ).toThrow(/^defaults\.maxPages must be a number$/);
  });

  it("takes sessionIdleTimeout as a positive integer, clamped to one hour", () => {
    const idle = (value: unknown): unknown =>
      loadConfig(writeConfig({ defaults: { sessionIdleTimeout: value } }))
        .defaults.sessionIdleTimeout;
    expect(idle(60_000)).toBe(60_000);
    expect(idle(3_600_000)).toBe(3_600_000);
    expect(idle(3_600_001)).toBe(3_600_000);
    expect(idle(86_400_000)).toBe(3_600_000);
    for (const bad of [0, -1, 1.5]) {
      expect(() => idle(bad)).toThrow(
        /^defaults\.sessionIdleTimeout must be a positive integer number of milliseconds$/,
      );
    }
    expect(() => idle("60000")).toThrow(
      /^defaults\.sessionIdleTimeout must be a number$/,
    );
  });

  it("top-level rules/failOn/device fold into defaults; defaults wins", () => {
    // both set → defaults wins
    const { defaults } = loadConfig(
      writeConfig({ failOn: "error", defaults: { failOn: "never" } }),
    );
    expect(defaults.failOn).toBe("never");
  });
});

describe("mergeDefaults (virtual flags)", () => {
  const config = (
    defaults: A11yConfig["defaults"],
    dir = "/repo",
  ): A11yConfig => ({
    urls: PAGES,
    defaults,
    dir,
  });
  // A permissive declared set (every defaultable flag) for the tests that only
  // exercise shaping/precedence; the scoping tests below pass a real command's
  // narrower set on purpose.
  const ALL = new Set(DEFAULTABLE_FLAGS);

  it("seeds an unset flag but never overrides an explicit one", () => {
    const values: Record<string, unknown> = { device: "Pixel 7" }; // explicit
    mergeDefaults(
      values,
      config({ device: "iPhone 13", failOn: "warning" }),
      ALL,
    );
    expect(values.device).toBe("Pixel 7"); // flag wins
    expect(values["fail-on"]).toBe("warning"); // camel→kebab, filled in
  });

  it("shapes each value into the flag's raw form", () => {
    const values: Record<string, unknown> = {};
    mergeDefaults(
      values,
      config({
        settleMs: 500,
        rules: ["image-alt", "heading-order"],
        auditOrigins: ["https://a.com"],
        explain: true,
      }),
      ALL,
    );
    expect(values.settle).toBe("500"); // number → string (parseMs takes a string)
    expect(values.rules).toBe("image-alt,heading-order"); // array → CSV flag
    expect(values["audit-origin"]).toEqual(["https://a.com"]); // multiple → string[]
    expect(values.explain).toBe(true);
  });

  it("maps annotate:false to the negated --no-annotate flag", () => {
    const off: Record<string, unknown> = {};
    mergeDefaults(off, config({ annotate: false }), ALL);
    expect(off["no-annotate"]).toBe(true);
    const on: Record<string, unknown> = {};
    mergeDefaults(on, config({ annotate: true }), ALL);
    expect(on["no-annotate"]).toBeUndefined(); // the default — no negation
  });

  it("maps states:false to the negated --no-states flag", () => {
    const off: Record<string, unknown> = {};
    mergeDefaults(off, config({ states: false }), ALL);
    expect(off["no-states"]).toBe(true);
    const on: Record<string, unknown> = {};
    mergeDefaults(on, config({ states: true }), ALL);
    expect(on["no-states"]).toBeUndefined(); // the default — no negation
  });

  it("seeds --no-states only into a command that takes it", () => {
    const outline: Record<string, unknown> = {};
    mergeDefaults(
      outline,
      config({ states: false }),
      new Set(Object.keys(COMMANDS.outline!.options)),
    );
    expect(outline["no-states"]).toBeUndefined();
    for (const name of ["tree", "tabs", "inspect", "snapshot"]) {
      const flags: Record<string, unknown> = {};
      mergeDefaults(
        flags,
        config({ states: false }),
        new Set(Object.keys(COMMANDS[name]!.options)),
      );
      expect(flags["no-states"], name).toBe(true);
    }
  });

  it("resolves path-valued defaults relative to the config dir", () => {
    const values: Record<string, unknown> = {};
    mergeDefaults(
      values,
      config({ baseline: ".a11y-baseline.json" }, "/repo/cfg"),
      ALL,
    );
    expect(values.baseline).toBe(resolve("/repo/cfg", ".a11y-baseline.json"));
  });

  it("skips a default the running command doesn't declare", () => {
    // `login` is interactive/desktop-only: its flag set omits emulation. A
    // config default must not reach a flag the command would reject.
    const loginFlags = new Set(Object.keys(COMMANDS.login.options));
    const values: Record<string, unknown> = {};
    mergeDefaults(
      values,
      config({ device: "iPhone 13", settleMs: 200 }),
      loginFlags,
    );
    expect(values.device).toBeUndefined(); // login has no --device → not seeded
    expect(values.settle).toBe("200"); // login declares --settle → seeded
  });

  it("won't let a default defeat a mutually-exclusive explicit flag", () => {
    // --cdp excludes emulation + --storage-state (their guards would hard-error).
    const cdp: Record<string, unknown> = { cdp: "http://127.0.0.1:9222" };
    mergeDefaults(
      cdp,
      config({
        device: "iPhone 13",
        storageState: "auth.json",
        waitUntil: "networkidle",
      }),
      ALL,
    );
    expect(cdp.device).toBeUndefined(); // suppressed by explicit --cdp
    expect(cdp["storage-state"]).toBeUndefined(); // suppressed by explicit --cdp
    expect(cdp["wait-until"]).toBe("networkidle"); // unrelated default still seeds

    // A committed config can't choose a script for the user's own browser,
    // so --cdp keeps a config initScript out too (a typed one still runs).
    const cdpScript: Record<string, unknown> = { cdp: "http://127.0.0.1:9222" };
    mergeDefaults(cdpScript, config({ initScript: "a11y/hide.js" }), ALL);
    expect(cdpScript["init-script"]).toBeUndefined();
    const noCdp: Record<string, unknown> = {};
    mergeDefaults(noCdp, config({ initScript: "a11y/hide.js" }), ALL);
    expect(noCdp["init-script"]).toBe(resolve("/repo", "a11y/hide.js"));

    // --md is the alias for --format md, so it excludes a config `format`.
    const md: Record<string, unknown> = { md: true };
    mergeDefaults(md, config({ format: "json" }), ALL);
    expect(md.format).toBeUndefined();

    // --update-baseline writes no report, and refuses a typed --format, so a
    // config `format` must not reach it either.
    const update: Record<string, unknown> = { "update-baseline": true };
    mergeDefaults(update, config({ format: "json" }), ALL);
    expect(update.format).toBeUndefined();
  });
});

describe("droppedByCdp", () => {
  const config = (defaults: A11yConfig["defaults"]): A11yConfig => ({
    urls: PAGES,
    defaults,
    dir: "/repo",
  });
  const ALL = new Set(DEFAULTABLE_FLAGS);
  const CDP = "http://127.0.0.1:9222";

  it("names each default --cdp kept out, and what replaces it", () => {
    const values: Record<string, unknown> = { cdp: CDP };
    const cfg = config({
      device: "iPhone 13",
      storageState: "auth.json",
      waitUntil: "networkidle",
    });
    mergeDefaults(values, cfg, ALL);
    // Exactly the two `mergeDefaults` left out — not the unrelated waitUntil.
    expect(values.device).toBeUndefined();
    expect(values["storage-state"]).toBeUndefined();
    expect(droppedByCdp(values, cfg, ALL)).toEqual([
      { key: "device", reuses: "window" },
      { key: "storageState", reuses: "session" },
    ]);
  });

  it("names a config's locale and timezoneId, which the attached browser has its own of", () => {
    const values: Record<string, unknown> = { cdp: CDP };
    const cfg = config({ locale: "fr-FR", timezoneId: "Asia/Tokyo" });
    mergeDefaults(values, cfg, ALL);
    expect(values.locale).toBeUndefined();
    expect(values["timezone-id"]).toBeUndefined();
    expect(droppedByCdp(values, cfg, ALL)).toEqual([
      { key: "locale", reuses: "language" },
      { key: "timezoneId", reuses: "time zone" },
    ]);
  });

  it("seeds --locale and --timezone-id from a config's defaults", () => {
    const values: Record<string, unknown> = {};
    mergeDefaults(
      values,
      config({ locale: "fr-FR", timezoneId: "Asia/Tokyo" }),
      ALL,
    );
    expect(values).toMatchObject({
      locale: "fr-FR",
      "timezone-id": "Asia/Tokyo",
    });
  });

  it("is empty without --cdp, or with an empty one (refused later)", () => {
    const cfg = config({ device: "iPhone 13", storageState: "auth.json" });
    expect(droppedByCdp({}, cfg, ALL)).toEqual([]);
    expect(droppedByCdp({ cdp: "" }, cfg, ALL)).toEqual([]);
  });

  it("is empty when a refused flag is typed beside --cdp (refused later)", () => {
    // The command's own guard hard-errors on `--cdp --headful` and on
    // `--cdp --chrome-path`; a warning describing the run it would have been
    // is noise in front of that error.
    const cfg = config({ device: "iPhone 13" });
    expect(droppedByCdp({ cdp: CDP, headful: true }, cfg, ALL)).toEqual([]);
    expect(
      droppedByCdp({ cdp: CDP, "chrome-path": "/usr/bin/chrome" }, cfg, ALL),
    ).toEqual([]);
  });

  it("stays quiet for exactly the flags whose guards refuse --cdp beside them", () => {
    // Lockstep: every flag in the list really is refused next to --cdp, by
    // `parseOpenOptions` or (for --storage-state) `sessionFlags`.
    const typed: Record<string, unknown> = {
      device: "iPhone 13",
      viewport: "1280x800",
      locale: "fr-FR",
      "timezone-id": "Asia/Tokyo",
      headful: true,
      "storage-state": "auth.json",
      "chrome-path": "/usr/bin/chrome",
    };
    for (const flag of REFUSED_BESIDE_CDP) {
      expect(typed, flag).toHaveProperty([flag]);
      const flags = { cdp: CDP, [flag]: typed[flag] } as FlagValues;
      expect(() => {
        parseOpenOptions(flags);
        sessionFlags(flags);
      }, flag).toThrow(/--cdp/);
    }
  });

  it("leaves out a default the command doesn't declare", () => {
    // Nothing was dropped: the default couldn't have reached this command.
    const cfg = config({ device: "iPhone 13", storageState: "auth.json" });
    const noEmulation = new Set(["cdp", "storage-state"]);
    expect(droppedByCdp({ cdp: CDP }, cfg, noEmulation)).toEqual([
      { key: "storageState", reuses: "session" },
    ]);
  });

  it("leaves out a `false` boolean, which dropping changes nothing", () => {
    const cfg = config({ headful: false, viewport: "1280x800" });
    expect(droppedByCdp({ cdp: CDP }, cfg, ALL)).toEqual([
      { key: "viewport", reuses: "window" },
    ]);
  });

  it("ignores defaults --cdp doesn't exclude", () => {
    const cfg = config({
      format: "json",
      annotate: false,
      rules: ["image-alt"],
    });
    expect(droppedByCdp({ cdp: CDP }, cfg, ALL)).toEqual([]);
  });

  it("doesn't name a config initScript a typed --init-script replaced", () => {
    const values: Record<string, unknown> = {
      cdp: CDP,
      "init-script": "mine.js",
    };
    const cfg = config({ initScript: "a11y/hide.js" });
    mergeDefaults(values, cfg, ALL);
    expect(droppedByCdp(values, cfg, ALL)).toEqual([]);
  });

  it("names a config initScript --cdp kept out, and how to run one", () => {
    const values: Record<string, unknown> = { cdp: CDP };
    const cfg = config({ initScript: "a11y/hide.js", device: "iPhone 13" });
    mergeDefaults(values, cfg, ALL);
    const dropped = droppedByCdp(values, cfg, ALL);
    expect(dropped).toEqual([
      { key: "initScript", reuses: "nothing" },
      { key: "device", reuses: "window" },
    ]);
    expect(cdpDroppedDefaultsWarning(dropped, "a11y.config.json")).toBe(
      "real-a11y: warning: --cdp ignores `device` from a11y.config.json — it uses the attached browser's own window.\n" +
        "real-a11y: warning: --cdp ignores `initScript` from a11y.config.json — a config can't run a script in your own browser; pass --init-script to run one.\n",
    );
  });
});

describe("cdpDroppedDefaultsWarning", () => {
  it("names a dropped session and says what that audits", () => {
    expect(
      cdpDroppedDefaultsWarning(
        [
          { key: "device", reuses: "window" },
          { key: "storageState", reuses: "session" },
        ],
        "a11y.config.json",
      ),
    ).toBe(
      "real-a11y: warning: --cdp ignores `device` and `storageState` from a11y.config.json — it uses the attached browser's own window and session.\n" +
        "  a browser that isn't signed in (a fresh remote one, say) audits the logged-out page.\n",
    );
  });

  it("is one line when only window settings were dropped", () => {
    expect(
      cdpDroppedDefaultsWarning(
        [
          { key: "device", reuses: "window" },
          { key: "viewport", reuses: "window" },
          { key: "headful", reuses: "window" },
        ],
        "ci.config.json",
      ),
    ).toBe(
      "real-a11y: warning: --cdp ignores `device`, `viewport` and `headful` from ci.config.json — it uses the attached browser's own window.\n",
    );
  });

  it("names the language and time zone the attached browser keeps", () => {
    expect(
      cdpDroppedDefaultsWarning(
        [
          { key: "timezoneId", reuses: "time zone" },
          { key: "device", reuses: "window" },
          { key: "locale", reuses: "language" },
        ],
        "a11y.config.json",
      ),
    ).toBe(
      "real-a11y: warning: --cdp ignores `timezoneId`, `device` and `locale` from a11y.config.json — it uses the attached browser's own window, language and time zone.\n",
    );
  });

  it("speaks of the session alone when only storageState was dropped", () => {
    expect(
      cdpDroppedDefaultsWarning(
        [{ key: "storageState", reuses: "session" }],
        "a11y.config.json",
      ),
    ).toBe(
      "real-a11y: warning: --cdp ignores `storageState` from a11y.config.json — it uses the attached browser's own session.\n" +
        "  a browser that isn't signed in (a fresh remote one, say) audits the logged-out page.\n",
    );
  });

  it("is empty for nothing dropped", () => {
    expect(cdpDroppedDefaultsWarning([], "a11y.config.json")).toBe("");
  });
});

describe("resolveConfig", () => {
  it("discovers via --config and memoizes by path; --no-config skips", () => {
    clearConfigCache();
    const file = writeConfig({ urls: PAGES, defaults: { device: "X" } });
    const a = resolveConfig({ config: file });
    const b = resolveConfig({ config: file });
    expect(a?.config).toBe(b?.config); // same instance — memoized, one parse
    expect(a?.path).toBe(resolve(file));
    expect(resolveConfig({ "no-config": true })).toBeUndefined();
  });
});

describe("configSource", () => {
  it("reports --config as the source, unresolved", () => {
    // The path stays as given; `describeConfigSource` is what absolutises it,
    // so the two concerns don't have to agree about cwd.
    expect(configSource({ config: "./custom.json" })).toEqual({
      kind: "flag",
      path: "./custom.json",
    });
  });

  it("reports --no-config as skipped, and --config wins over it", () => {
    expect(configSource({ "no-config": true })).toEqual({ kind: "skipped" });
    expect(configSource({ config: "x.json", "no-config": true }).kind).toBe(
      "flag",
    );
  });

  it("distinguishes discovered from absent, and names the path it checked", () => {
    const cwd = process.cwd();
    const dir = mkdtempSync(join(tmpdir(), "real-a11y-src-"));
    try {
      process.chdir(dir);
      const absent = configSource({});
      expect(absent.kind).toBe("absent");
      // The absolute path is the whole point — it is what tells a user their
      // config is real but somewhere else.
      expect(absent).toMatchObject({ searched: resolve(CONFIG_FILENAME) });

      writeFileSync(join(dir, CONFIG_FILENAME), "{}");
      expect(configSource({})).toEqual({
        kind: "discovered",
        path: CONFIG_FILENAME,
      });
    } finally {
      process.chdir(cwd);
    }
  });

  it("does not walk upward — a config in the parent is still absent", () => {
    // The documented v1 limitation, pinned. If an upward walk is ever added,
    // this test is the place that says the behaviour changed on purpose.
    const cwd = process.cwd();
    const parent = mkdtempSync(join(tmpdir(), "real-a11y-up-"));
    const child = join(parent, "nested");
    mkdirSync(child);
    writeFileSync(join(parent, CONFIG_FILENAME), "{}");
    try {
      process.chdir(child);
      expect(configSource({}).kind).toBe("absent");
    } finally {
      process.chdir(cwd);
    }
  });
});

describe("describeConfigSource", () => {
  it("absolutises every path it prints", () => {
    // A relative path is exactly as useless as printing nothing here: the user
    // already believes they have "a11y.config.json".
    const flag = describeConfigSource({ kind: "flag", path: "./custom.json" });
    expect(flag).toContain(resolve("./custom.json"));
    expect(flag).toContain("--config");

    const found = describeConfigSource({
      kind: "discovered",
      path: CONFIG_FILENAME,
    });
    expect(found).toContain(resolve(CONFIG_FILENAME));
    expect(found).toContain("auto-discovered");
  });

  it("names the built-in defaults when discovery was skipped", () => {
    expect(describeConfigSource({ kind: "skipped" })).toMatch(
      /--no-config.*built-in defaults/,
    );
  });

  it("the absent line carries the path, the rule, AND the way out", () => {
    // All three, because each answers a different question: where did you look,
    // why won't looking elsewhere help, and what do I do now. This is the line
    // the whole change exists for.
    const out = describeConfigSource({
      kind: "absent",
      searched: "/work/app/a11y.config.json",
    });
    expect(out).toContain("/work/app/a11y.config.json");
    expect(out).toMatch(/does not walk upward/);
    expect(out).toMatch(/--config <file>/);
  });
});

describe("DEFAULTABLE_FLAGS lockstep", () => {
  it("every defaultable flag is a real parseArgs flag on some command", () => {
    const declared = new Set<string>();
    for (const spec of Object.values(COMMANDS)) {
      for (const key of Object.keys(spec.options)) declared.add(key);
    }
    for (const flag of DEFAULTABLE_FLAGS) {
      expect(declared.has(flag), `${flag} is not a declared flag`).toBe(true);
    }
  });
});

describe("field-value defaults (ADR-0001)", () => {
  const cfg = (defaults: A11yConfig["defaults"]): A11yConfig => ({
    urls: [],
    defaults,
    dir: "/repo",
  });

  it("loads redactInput and values as booleans, and rejects anything else", () => {
    const file = writeConfig({ defaults: { redactInput: true, values: true } });
    expect(loadConfig(file).defaults).toEqual({
      redactInput: true,
      values: true,
    });
    expect(() =>
      loadConfig(writeConfig({ defaults: { redactInput: "yes" } })),
    ).toThrow(/defaults\.redactInput must be true or false/);
  });

  it("seeds --redact-input on every command that reads a page", () => {
    for (const command of [
      "tree",
      "tabs",
      "list",
      "audit",
      "type",
      "snapshot",
    ]) {
      const values: Record<string, unknown> = {};
      mergeDefaults(
        values,
        cfg({ redactInput: true }),
        new Set(Object.keys(COMMANDS[command].options)),
      );
      expect(values["redact-input"], command).toBe(true);
    }
  });

  it("seeds --values only where a persisted output takes it: snapshot", () => {
    const snapshot: Record<string, unknown> = {};
    mergeDefaults(
      snapshot,
      cfg({ values: true }),
      new Set(Object.keys(COMMANDS.snapshot.options)),
    );
    expect(snapshot.values).toBe(true);
    const tree: Record<string, unknown> = {};
    mergeDefaults(
      tree,
      cfg({ values: true }),
      new Set(Object.keys(COMMANDS.tree.options)),
    );
    expect(tree.values).toBeUndefined();
  });
});
