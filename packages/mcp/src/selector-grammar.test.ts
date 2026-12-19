/**
 * The selector grammar a `rootSelector` from the model may use: the check
 * itself, read the way Chromium tokenizes a selector, and the tools that
 * refuse by it before anything reaches the page. `e2e/selector-grammar.e2e.test.ts`
 * holds the check to Chromium's own answers.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { A11ySession } from "@real-a11y-dev/browser";
import { describe, it, expect, beforeEach } from "vitest";

import { GRAMMAR_REMEDY } from "./native-root.js";
import { refusedSelectorPart, SELECTOR_GRAMMAR } from "./selector-grammar.js";
import { buildServer } from "./server.js";

describe("refusedSelectorPart", () => {
  it.each([
    "main",
    "body",
    "html",
    ":root",
    "#checkout",
    ".card",
    "main > form",
    "nav a",
    "ul li + li",
    "h1 ~ p",
    "header, footer",
    "*",
    "[data-testid=cart]",
    '[data-testid="cart"]',
    "[aria-label='Card']",
    "input[type=password]",
    "dialog[open]",
    "[aria-expanded=true]",
    "[role=dialog i]",
    "li:nth-child(2n+1)",
    "li:nth-last-child(odd)",
    "p:first-of-type",
    "p:last-of-type",
    "p:only-of-type",
    "li:first-child",
    "li:last-child",
    ":only-child",
    "section:is(.a, .b)",
    ":where(main) form",
    "input:not([type=hidden])",
    "form:has(> button)",
    ":lang(en)",
    ":scope > main",
    "div:NTH-CHILD(2)",
    // A refused name as an attribute's value, in a string, or in a class or
    // an ident through an escaped colon, is not a refused part.
    "[x=value]",
    "[name=checked]",
    "[data-value]",
    "[title=':checked']",
    '[data-x="[value]"]',
    ".md\\:flex",
    "#a\\:checked",
    "in\\3a checked",
    // An escaped quote keeps the string open to the end, there as here.
    "[title='a\\'] :checked",
  ])("takes %s", (selector) => {
    expect(refusedSelectorPart(selector, false)).toBeUndefined();
  });

  it.each([
    // What a field holds, and whether it passed validation.
    ["input[type=password]:placeholder-shown", ":placeholder-shown"],
    ["input:valid", ":valid"],
    ["input:invalid", ":invalid"],
    ["input:user-invalid", ":user-invalid"],
    ["input:in-range", ":in-range"],
    ["input:out-of-range", ":out-of-range"],
    ["input:autofill", ":autofill"],
    ["input:-webkit-autofill", ":-webkit-autofill"],
    // What was chosen.
    ["input:checked", ":checked"],
    ["option:checked", ":checked"],
    [":indeterminate", ":indeterminate"],
    ["option:default", ":default"],
    // Anything else outside the allowlist.
    ["a:hover", ":hover"],
    ["input:focus", ":focus"],
    ["div:empty", ":empty"],
    ["input:dir(rtl)", ":dir()"],
    [":-webkit-any(a, b)", ":-webkit-any()"],
    [":matches(a)", ":matches()"],
    ["p::before", "::before"],
    ["p:before", ":before"],
    ["::slotted(span)", "::slotted"],
    ["p::", "::"],
    // The attributes that carry a value or a choice, by presence or value.
    ['input[value^="4"]', "[value]"],
    ["input[value]", "[value]"],
    ["input[VALUE=x]", "[value]"],
    ["input[checked]", "[checked]"],
    ["option[selected]", "[selected]"],
    ["[aria-checked=true]", "[aria-checked]"],
    ["[aria-selected]", "[aria-selected]"],
    ["[aria-pressed=true]", "[aria-pressed]"],
    ["[aria-current=page]", "[aria-current]"],
    ["[aria-valuenow='3']", "[aria-valuenow]"],
    ["[aria-valuetext]", "[aria-valuetext]"],
    ["[aria-invalid=true]", "[aria-invalid]"],
    // And those that can point at the chosen item.
    ['[role=option][tabindex="0"]', "[tabindex]"],
    ["li:not([tabindex='-1'])", "[tabindex]"],
    ["[autofocus]", "[autofocus]"],
    ['[aria-activedescendant="o2"]', "[aria-activedescendant]"],
    ["[aria-controls=o2]", "[aria-controls]"],
    ["[aria-describedby=o2]", "[aria-describedby]"],
    ["[aria-details=o2]", "[aria-details]"],
    ["[aria-errormessage=o2]", "[aria-errormessage]"],
    ["[aria-flowto=o2]", "[aria-flowto]"],
    ["[aria-labelledby~=o2]", "[aria-labelledby]"],
    ["[aria-labeledby]", "[aria-labeledby]"],
    ["[aria-owns=o2]", "[aria-owns]"],
    ["#o2[aria-description]", "[aria-description]"],
    ["[*|value]", "[value]"],
    ["[ns|value]", "[value]"],
    ["[value|=en]", "[value]"],
    ["[ value ~= x ]", "[value]"],
    // An unclosed block closes at the end of the input, to Chromium too.
    ["input[value", "[value]"],
  ])("refuses %s for %s", (selector, part) => {
    expect(refusedSelectorPart(selector, false)).toBe(part);
  });

  it.each([
    [":is(:checked)", ":checked"],
    [":not(:checked)", ":checked"],
    ["form:has(input:checked)", ":checked"],
    [":where(:placeholder-shown)", ":placeholder-shown"],
    ["li:nth-child(2 of :checked)", ":checked"],
    ["li:nth-child(2 of [selected])", "[selected]"],
    ["form:has([value])", "[value]"],
    [":is(main, :not(:has(input[aria-checked])))", "[aria-checked]"],
  ])("holds what %s nests to the same grammar", (selector, part) => {
    expect(refusedSelectorPart(selector, false)).toBe(part);
  });

  it.each([
    // Escapes name what they name, in any case.
    [":\\63 hecked", ":checked"],
    [":\\000063hecked", ":checked"],
    [":chec\\ked", ":checked"],
    [":CHECKED", ":checked"],
    [":Placeholder-Shown", ":placeholder-shown"],
    ["[\\76 alue]", "[value]"],
    ["[val\\ue]", "[value]"],
    // A comment is not a token: the colon and the name still meet.
    [":/**/checked", ":checked"],
    ["[/* x */value]", "[value]"],
  ])("reads %s as Chromium does", (selector, part) => {
    expect(refusedSelectorPart(selector, false)).toBe(part);
  });

  it.each([
    // `:is()` and `:where()` drop what they can't parse and keep the rest,
    // so each of these is `:checked` to Chromium. The bad url, the bad
    // string and the escaped `)` all end where Chromium ends them.
    [':is(url(x"), :checked)', ":checked"],
    [":is(url( x y), :checked)", ":checked"],
    [":is(url(a\\)b), :checked)", ":checked"],
    [':is([title="x\n], :checked)', ":checked"],
    [":where(url(x) y, :checked)", ":checked"],
  ])("finds the part a forgiving list keeps in %j", (selector, part) => {
    expect(refusedSelectorPart(selector, false)).toBe(part);
  });

  it("agrees with what the descriptions and the remedy say it refuses", () => {
    // The prose names its examples by hand; each one has to be what it says.
    const named = (prose: string) =>
      prose.match(/(?<![\w-])(?::[a-z-]+(?:\(\))?|\[[a-z-]+\])/g) ?? [];
    const refusedPart =
      /\(([^()]*(?:\(\)[^()]*)*)\): every read|\(([^()]*(?:\(\)[^()]*)*)\) is refused/;
    for (const prose of [GRAMMAR_REMEDY, SELECTOR_GRAMMAR]) {
      const [, a, b] = refusedPart.exec(prose) ?? [];
      const refused = named(a ?? b ?? "");
      expect(refused.length, prose).toBeGreaterThan(4);
      for (const part of refused) {
        expect(refusedSelectorPart(`p${part}`, false), part).toBe(part);
      }
      const taken = named(prose.split(refusedPart)[0]!).filter(
        // `:nth-*` and the like name a family, not one pseudo-class.
        (part) => !part.startsWith("[") && !part.endsWith("-"),
      );
      expect(taken.length, prose).toBeGreaterThan(2);
      for (const part of taken) {
        expect(
          refusedSelectorPart(`p${part.replace("()", "(a)")}`, false),
          part,
        ).toBeUndefined();
      }
    }
  });

  it.each(["href", "src", "poster", "id"])(
    "refuses [%s] in strict mode, and only there",
    (name) => {
      const selector = `[contenteditable] a[${name}^="https://x.test/?token=a"]`;
      expect(refusedSelectorPart(selector, false)).toBeUndefined();
      expect(refusedSelectorPart(selector, true)).toBe(
        `[${name}], which strict mode (REAL_A11Y_REDACT_INPUT=1) withholds inside a rich-text editor`,
      );
    },
  );

  it("takes an id selector in strict mode, and refuses what it always does", () => {
    expect(refusedSelectorPart("#a[name=b] .c", true)).toBeUndefined();
    expect(refusedSelectorPart("input:checked", true)).toBe(":checked");
  });

  it("leaves a colon with no name after it to the browser", () => {
    // Neither is a pseudo-class to Chromium: both are invalid selectors.
    expect(refusedSelectorPart("a:", false)).toBeUndefined();
    expect(refusedSelectorPart("a: checked", false)).toBeUndefined();
  });
});

