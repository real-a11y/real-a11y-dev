import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FlagValues } from "../args.js";
import type { ConfigPage } from "../config.js";

const created: {
  storageState?: string;
  allowedOrigins?: string[];
  initScripts?: { label: string; source: string }[];
}[] = [];
const closed: number[] = [];

vi.mock("../session.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../session.js")>();
  return {
    ...actual,
    createSession: vi.fn(
      async (flags: { storageState?: string; allowedOrigins?: string[] }) => {
        const index = created.length;
        created.push(flags);
        return { index, close: async () => void closed.push(index) };
      },
    ),
  };
});

const {
  assertPageSessionsHonoured,
  pageInitScriptsOf,
  pageStorageStateOf,
  resolvePageList,
} = await import("./common.js");
const { byPageSession, storageStatesOf } = await import("./page-sessions.js");

function scriptFile(name: string, source = `void 0;`): string {
  const dir = mkdtempSync(join(tmpdir(), "real-a11y-ps-"));
  const file = join(dir, name);
  writeFileSync(file, source);
  return file;
}

function stateFile(name = "auth.json"): string {
  const dir = mkdtempSync(join(tmpdir(), "real-a11y-ps-"));
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify({ cookies: [], origins: [] }));
  return file;
}

const target = (url: string, page: Partial<ConfigPage> = {}) => ({
  url,
  name: url,
  fileApproved: false,
  page: { name: url, url, ...page },
});

beforeEach(() => {
  created.length = 0;
  closed.length = 0;
});

describe("pageStorageStateOf", () => {
  const member = "/abs/member.json";
  const typed = "/abs/typed.json";

  it("takes the page's own state over the config default", () => {
    const flags: FlagValues = { "storage-state": member };
    const seeded = new Set(["storage-state"]);
    expect(pageStorageStateOf({}, flags, seeded)).toBe(member);
    expect(
      pageStorageStateOf({ storageState: "/abs/c.json" }, flags, seeded),
    ).toBe("/abs/c.json");
    // null reads the page signed out, whatever the default says.
    expect(pageStorageStateOf({ storageState: null }, flags, seeded)).toBe(
      undefined,
    );
  });

  it("lets a typed --storage-state override every page, as a typed --root does", () => {
    const flags: FlagValues = { "storage-state": typed };
    const none = new Set<string>();
    expect(pageStorageStateOf({}, flags, none)).toBe(typed);
    expect(pageStorageStateOf({ storageState: null }, flags, none)).toBe(typed);
    expect(
      pageStorageStateOf({ storageState: "/abs/c.json" }, flags, none),
    ).toBe(typed);
  });

  it("reads signed out when nothing sets a state", () => {
    expect(pageStorageStateOf({}, {}, new Set())).toBe(undefined);
  });
});

describe("assertPageSessionsHonoured", () => {
  const pages = [
    { name: "home" },
    { name: "dashboard", storageState: "/abs/member.json" },
  ];

  it("refuses a page's own state beside --cdp", () => {
    expect(() =>
      assertPageSessionsHonoured(pages, { cdp: "http://localhost:9222" }),
    ).toThrow(
      'page "dashboard" sets its own storageState, which --cdp can\'t honour.',
    );
  });

  it("refuses a page's own state beside --session, null included", () => {
    expect(() =>
      assertPageSessionsHonoured([{ name: "sign-in", storageState: null }], {
        session: "s",
      }),
    ).toThrow(
      'page "sign-in" sets its own storageState, which --session can\'t honour.',
    );
  });

  it("lets a page list with no state of its own through", () => {
    expect(() =>
      assertPageSessionsHonoured([{ name: "home" }], {
        cdp: "http://localhost:9222",
        session: "s",
      }),
    ).not.toThrow();
    expect(() => assertPageSessionsHonoured(pages, {})).not.toThrow();
  });
});

describe("A11Y_PAGES storageState", () => {
  let prev: string | undefined;
  beforeEach(() => {
    prev = process.env.A11Y_PAGES;
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.A11Y_PAGES;
    else process.env.A11Y_PAGES = prev;
  });

  it("resolves a path against the working directory, and keeps null", () => {
    process.env.A11Y_PAGES = JSON.stringify([
      { name: "a", url: "http://x/a", storageState: "auth/member.json" },
      { name: "b", url: "http://x/b", storageState: null },
      { name: "c", url: "http://x/c" },
    ]);
    const { pages } = resolvePageList([], { "no-config": true });
    expect(pages[0].storageState).toBe(resolve("auth/member.json"));
    expect(pages[1].storageState).toBeNull();
    expect("storageState" in pages[2]).toBe(false);
  });

  it("rejects a value that is neither a path nor null", () => {
    process.env.A11Y_PAGES = JSON.stringify([
      { name: "a", url: "http://x/a", storageState: 1 },
    ]);
    expect(() => resolvePageList([], { "no-config": true })).toThrow(
      "A11Y_PAGES[0].storageState must be a path to a saved session, or null to read the page signed out",
    );
  });
});

describe("storageStatesOf", () => {
  it("validates each file before any browser launches", () => {
    expect(() =>
      storageStatesOf(
        [target("http://x/a", { storageState: "/nope/missing.json" })],
        {},
        new Set(),
      ),
    ).toThrow("storage state file not found");
  });
});

