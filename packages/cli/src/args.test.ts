import { describe, expect, it } from "vitest";

import {
  COMMANDS,
  parseChannel,
  parseFailOn,
  parseFormat,
  parseListCategory,
  parseOnly,
  parseOpenOptions,
  parsePort,
  parseStepSettle,
  inputPolicy,
  DEFAULT_STEP_SETTLE_MS,
  parseRules,
  isNativeCommand,
  nativeCommands,
  rootHelp,
} from "./args.js";
import { CliError } from "./exit.js";

describe("parsePort", () => {
  it("leaves an unset port unset", () => {
    expect(parsePort(undefined)).toBeUndefined();
  });

  it("takes 0 to 65535", () => {
    expect(parsePort("0")).toBe(0);
    expect(parsePort("9324")).toBe(9324);
    expect(parsePort("65535")).toBe(65535);
  });

  it.each(["65536", "-1", "80.5", "abc", "", " 80", "0x50", "1e3"])(
    "refuses %j",
    (value) => {
      expect(() => parsePort(value)).toThrow(CliError);
    },
  );

  it("refuses a flag given with no value", () => {
    expect(() => parsePort(true)).toThrow(/--port expects/);
  });
});

describe("parseRules", () => {
  it("accepts a valid csv subset", () => {
    expect(parseRules("image-alt, heading-order")).toEqual([
      "image-alt",
      "heading-order",
    ]);
  });

  it("returns undefined (= all rules) when omitted", () => {
    expect(parseRules(undefined)).toBeUndefined();
  });

  it("lists every valid rule on an unknown one", () => {
    expect(() => parseRules("imgalt")).toThrow(/no-unlabeled-interactive/);
  });
});

describe("parseFailOn / parseFormat", () => {
  it("applies per-command defaults", () => {
    expect(parseFailOn(undefined, "error")).toBe("error");
    expect(parseFailOn("never", "error")).toBe("never");
    expect(() => parseFailOn("any", "error")).toThrow(CliError);
  });

  it("validates formats against the shipped list", () => {
    expect(parseFormat(undefined, ["pretty", "json"])).toBe("pretty");
    expect(() => parseFormat("sarif", ["pretty", "json"])).toThrow(
      /pretty \| json/,
    );
  });
});