/** A session that records whether anything reached it. */
class RecordingSession implements A11ySession {
  reads: (string | undefined)[] = [];
  calls: string[] = [];
  timelines = 0;
  url = "";

  async open(url: string) {
    this.url = url;
    return { title: "Shop", url };
  }
  currentUrl() {
    return this.url || undefined;
  }
  async call<T>(fn: string, rootSelector: string) {
    this.calls.push(`${fn}(${rootSelector})`);
    return "" as T;
  }
  async snapshot() {
    return { findings: [], tree: "", outline: "", tabOrder: "" };
  }
  async nativeAX() {
    return { tree: "", pairs: [] };
  }
  async act() {
    return { success: true };
  }
  async close() {
    this.url = "";
  }
  async startTimeline(): Promise<never> {
    this.timelines++;
    throw new Error("startTimeline reached");
  }
  async nativeTree(options: { rootSelector?: string } = {}) {
    this.reads.push(options.rootSelector);
    const a11y = {
      role: "button",
      name: "",
      description: "",
      states: {},
      properties: {},
      isExposedToAT: true,
    };
    return {
      nodes: new Map([
        [
          "ax-dom-1",
          { id: "ax-dom-1", parentId: null, childIds: [], depth: 0, a11y },
        ],
      ]),
      rootId: "ax-dom-1",
      source: { producer: "native", document: "doc-1" },
    } as unknown as Awaited<ReturnType<A11ySession["nativeTree"]>>;
  }
}

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