describe("byPageSession", () => {
  it("opens one session per distinct state, each pinned to its own pages' origins", async () => {
    const member = stateFile("member.json");
    const customer = stateFile("customer.json");
    const targets = [
      target("http://app.test/dashboard"),
      target("http://app.test/login", { storageState: null }),
      target("http://other.test/account", { storageState: customer }),
      target("http://app.test/settings"),
    ];
    const sessions = byPageSession(
      targets,
      { "storage-state": member },
      new Set(["storage-state"]),
    );
    const got = [];
    for (const t of targets) got.push(await sessions.sessionFor(t));

    // Opened in config order, the first time a page needs each.
    expect(created.map((c) => c.storageState)).toEqual([
      member,
      undefined,
      customer,
    ]);
    expect(created[0].allowedOrigins).toEqual(["http://app.test"]);
    expect(created[1].allowedOrigins).toBeUndefined();
    expect(created[2].allowedOrigins).toEqual(["http://other.test"]);
    expect(got.map((g) => g.authenticated)).toEqual([true, false, true, true]);
    // The two member pages share one session.
    expect(got[3].session).toBe(got[0].session);

    await sessions.close();
    expect(closed.sort()).toEqual([0, 1, 2]);
  });

  it("opens the one session a run always opened when every page shares a state", async () => {
    const member = stateFile();
    const targets = [target("http://app.test/a"), target("http://app.test/b")];
    const sessions = byPageSession(
      targets,
      { "storage-state": member, "audit-origin": "https://cdn.test" },
      new Set(),
    );
    for (const t of targets) await sessions.sessionFor(t);
    expect(created).toHaveLength(1);
    expect(created[0].storageState).toBe(member);
    expect(created[0].allowedOrigins).toEqual([
      "https://cdn.test",
      "http://app.test",
    ]);
  });
});

describe("pageInitScriptsOf", () => {
  const run = "/repo/a11y/hide-dev-overlay.js";
  const own = "/repo/a11y/orders-empty.js";

  it("runs the default's script, then the page's own", () => {
    const flags: FlagValues = { "init-script": run };
    const seeded = new Set(["init-script"]);
    expect(pageInitScriptsOf({}, flags, seeded)).toEqual([run]);
    expect(pageInitScriptsOf({ initScript: own }, flags, seeded)).toEqual([
      run,
      own,
    ]);
    expect(pageInitScriptsOf({ initScript: null }, flags, seeded)).toEqual([]);
  });

  it("keeps a typed --init-script on a page that leaves the default out", () => {
    const flags: FlagValues = { "init-script": run };
    expect(pageInitScriptsOf({ initScript: null }, flags, new Set())).toEqual([
      run,
    ]);
    expect(pageInitScriptsOf({ initScript: own }, flags, new Set())).toEqual([
      run,
      own,
    ]);
  });

  it("runs only the page's own when the run has none", () => {
    expect(pageInitScriptsOf({ initScript: own }, {}, new Set())).toEqual([
      own,
    ]);
    expect(pageInitScriptsOf({}, {}, new Set())).toEqual([]);
  });
});

describe("assertPageSessionsHonoured: initScript", () => {
  it("refuses a page's own initScript under --session, naming the page", () => {
    for (const initScript of ["/repo/a.js", null]) {
      expect(() =>
        assertPageSessionsHonoured(
          [{ name: "home" }, { name: "orders", initScript }],
          { session: "dev" },
        ),
      ).toThrow(
        'page "orders" sets its own initScript, which --session can\'t honour.',
      );
    }
  });

  it("refuses a page's own initScript under --cdp: a config's script never runs in the user's browser", () => {
    expect(() =>
      assertPageSessionsHonoured(
        [{ name: "orders", initScript: "/repo/a.js" }],
        { cdp: "http://localhost:9222" },
      ),
    ).toThrow('page "orders" sets its own initScript, which --cdp won\'t run.');
    // `null` asks for no script, which --cdp already gives it.
    expect(() =>
      assertPageSessionsHonoured([{ name: "raw", initScript: null }], {
        cdp: "http://localhost:9222",
      }),
    ).not.toThrow();
  });
});

describe("byPageSession: init scripts", () => {
  it("opens one session per distinct list of scripts, each read before launch", async () => {
    const hide = scriptFile("hide.js", `sessionStorage.setItem("a", "1");`);
    const empty = scriptFile("empty.js", `sessionStorage.setItem("b", "1");`);
    const targets = [
      target("http://app.test/"),
      target("http://app.test/orders", { initScript: empty }),
      target("http://app.test/raw", { initScript: null }),
      target("http://app.test/about"),
    ];
    const sessions = byPageSession(
      targets,
      { "init-script": hide },
      new Set(["init-script"]),
    );
    const got = [];
    for (const t of targets) got.push(await sessions.sessionFor(t));
    expect(created.map((c) => c.initScripts?.map((s) => s.source))).toEqual([
      [`sessionStorage.setItem("a", "1");`],
      [
        `sessionStorage.setItem("a", "1");`,
        `sessionStorage.setItem("b", "1");`,
      ],
      undefined,
    ]);
    expect(got[3].session).toBe(got[0].session);
    await sessions.close();
  });

  it("fails before any session opens when a script is missing or doesn't parse", () => {
    const broken = scriptFile("broken.js", `if (`);
    for (const [initScript, message] of [
      ["/nope/missing.js", "init script not found: /nope/missing.js"],
      [broken, `init script does not parse: ${broken}`],
    ] as const) {
      expect(() =>
        byPageSession(
          [target("http://app.test/", { initScript })],
          {},
          new Set(),
        ),
      ).toThrow(message);
    }
    expect(created).toHaveLength(0);
  });
});
