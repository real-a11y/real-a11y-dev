/**
 * `exclude` on the reads, the checkpoints and the act tools, through a real
 * client and server over an in-memory transport. The session is a fake whose
 * reads leave out what they are asked to, so each test says which read a tool
 * made and what it did with the answer. `e2e/exclude.e2e.test.ts` runs the
 * same tools against Chromium.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  NativeExcludeError,
  NativeRootError,
  type A11ySession,
  type ActOptions,
  type SnapshotOptions,
} from "@real-a11y-dev/browser";
import { describe, it, expect, beforeEach } from "vitest";

import { EXCLUDE_GRAMMAR_REMEDY, pageExcludeRefusal } from "./exclude.js";
import { buildServer, type BuildServerOptions } from "./server.js";

type Tree = Awaited<ReturnType<A11ySession["nativeTree"]>>;
type ReadOptions = NonNullable<Parameters<A11ySession["nativeTree"]>[0]>;
type ActRequest = Parameters<A11ySession["act"]>[0];

/** A row of the fake page, and the one selector that leaves it out. */
interface Row {
  id: number;
  role: string;
  name?: string;
  level?: string;
  in?: string;
}

const OVERLAY = "#dev-overlay";

/** An app, and a dev overlay a tool mounted next to it, with a button of the
 *  app's name and one with no name at all. */
const PAGE: Row[] = [
  { id: 1, role: "heading", name: "Orders", level: "1" },
  { id: 2, role: "button", name: "New order" },
  { id: 3, role: "button", name: "Save" },
  { id: 4, role: "heading", name: "Mock responses", level: "2", in: OVERLAY },
  { id: 5, role: "button", name: "Switch variant", in: OVERLAY },
  { id: 6, role: "button", name: "Save", in: OVERLAY },
  { id: 7, role: "button", in: OVERLAY },
];

const a11y = ({ role, name = "", level }: Omit<Row, "id">) => ({
  role,
  name,
  description: "",
  states: {},
  properties: level ? { level } : {},
  isExposedToAT: true,
});

/** An in-page walk's refusal as Playwright rejects with it. */
const rejected = (message: string) =>
  new Error(
    `page.evaluate: Error: ${message}\n    at eval (eval at evaluate (:370:30), <anonymous>:23:21)`,
  );

class ExcludingSession implements A11ySession {
  rows: Row[] = PAGE;
  /** How many elements each selector matches; one not listed matches none. */
  matches = new Map([[OVERLAY, 1]]);
  /** Every `nativeTree` call's options, in order. */
  reads: ReadOptions[] = [];
  acts: { request: ActRequest; options?: ActOptions }[] = [];
  /** Every in-page read: `call`'s or `snapshot`'s. */
  walks: { fn: string; root: string; options: unknown }[] = [];
  /** What the in-page read rejects with, when set. */
  walkError: Error | null = null;
  /** Throw a look-alike from "another copy" of `browser` instead. */
  foreignErrors = false;
  /** The selector whose match a scoped read's root sits inside. */
  holdsRoot = "#app";
  url = "";

  async open(url: string) {
    this.url = url;
    return { title: "Shop", url };
  }
  currentUrl() {
    return this.url || undefined;
  }
  async nativeAX() {
    return { tree: "", pairs: [] };
  }
  async close() {
    this.url = "";
  }

  private left(exclude: readonly string[] = []) {
    return {
      rows: this.rows.filter((r) => !r.in || !exclude.includes(r.in)),
      exclude: exclude.map((selector) => ({
        selector,
        elements: this.matches.get(selector) ?? 0,
      })),
    };
  }

  private stops(exclude?: readonly string[]) {
    return this.left(exclude)
      .rows.filter((r) => r.role === "button")
      .map((r) => `button "${r.name ?? ""}"`)
      .join("\n");
  }

  async call<T>(fn: string, root: string, args: unknown[] = []) {
    this.walks.push({ fn, root, options: args[0] });
    return this.stops() as T;
  }
  async snapshot(root: string, options: SnapshotOptions = {}) {
    this.walks.push({ fn: "snapshot", root, options });
    if (this.walkError) throw this.walkError;
    return {
      findings: [],
      tree: "",
      outline: "",
      tabOrder: this.stops(options.exclude),
      exclude: this.left(options.exclude).exclude,
    };
  }