const textOf = (res: ToolResult): string =>
  (res.content as { type: string; text?: string }[])
    .map((c) => c.text ?? "")
    .join("");

const REFUSED = `rootSelector "input:checked" uses :checked. ${GRAMMAR_REMEDY} Or omit rootSelector for the whole page.`;

describe("the tools that take a rootSelector", () => {
  let session: RecordingSession;
  let client: Client;
  const run = async (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args });

  beforeEach(async () => {
    session = new RecordingSession();
    const server = buildServer(session);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test", version: "0.0.0" });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    await run("open_page", { url: "https://shop.test/" });
  });

  const READS: [string, Record<string, unknown>][] = [
    ["audit_page", {}],
    ["inspect_page", {}],
    ["get_semantic_tree", {}],
    ["get_heading_outline", {}],
    ["list_elements", { filter: "button" }],
    ["checkpoint_findings", { name: "c" }],
    ["checkpoint_tree", {}],
  ];

  it.each(READS)(
    "%s refuses a selector outside the grammar before reading anything",
    async (name, args) => {
      const res = await run(name, { ...args, rootSelector: "input:checked" });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toBe(REFUSED);
      expect(session.reads).toEqual([]);
    },
  );

  it("get_tab_order refuses one before the walk starts", async () => {
    const res = await run("get_tab_order", { rootSelector: "input:checked" });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toBe(REFUSED);
    expect(session.calls).toEqual([]);

    await run("get_tab_order", { rootSelector: "main > form" });
    expect(session.calls).toEqual([
      "withheldChoicePart(main > form)",
      "tabSequenceSnapshot(main > form)",
    ]);
  });

  it("start_timeline refuses one before anything is recorded", async () => {
    const res = await run("start_timeline", { rootSelector: "input:checked" });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toBe(REFUSED);
    expect(session.calls).toEqual([]);
    expect(session.timelines).toBe(0);
  });

  it("passes a selector inside the grammar to the read as given", async () => {
    await run("get_semantic_tree", { rootSelector: "form:has(> button)" });
    expect(session.reads).toEqual(["form:has(> button)"]);
  });

  it("names the part as it reads, on one printable line", async () => {
    const escaped = await run("get_semantic_tree", {
      rootSelector: "input:\\63 hecked",
    });
    expect(textOf(escaped)).toMatch(
      /^rootSelector "input:\\63 hecked" uses :checked\. /,
    );

    // An escape can put a newline in a name; the echo keeps to one line.
    const res = await run("get_semantic_tree", { rootSelector: "a:\\a x" });
    expect(textOf(res)).toMatch(
      /^rootSelector "a:\\a x" uses :\S* x?\. A rootSelector/,
    );
    expect(textOf(res)).not.toContain("\n");
  });

  it("refuses diff_findings at an imported root outside the grammar", async () => {
    await run("checkpoint_findings", { name: "page" });
    const artifact = JSON.parse(
      textOf(await run("export_checkpoint", { name: "page" })),
    ) as { pages: Record<string, unknown>[] };
    // A hand-made artifact: `import_checkpoint` takes `root` as written, and
    // the diff reads the page at it.
    artifact.pages[0]!.root = "option:checked";
    await run("import_checkpoint", {
      name: "theirs",
      artifact: JSON.stringify(artifact),
    });

    session.reads = [];
    const res = await run("diff_findings", { name: "theirs" });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toBe(
      `Checkpoint "theirs" is scoped to one element, and diff_findings reads the current page at the same root: rootSelector "option:checked" uses :checked. This server reads no page at a root like that. ${GRAMMAR_REMEDY} Save a new checkpoint, with a rootSelector that keeps to that or none.`,
    );
    expect(session.reads).toEqual([]);
  });

  it("tells the agent about the grammar in the server's instructions", () => {
    expect(client.getInstructions()).toMatch(
      /never by its state, since a selector on what a field holds or what was chosen in it \(:checked, \[value\]\) is refused/,
    );
  });

  it("states the grammar in every rootSelector's description", async () => {
    const tools = (await client.listTools()).tools;
    for (const name of [
      ...READS.map(([n]) => n),
      "get_tab_order",
      "start_timeline",
    ]) {
      const schema = tools.find((t) => t.name === name)!.inputSchema as {
        properties: Record<string, { description?: string }>;
      };
      expect(schema.properties.rootSelector?.description, name).toContain(
        "A selector on what a field holds, what was chosen in it, or what points at the choice",
      );
    }
  });
});