describe("the producer axis is gone", () => {
  it("no command declares --producer", () => {
    // Each surface has exactly one correct producer now, so there is nothing
    // to choose — and a flag that silently did nothing would be worse.
    for (const [name, spec] of Object.entries(COMMANDS)) {
      expect(
        spec.options,
        `${name} still declares --producer`,
      ).not.toHaveProperty("producer");
      expect(spec.help, `${name}'s help still mentions --producer`).not.toMatch(
        /--producer/,
      );
    }
  });

  it("declares --root on every command that reads a tree, and no other", () => {
    // The native reads cut Chromium's tree at the element. `tabs` and
    // `timeline`, the two in-page walks, start their walk there.
    const withRoot = Object.entries(COMMANDS)
      .filter(([, spec]) => "root" in spec.options)
      .map(([name]) => name);
    expect(withRoot.sort()).toEqual([
      "audit",
      "inspect",
      "list",
      "outline",
      "tabs",
      "timeline",
      "tree",
    ]);
  });

  it("declares --exclude on every command that reads a tree, the act commands too", () => {
    // `snapshot` refuses it by name: each page's list is the config's.
    // `timeline` reads no tree.
    const withExclude = Object.entries(COMMANDS)
      .filter(([, spec]) => "exclude" in spec.options)
      .map(([name]) => name);
    expect(withExclude.sort()).toEqual([
      "audit",
      "click",
      "focus",
      "inspect",
      "interact",
      "list",
      "outline",
      "tabs",
      "tree",
      "type",
    ]);
    for (const [name, spec] of Object.entries(COMMANDS)) {
      const listed = /^ {2}--exclude </m.test(spec.help);
      expect(listed, name).toBe(withExclude.includes(name));
    }
  });

  it("keeps defaults.root from arriving as audit's --root", () => {
    // `audit` reads `defaults.root` per page, under each page's own
    // `rootSelector`. Seeded as `--root` it would read as typed, and override
    // every page's selector. (`snapshot` declares no `root` to seed.)
    expect(COMMANDS.audit.excludeDefaults).toContain("root");
    // A single-page read has no per-page selector to protect.
    for (const name of ["inspect", "tree", "outline", "list", "tabs"]) {
      expect(COMMANDS[name].excludeDefaults ?? [], name).not.toContain("root");
    }
  });

  it("derives the native set from the table, so it can't drift", () => {
    // This is what turns `--root` on an act command into an explanation
    // rather than "Unknown option". A hand-written second copy is exactly the
    // drift the surface extraction exists to prevent — so it reads
    // `producers`. The native commands without the flag are the act commands
    // and `snapshot`, which reads each page at its own configured root.
    const withoutRoot = nativeCommands().filter(
      (name) => !("root" in COMMANDS[name].options),
    );
    expect(withoutRoot.sort()).toEqual([
      "click",
      "focus",
      "interact",
      "snapshot",
      "type",
    ]);
    expect(isNativeCommand("tabs")).toBe(false);
    expect(isNativeCommand("audit")).toBe(true);
    // An unknown name is not native — the safe direction: it falls through to
    // the parser rather than claiming a scope refusal for a command that
    // doesn't exist.
    expect(isNativeCommand("nope")).toBe(false);
  });

  it("gives every command exactly one producer, or none", () => {
    for (const [name, spec] of Object.entries(COMMANDS)) {
      expect(
        spec.producers.length,
        `${name} declares ${spec.producers.length} producers`,
      ).toBeLessThanOrEqual(1);
    }
    // `tabs` and `timeline` are the DOM holdouts (ADR-0002 names the
    // second); nothing else reads the in-page walk.
    const dom = Object.entries(COMMANDS)
      .filter(([, s]) => s.producers.includes("dom"))
      .map(([n]) => n);
    expect(dom.sort()).toEqual(["tabs", "timeline"]);
  });
});

describe("parseOnly", () => {
  it("returns undefined (= full report) when omitted", () => {
    expect(parseOnly(undefined)).toBeUndefined();
  });

  it("accepts the two axes", () => {
    expect(parseOnly("findings")).toBe("findings");
    expect(parseOnly("views")).toBe("views");
  });

  it("rejects anything else, naming the valid values", () => {
    expect(() => parseOnly("a11y-trees")).toThrow(CliError);
    expect(() => parseOnly("a11y-trees")).toThrow(/findings \| views/);
    // A bare `--only` (boolean true from parseArgs) is not a valid axis.
    expect(() => parseOnly(true)).toThrow(CliError);
  });
});