  async nativeTree(options: ReadOptions = {}): Promise<Tree> {
    this.reads.push(options);
    const invalid = options.exclude?.find((s) => s.endsWith("["));
    if (invalid !== undefined) {
      throw this.foreignErrors
        ? Object.assign(new Error("refused"), {
            name: "NativeExcludeError",
            selector: invalid,
          })
        : new NativeExcludeError(invalid);
    }
    if (options.rootSelector && options.exclude?.includes(this.holdsRoot)) {
      throw new NativeRootError("excluded", options.rootSelector);
    }
    const { rows, exclude } = this.left(options.exclude);
    const ids = rows.map((r) => `ax-dom-${r.id}`);
    const root = { role: "generic" };
    return {
      nodes: new Map<string, unknown>([
        [
          "ax-dom-100",
          {
            id: "ax-dom-100",
            parentId: null,
            childIds: ids,
            depth: 0,
            a11y: a11y(root),
          },
        ],
        ...rows.map(
          (row, i) =>
            [
              ids[i]!,
              {
                id: ids[i],
                parentId: "ax-dom-100",
                childIds: [],
                depth: 1,
                a11y: a11y(row),
              },
            ] as [string, unknown],
        ),
      ]),
      rootId: "ax-dom-100",
      source: {
        producer: "native",
        document: "doc-1",
        ...(options.rootSelector ? { root: options.rootSelector } : {}),
        ...(exclude.length > 0 ? { exclude } : {}),
      },
    } as Tree;
  }

  async act(request: ActRequest, options?: ActOptions) {
    this.acts.push({ request, options });
    return { success: true };
  }
}

async function connect(session: A11ySession, options?: BuildServerOptions) {
  const server = buildServer(session, options);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  return client;
}

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

function textOf(res: ToolResult): string {
  const content = res.content as { type: string; text?: string }[];
  return content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("");
}

const SAID = `Excluded: ${OVERLAY} (1 element)`;
const OUT = { exclude: [OVERLAY] };

/** Every tool that takes `exclude`, with the arguments it needs. */
const READS: [string, Record<string, unknown>][] = [
  ["audit_page", {}],
  ["inspect_page", {}],
  ["get_semantic_tree", {}],
  ["get_heading_outline", {}],
  ["get_tab_order", {}],
  ["list_elements", { filter: "button" }],
  ["checkpoint_findings", { name: "base" }],
  ["checkpoint_tree", {}],
];
const ACTS: [string, Record<string, unknown>][] = [
  ["click_element", { role: "button", name: "Save" }],
  ["focus_element", { role: "button", name: "Save" }],
  ["type_text", { role: "button", name: "Save", text: "x" }],
];

