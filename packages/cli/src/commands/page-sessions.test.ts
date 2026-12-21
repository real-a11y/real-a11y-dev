import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FlagValues } from "../args.js";
import type { ConfigPage } from "../config.js";

const created: { storageState?: string; allowedOrigins?: string[] }[] = [];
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

const { assertPageStorageStatesHonoured, pageStorageStateOf, resolvePageList } =
  await import("./common.js");
const { byStorageState, storageStatesOf } = await import("./page-sessions.js");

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

describe("assertPageStorageStatesHonoured", () => {
  const pages = [
    { name: "home" },
    { name: "dashboard", storageState: "/abs/member.json" },
  ];

  it("refuses a page's own state beside --cdp", () => {
    expect(() =>
      assertPageStorageStatesHonoured(pages, { cdp: "http://localhost:9222" }),
    ).toThrow(
      'page "dashboard" sets its own storageState, which --cdp can\'t honour.',
    );
  });

  it("refuses a page's own state beside --session, null included", () => {
    expect(() =>
      assertPageStorageStatesHonoured(
        [{ name: "sign-in", storageState: null }],
        { session: "s" },
      ),
    ).toThrow(
      'page "sign-in" sets its own storageState, which --session can\'t honour.',
    );
  });

  it("lets a page list with no state of its own through", () => {
    expect(() =>
      assertPageStorageStatesHonoured([{ name: "home" }], {
        cdp: "http://localhost:9222",
        session: "s",
      }),
    ).not.toThrow();
    expect(() => assertPageStorageStatesHonoured(pages, {})).not.toThrow();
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

describe("byStorageState", () => {
  it("opens one session per distinct state, each pinned to its own pages' origins", async () => {
    const member = stateFile("member.json");
    const customer = stateFile("customer.json");
    const targets = [
      target("http://app.test/dashboard"),
      target("http://app.test/login", { storageState: null }),
      target("http://other.test/account", { storageState: customer }),
      target("http://app.test/settings"),
    ];
    const sessions = byStorageState(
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
    const sessions = byStorageState(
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