describe("parseOpenOptions", () => {
  it("parses viewport WxH", () => {
    expect(parseOpenOptions({ viewport: "1280x800" }).viewport).toEqual({
      width: 1280,
      height: 800,
    });
    expect(() => parseOpenOptions({ viewport: "big" })).toThrow(/WIDTHxHEIGHT/);
  });

  it("validates wait states", () => {
    expect(parseOpenOptions({ "wait-until": "networkidle" }).waitUntil).toBe(
      "networkidle",
    );
    expect(() => parseOpenOptions({ "wait-until": "ready" })).toThrow(CliError);
  });

  it("clamps settle and timeout to their caps", () => {
    expect(parseOpenOptions({ settle: "99999999" }).settleMs).toBe(30_000);
    expect(parseOpenOptions({ timeout: "999999" }).timeoutMs).toBe(120_000);
    expect(() => parseOpenOptions({ timeout: "-4" })).toThrow(CliError);
  });

  it("rejects empty and zero timeouts — 0 means wait-forever in Playwright", () => {
    expect(() => parseOpenOptions({ timeout: "" })).toThrow(CliError);
    expect(() => parseOpenOptions({ timeout: "  " })).toThrow(CliError);
    expect(() => parseOpenOptions({ timeout: "0" })).toThrow(CliError);
    expect(parseOpenOptions({ settle: "0" }).settleMs).toBe(0);
  });

  it("rejects emulation flags over --cdp", () => {
    expect(() =>
      parseOpenOptions({ cdp: "http://localhost:9222", device: "iPhone 13" }),
    ).toThrow(/--cdp/);
  });

  it("lets an empty --device stand beside --cdp, as it always has", () => {
    expect(() =>
      parseOpenOptions({ cdp: "http://localhost:9222", device: "" }),
    ).not.toThrow();
  });

  it("passes --locale and --timezone-id through as given", () => {
    expect(
      parseOpenOptions({ locale: "fr-FR", "timezone-id": "Asia/Tokyo" }),
    ).toMatchObject({ locale: "fr-FR", timezoneId: "Asia/Tokyo" });
    expect(parseOpenOptions({})).not.toHaveProperty("locale");
    expect(parseOpenOptions({})).not.toHaveProperty("timezoneId");
  });

  it.each([{ locale: "fr-FR" }, { "timezone-id": "Asia/Tokyo" }])(
    "rejects %o over --cdp, naming both flags",
    (flag) => {
      expect(() =>
        parseOpenOptions({ cdp: "http://localhost:9222", ...flag }),
      ).toThrow(
        "--cdp reuses a running browser — it can't be combined with --headful, --device, --viewport, --locale, or --timezone-id.",
      );
    },
  );

  it("rejects --chrome-path combined with --cdp", () => {
    expect(() =>
      parseOpenOptions({
        cdp: "http://localhost:9222",
        "chrome-path": "/usr/bin/chrome",
      }),
    ).toThrow(/--chrome-path/);
  });

  it("allows --chrome-path without --cdp", () => {
    expect(() =>
      parseOpenOptions({ "chrome-path": "/usr/bin/chrome" }),
    ).not.toThrow();
  });

  it("rejects an empty --cdp rather than launching a fresh browser", () => {
    // `--cdp "$UNSET"` — the session used to treat "" as no --cdp and launch
    // locally, after the flag had already dropped the config's session.
    expect(() => parseOpenOptions({ cdp: "" })).toThrow(
      "--cdp needs an endpoint, and got an empty value.",
    );
  });
});

describe("parseListCategory", () => {
  it("accepts the six categories, rejects the rest", () => {
    expect(parseListCategory("landmark")).toBe("landmark");
    expect(() => parseListCategory("widgets")).toThrow(/heading, link/);
    expect(() => parseListCategory(undefined)).toThrow(CliError);
  });
});

describe("parseChannel", () => {
  it("returns undefined when --channel wasn't passed at all", () => {
    expect(parseChannel(undefined)).toBeUndefined();
  });

  it("accepts the four Chrome for Testing channels", () => {
    expect(parseChannel("stable")).toBe("stable");
    expect(parseChannel("beta")).toBe("beta");
    expect(parseChannel("dev")).toBe("dev");
    expect(parseChannel("canary")).toBe("canary");
  });

  it("rejects anything else", () => {
    expect(() => parseChannel("nightly")).toThrow(CliError);
    expect(() => parseChannel("nightly")).toThrow(
      /stable \| beta \| dev \| canary/,
    );
  });
});

describe("COMMANDS.install", () => {
  it("is registered with no positional usage and shows up in root help", () => {
    expect(COMMANDS.install).toBeDefined();
    expect(COMMANDS.install.summary).toMatch(/Chrome for Testing/);
    expect(rootHelp()).toContain("install");
    expect(rootHelp()).not.toMatch(/install <url>/);
  });
});