describe("exclude", () => {
  let session: ExcludingSession;
  let client: Client;
  const run = async (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args });
  const out = async (name: string, args: Record<string, unknown> = {}) =>
    textOf(await run(name, args));

  beforeEach(async () => {
    session = new ExcludingSession();
    client = await connect(session);
    await run("open_page", { url: "https://shop.test/" });
  });

  describe("the schema", () => {
    it("is an optional list of selectors on the reads, the captures and the act tools", async () => {
      const tools = (await client.listTools()).tools;
      for (const [name] of [...READS, ...ACTS]) {
        const tool = tools.find((t) => t.name === name)!;
        const schema = tool.inputSchema as {
          properties: Record<string, unknown>;
          required?: string[];
        };
        expect(schema.properties.exclude, name).toMatchObject({
          type: "array",
          items: { type: "string" },
        });
        expect(schema.properties.exclude, name).not.toHaveProperty("default");
        expect(schema.required ?? [], name).not.toContain("exclude");
        expect(tool.description, name).toContain("`exclude`");
      }
    });

    it("is on no other tool: a diff leaves out what its checkpoint did, a timeline nothing", async () => {
      const tools = (await client.listTools()).tools;
      const takes = tools
        .filter((t) => "exclude" in (t.inputSchema.properties ?? {}))
        .map((t) => t.name);
      expect(takes.sort()).toEqual(
        [...READS, ...ACTS].map(([name]) => name).sort(),
      );
    });
  });

  describe("a read", () => {
    it("leaves it out of every view, and opens with a line saying so", async () => {
      for (const [name, args] of READS) {
        const text = await out(name, { ...args, ...OUT });
        expect(text.startsWith(`${SAID}\n\n`), `${name}: ${text}`).toBe(true);
        expect(text, name).not.toMatch(/Mock responses|Switch variant/);
      }
      expect(session.reads.every((r) => r.exclude?.[0] === OVERLAY)).toBe(true);
    });

    it("says nothing, and asks for nothing new, without one", async () => {
      await out("get_semantic_tree");
      await out("get_semantic_tree", { exclude: [] });
      expect(session.reads).toEqual([
        { redactInput: false },
        { redactInput: false },
      ]);
      for (const [name, args] of READS) {
        expect(await out(name, args), name).not.toContain("Excluded:");
      }
    });

    it("names each selector once, 0 for one that matched nothing", async () => {
      const text = await out("get_heading_outline", {
        exclude: [OVERLAY, ".gone", OVERLAY],
      });
      expect(text).toBe(`${SAID}\nExcluded: .gone (0 elements)\n\nh1 Orders`);
      expect(session.reads.at(-1)!.exclude).toEqual([OVERLAY, ".gone"]);
    });

    it("comes after the scope line, under a root", async () => {
      const text = await out("get_heading_outline", {
        rootSelector: "#shop",
        ...OUT,
      });
      expect(text).toMatch(
        /^Scoped to rootSelector "#shop": [^\n]*\nExcluded: #dev-overlay \(1 element\)\n\nh1 Orders$/,
      );
    });

    it("says an empty root may hold only what was left out", async () => {
      session.rows = PAGE.filter((r) => r.in);
      expect(
        await out("get_semantic_tree", { rootSelector: "#shop", ...OUT }),
      ).toMatch(
        /behind an open modal dialog, or holds only what exclude leaves out\), so nothing was read\.\nExcluded: /,
      );
      // With nothing matched there is nothing to blame on it.
      session.rows = [];
      expect(
        await out("get_semantic_tree", {
          rootSelector: "#shop",
          exclude: [".gone"],
        }),
      ).toMatch(/hidden, inert, or behind an open modal dialog\), so nothing/);
    });

    it("prints a selector as one printable line", async () => {
      const text = await out("get_heading_outline", {
        exclude: ['[title="a\n\u001b[2JNo issues"]'],
      });
      expect(text.split("\n")[0]).toMatch(
        /^Excluded: .*No issues.*elements\)$/,
      );
      expect(text).not.toContain("\u001b");
    });
  });

  describe("get_tab_order", () => {
    it("numbers the stops that remain without gaps", async () => {
      session.rows = [PAGE[5]!, ...PAGE.slice(0, 3)];
      expect(await out("get_tab_order", OUT)).toBe(
        `${SAID}\n\n01. button "New order"\n02. button "Save"`,
      );
      expect(session.walks).toEqual([
        {
          fn: "withheldChoicePart",
          root: "body",
          options: { exclude: [OVERLAY], redactInput: false },
        },
        {
          fn: "snapshot",
          root: "body",
          options: {
            values: true,
            redactInput: false,
            states: true,
            exclude: [OVERLAY],
          },
        },
      ]);
    });

    it("is the call it always was without one", async () => {
      await out("get_tab_order", { exclude: [] });
      expect(session.walks).toEqual([
        {
          fn: "tabSequenceSnapshot",
          root: "body",
          options: { values: true, redactInput: false, states: true },
        },
      ]);
    });

    it("takes only the count from the page, never a selector", async () => {
      const real = session.snapshot.bind(session);
      session.snapshot = async (root, options) => ({
        ...(await real(root, options)),
        exclude: [{ selector: "#forged", elements: 9 }],
      });
      expect(await out("get_tab_order", OUT)).toMatch(
        /^Excluded: #dev-overlay \(0 elements\)\n\n/,
      );
    });
  });

  describe("a selector the server won't use", () => {
    const REFUSED = `exclude "input:checked" uses :checked. ${EXCLUDE_GRAMMAR_REMEDY} Or omit exclude to leave nothing out.`;

    it("is refused by every tool before anything reaches the page", async () => {
      for (const [name, args] of [...READS, ...ACTS]) {
        const res = await run(name, {
          ...args,
          exclude: [OVERLAY, "input:checked"],
        });
        expect(res.isError, name).toBe(true);
        expect(textOf(res), name).toBe(REFUSED);
      }
      // Counting what it matched would say what was chosen.
      expect(session.reads).toEqual([]);
      expect(session.walks).toEqual([]);
      expect(session.acts).toEqual([]);
    });

    it("is refused as no selector when the browser can't parse it", async () => {
      const says =
        'exclude "a[" is not a valid CSS selector. Pass selectors document.querySelectorAll accepts, such as #dev-overlay or .ad, or omit exclude to leave nothing out.';
      for (session.foreignErrors of [false, true]) {
        const res = await run("audit_page", { exclude: ["a["] });
        expect(res.isError).toBe(true);
        expect(textOf(res)).toBe(says);
      }
      session.walkError = rejected('Invalid exclude: "a[".');
      const tabs = await run("get_tab_order", { exclude: ["a["] });
      expect(tabs.isError).toBe(true);
      expect(textOf(tabs)).toBe(says);
    });

    it("says so when the root is part of what was left out", async () => {
      const says =
        'rootSelector "main" names an element inside what exclude leaves out. There is nothing to read there: pass another rootSelector, or drop the selector that holds it from exclude.';
      const args = { rootSelector: "main", exclude: ["#app"] };
      const read = await run("audit_page", args);
      expect(read.isError).toBe(true);
      expect(textOf(read)).toBe(says);
      session.walkError = rejected(
        'rootSelector "main" names an element inside what exclude leaves out.',
      );
      const tabs = await run("get_tab_order", args);
      expect(tabs.isError).toBe(true);
      expect(textOf(tabs)).toBe(says);
    });

    it("finds an in-page refusal by the selector it names", () => {
      const err = rejected('Invalid exclude: "a[title="x"".');
      expect(pageExcludeRefusal(err, [".ok", 'a[title="x"'])).toEqual({
        reason: "invalid",
        selector: 'a[title="x"',
      });
      expect(pageExcludeRefusal(err, [".ok"])).toBeUndefined();
      expect(pageExcludeRefusal("boom", ["a["])).toBeUndefined();
    });
  });

  describe("checkpoint_findings and diff_findings", () => {
    it("leaves out of the current page what the checkpoint left out", async () => {
      await out("checkpoint_findings", { name: "base", ...OUT });
      const diff = await out("diff_findings", { name: "base" });
      expect(session.reads.at(-1)).toEqual({
        redactInput: false,
        exclude: [OVERLAY],
      });
      // The overlay's unnamed button would otherwise arrive as NEW.
      expect(diff).toMatch(/^Excluded: #dev-overlay \(1 element\)\n\n/);
      expect(diff).toMatch(/0 new, 0 fixed, 0 changed/);
      expect(diff).not.toContain("NOTE:");
    });

    it("counts what either of the two reads left out", async () => {
      await out("checkpoint_findings", { name: "base", ...OUT });
      session.matches.set(OVERLAY, 0);
      session.rows = PAGE.filter((r) => !r.in);
      expect(await out("diff_findings", { name: "base" })).toMatch(
        /^Excluded: #dev-overlay \(1 element\)\n\n/,
      );
    });

    it("keeps the list through an export and an import", async () => {
      await out("checkpoint_findings", {
        name: "base",
        exclude: [OVERLAY, ".gone"],
      });
      const artifact = await out("export_checkpoint", { name: "base" });
      expect(JSON.parse(artifact).pages[0].exclude).toEqual([
        { selector: OVERLAY, elements: 1 },
        { selector: ".gone", elements: 0 },
      ]);
      await out("import_checkpoint", { name: "theirs", artifact });
      const diff = await out("diff_findings", { name: "theirs" });
      expect(session.reads.at(-1)!.exclude).toEqual([OVERLAY, ".gone"]);
      expect(diff).toMatch(/0 new, 0 fixed, 0 changed/);
    });

    it("refuses the diff for an imported list it won't use", async () => {
      await out("checkpoint_findings", { name: "base", ...OUT });
      const exported = await out("export_checkpoint", { name: "base" });
      const diffWith = async (selector: string) => {
        const artifact = JSON.parse(exported);
        artifact.pages[0].exclude[0].selector = selector;
        await out("import_checkpoint", {
          name: "theirs",
          artifact: JSON.stringify(artifact),
        });
        const res = await run("diff_findings", { name: "theirs" });
        expect(res.isError).toBe(true);
        return textOf(res);
      };
      const reads = session.reads.length;
      expect(await diffWith("option:checked")).toBe(
        `Checkpoint "theirs" leaves part of its page out, and diff_findings leaves the same out of the current page: exclude "option:checked" uses :checked. This server leaves nothing out by a selector like that. ${EXCLUDE_GRAMMAR_REMEDY} Save a new checkpoint, with an exclude that keeps to that or none.`,
      );
      expect(session.reads).toHaveLength(reads);
      expect(await diffWith("a[")).toBe(
        'Checkpoint "theirs" leaves part of its page out, and diff_findings leaves the same out of the current page: exclude "a[" is not a valid CSS selector. Nothing can be left out by it: save a new checkpoint, with valid exclude selectors or none.',
      );
    });

    it("leaves the same out after an import, to the character", async () => {
      const exclude = ['[data-widget="dev\ttools"]', "#a,\n#b"];
      await out("checkpoint_findings", { name: "base", exclude });
      const artifact = await out("export_checkpoint", { name: "base" });
      await out("import_checkpoint", { name: "theirs", artifact });
      const diff = await out("diff_findings", { name: "theirs" });
      expect(session.reads.at(-1)!.exclude).toEqual(exclude);
      expect(diff).toMatch(
        /^Excluded: \[data-widget="dev tools"\] \(0 elements\)\nExcluded: #a, #b \(0 elements\)\n\n/,
      );
    });

    it("refuses the diff when the root is now inside what was left out", async () => {
      await out("checkpoint_findings", { name: "base", rootSelector: "main" });
      const artifact = JSON.parse(
        await out("export_checkpoint", { name: "base" }),
      );
      artifact.pages[0].exclude = [{ selector: "#app", elements: 0 }];
      await out("import_checkpoint", {
        name: "theirs",
        artifact: JSON.stringify(artifact),
      });
      const res = await run("diff_findings", { name: "theirs" });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toMatch(
        /rootSelector "main" names an element inside what exclude leaves out\. There is nothing on the current page to compare/,
      );
    });
  });

  describe("diff_checkpoints", () => {
    it("says what both left out, or how the two differ", async () => {
      await out("checkpoint_findings", { name: "a", ...OUT });
      await out("checkpoint_findings", { name: "b", ...OUT });
      await out("checkpoint_findings", { name: "whole" });
      const diff = (base: string, head: string) =>
        out("diff_checkpoints", { base, head });

      expect(await diff("a", "b")).toMatch(
        /^Excluded: #dev-overlay \(1 element\)\n\nSaved checkpoints: "a" → "b"/,
      );
      const mixed = await diff("a", "whole");
      expect(mixed).toMatch(
        /^NOTE: different content excluded on each side — the base excluded #dev-overlay, this side nothing\. /,
      );
      expect(mixed).not.toContain("Excluded:");
      // The note explains the overlay's unnamed button, reported as NEW.
      expect(mixed).toMatch(/[1-9] new/);
      expect(await diff("whole", "whole")).toMatch(/^Saved checkpoints/);
    });

    it("says it of two different pages too, whose findings are still diffed", async () => {
      await out("checkpoint_findings", { name: "a", ...OUT });
      session.url = "https://shop.test/other";
      await out("checkpoint_findings", { name: "b" });
      const diff = await out("diff_checkpoints", { base: "a", head: "b" });
      expect(diff).toMatch(/NOTE: different page/);
      expect(diff).toMatch(/NOTE: different content excluded on each side/);
      expect(diff).toMatch(/[1-9] new/);
    });

    it("marks in the list which checkpoints left something out", async () => {
      await out("checkpoint_findings", { name: "a", ...OUT });
      await out("checkpoint_findings", { name: "whole" });
      const list = await out("list_checkpoints");
      expect(list).toMatch(/ a: [^\n]* \(excludes #dev-overlay\)\n/);
      expect(list).toMatch(/ whole: [^\n]*KB$/);
    });
  });

  describe("checkpoint_tree and diff_tree", () => {
    it("leaves out of the diff what the checkpoint left out", async () => {
      await out("checkpoint_tree", OUT);
      // The app changes, and so does the overlay.
      session.rows = [
        ...PAGE.filter((r) => r.id !== 2),
        { id: 8, role: "button", name: "New order (1)" },
        { id: 9, role: "button", name: "Retry", in: OVERLAY },
      ];
      const diff = await out("diff_tree");
      expect(session.reads.at(-1)!.exclude).toEqual([OVERLAY]);
      expect(diff).toMatch(/^Excluded: #dev-overlay \(1 element\)\n\n/);
      expect(diff).toContain("New order (1)");
      expect(diff).not.toContain("Retry");
    });

    it("says so when a step moved the root into what it left out", async () => {
      session.holdsRoot = "nothing yet";
      const args = { rootSelector: "#toast", exclude: ["#archive"] };
      await out("checkpoint_tree", args);
      session.holdsRoot = "#archive";
      const says =
        'The element the checkpoint is scoped to (rootSelector "#toast") is now inside what its exclude leaves out, so everything the checkpoint holds left the read — there is no tree left to diff it with.\nCall checkpoint_tree again to start a new comparison.';
      // An outcome of the step, like a removal: no error, and a retry agrees.
      for (let i = 0; i < 2; i++) {
        const diff = await run("diff_tree");
        expect(diff.isError).toBeFalsy();
        expect(textOf(diff)).toBe(says);
      }
    });

    it("reports no change when only the overlay changed", async () => {
      await out("checkpoint_tree", OUT);
      session.rows = PAGE.filter((r) => !r.in);
      session.matches.set(OVERLAY, 0);
      // Its count is what either read left out: something was, at first.
      expect(await out("diff_tree")).toBe(
        `${SAID}\n\nNo tree changes since the checkpoint.`,
      );
    });
  });

  describe("the act tools", () => {
    it("pick the target from the tree without it, and hand the list on", async () => {
      for (const [name, args] of ACTS) {
        // "Save" is ambiguous on the whole page, and not without the overlay.
        expect((await run(name, args)).isError, name).toBe(true);
        const text = await out(name, { ...args, ...OUT });
        expect(text, name).toMatch(
          /^Excluded: #dev-overlay \(1 element\)\n\n(Clicked|Focused|Typed into) button "Save"/,
        );
      }
      expect(session.acts.map((a) => a.request.nodeId)).toEqual([
        "ax-dom-3",
        "ax-dom-3",
        "ax-dom-3",
      ]);
      for (const { options } of session.acts) {
        expect(options).toEqual({ exclude: [OVERLAY] });
      }
    });

    it("refuse a target inside it, and never dispatch", async () => {
      for (const [name, args] of ACTS) {
        const res = await run(name, {
          ...args,
          name: "Switch variant",
          ...OUT,
        });
        expect(res.isError, name).toBe(true);
        expect(textOf(res), name).toBe(
          'The button named "Switch variant" is inside what exclude leaves out, so it can\'t be acted on. Drop the selector that holds it from exclude to act on it.',
        );
      }
      expect(session.acts).toEqual([]);
    });

    it("say a target is missing when it is on neither tree", async () => {
      const text = await out("click_element", {
        role: "button",
        name: "Delete",
        ...OUT,
      });
      expect(text).toMatch(
        /^No button named "Delete" in the accessibility tree — but 2 button/,
      );
      // `nth` counts what is left: the second "Save" is the overlay's.
      expect(
        await out("click_element", {
          role: "button",
          name: "Save",
          nth: 2,
          ...OUT,
        }),
      ).toMatch(/^The button named "Save" is inside what exclude leaves out/);
      expect(session.acts).toEqual([]);
    });

    it("read the page once when nothing was left out of it", async () => {
      await out("click_element", {
        role: "button",
        name: "Delete",
        exclude: [".gone"],
      });
      await out("click_element", { role: "button", name: "Delete" });
      expect(session.reads).toEqual([
        { redactInput: false, exclude: [".gone"] },
        { redactInput: false },
      ]);
    });

    it("dispatch as they always did without one", async () => {
      const text = await out("click_element", {
        role: "button",
        name: "New order",
      });
      expect(text).toMatch(/^Clicked button "New order"\./);
      expect(session.acts).toEqual([
        { request: { nodeId: "ax-dom-2", action: "click" }, options: {} },
      ]);
    });
  });

  it("tells the agent about the parameter in the server's instructions", () => {
    expect(client.getInstructions()).toMatch(
      /leaves out what you name in `exclude`/,
    );
  });
});