describe("parseStepSettle", () => {
  it("defaults to the shared debounce when the flag is absent", () => {
    expect(parseStepSettle({})).toBe(DEFAULT_STEP_SETTLE_MS);
    expect(DEFAULT_STEP_SETTLE_MS).toBe(200);
  });

  it("takes an explicit value, including 0 to opt out", () => {
    expect(parseStepSettle({ "step-settle": "750" })).toBe(750);
    // 0 is meaningful, not "unset" — a caller that wants the old immediate
    // read must be able to ask for it.
    expect(parseStepSettle({ "step-settle": "0" })).toBe(0);
  });

  it("caps a runaway value rather than hanging the run", () => {
    expect(parseStepSettle({ "step-settle": "99999999" })).toBe(30_000);
  });

  it("rejects nonsense instead of silently falling back to the default", () => {
    // Silently defaulting would turn a typo into a run that looks fine and
    // waits the wrong amount.
    expect(() => parseStepSettle({ "step-settle": "soon" })).toThrow(CliError);
    expect(() => parseStepSettle({ "step-settle": "-1" })).toThrow(CliError);
    expect(() => parseStepSettle({ "step-settle": "1.5" })).toThrow(CliError);
    // Number("") === 0, so an unset shell var must not read as "no wait".
    expect(() => parseStepSettle({ "step-settle": "" })).toThrow(CliError);
  });
});

describe("FlagValue covers what parseArgs can actually produce", () => {
  it("every multiple:true flag is type string, so the array arm is complete", () => {
    // `FlagValue` carries exactly one array arm — `string[]`. That is only
    // sufficient while every repeatable flag is a string flag: a
    // `{ type: "boolean", multiple: true }` would have parseArgs hand back
    // `boolean[]`, which the union does not admit, and the failure would look
    // exactly like the one this file's `FlagValue` widening fixed — a type
    // quietly narrower than the runtime.
    //
    // Asserted over the declaration space rather than the flags that happen to
    // be repeatable today, because the original bug survived precisely by being
    // checked against known cases instead of against what the parser can emit.
    const repeatable: string[] = [];
    for (const [command, spec] of Object.entries(COMMANDS)) {
      for (const [flag, opt] of Object.entries(spec.options)) {
        if (opt?.multiple !== true) continue;
        repeatable.push(`${command} --${flag}`);
        expect(opt.type, `${command} --${flag} is repeatable`).toBe("string");
      }
    }
    // Guard the guard: if the options tables stop being reachable this way, the
    // loop above would pass by iterating nothing.
    expect(repeatable.length).toBeGreaterThan(0);
  });
});

describe("field values (ADR-0001)", () => {
  it("every command that reads a page takes --redact-input; diff and install don't", () => {
    for (const [name, spec] of Object.entries(COMMANDS)) {
      const reads = spec.producers.length > 0;
      expect(
        "redact-input" in spec.options,
        `${name} ${reads ? "should" : "should not"} take --redact-input`,
      ).toBe(reads);
    }
  });

  it("--values is snapshot's alone: the live views always show values", () => {
    const withValues = Object.entries(COMMANDS)
      .filter(([, spec]) => "values" in spec.options)
      .map(([name]) => name);
    expect(withValues).toEqual(["snapshot"]);
  });

  it("inputPolicy: live values unless strict mode", () => {
    expect(inputPolicy({})).toEqual({ redactInput: false, liveValues: true });
    expect(inputPolicy({ "redact-input": true })).toEqual({
      redactInput: true,
      liveValues: false,
    });
  });

  it("the help says the typed text is hidden and the diff shows the field", () => {
    for (const name of ["interact", "type"]) {
      expect(COMMANDS[name].help).toMatch(/never echoed/);
      expect(COMMANDS[name].help).toContain("[redacted]");
      expect(COMMANDS[name].help).toContain("--redact-input");
    }
    expect(COMMANDS.tree.help).toContain('textbox "Email" = "jane@x.com"');
    expect(COMMANDS.snapshot.help).toContain("--values");
  });
});
