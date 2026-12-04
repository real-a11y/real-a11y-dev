/**
 * End-to-end DOM↔native parity harness (RFC PR E).
 *
 * For each corpus page it loads real Chromium once and serializes it two ways —
 * the DOM producer (the injected page-bundle) and the native producer
 * (`BrowserSession.nativeTree()`, which reads Chromium's own AX tree over CDP)
 * — then measures how much of the DOM tree the native tree covers. This is the
 * gate the RFC requires before defaulting any surface to native: the producers
 * are never byte-identical, so we assert an overlap FLOOR (and log the actual)
 * rather than equality.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e`
 * (needs a Chromium binary: `pnpm exec playwright install chromium`).
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BrowserSession,
  nativeTree,
  pageBundleSource,
} from "@real-a11y-dev/browser";
import type { ExtractionResult, SemanticNode } from "@real-a11y-dev/core";
import { serializeTree } from "@real-a11y-dev/serialize";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { computeParity } from "./parity.js";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The bar to beat, and the hard floor. Spike 4 measured ~89% role+name overlap
 * on the app-shell corpus; the product producers land in the same range. The
 * floor is set conservatively below the observed watermark so ordinary
 * Chromium-milestone drift doesn't flake the gate, while a real regression
 * (the native normalizer dropping a whole class of nodes) still trips it.
 * Tighten toward the watermark as the corpus and normalizer stabilize.
 */
const PARITY_FLOOR = 0.8;

/** Corpus of fixture pages. Grow this — iframes, portals, virtualized lists,
 *  contenteditable — per the RFC backlog; each new page tightens the gate. */
const CORPUS = [
  { name: "app-shell", file: "app-shell.html" },
  { name: "web-components", file: "web-components.html" },
] as const;

function dataUrl(html: string): string {
  return "data:text/html," + encodeURIComponent(html);
}

const session = new BrowserSession({ headless: true });

beforeAll(async () => {
  // Nothing global; each test opens its own page through the shared session.
});

afterAll(async () => {
  await session.close();
});

describe("DOM ↔ native parity (corpus)", () => {
  for (const page of CORPUS) {
    it(`covers the DOM tree on "${page.name}" (overlap ≥ ${PARITY_FLOOR})`, async () => {
      const html = readFileSync(join(here, "corpus", page.file), "utf8");
      await session.open(dataUrl(html));

      // DOM producer (page-bundle) and native producer (CDP), both serialized
      // to the same `role "name"` shape with no focus marker (native carries
      // none, so a marker on the DOM side would read as a spurious divergence).
      const domTree = await session.call<string>("treeSnapshot", "body", [
        { markFocus: false },
      ]);
      const native = await session.nativeTree();
      const nativeTree = serializeTree(native, { markFocus: false });

      const report = computeParity(domTree, nativeTree);

      // Always surface the breakdown so CI logs the watermark over time.
      console.log(
        [
          "",
          `===== PARITY: ${page.name} =====`,
          `dom pairs: ${report.domCount}  native pairs: ${report.nativeCount}  shared: ${report.shared}`,
          `overlap vs dom: ${(report.overlap * 100).toFixed(1)}%  (floor ${(PARITY_FLOOR * 100).toFixed(0)}%)`,
          report.onlyDom.length
            ? `only-dom (${report.onlyDom.length}): ${report.onlyDom.slice(0, 12).join(", ")}`
            : "only-dom: (none)",
          report.onlyNative.length
            ? `only-native (${report.onlyNative.length}): ${report.onlyNative.slice(0, 12).join(", ")}`
            : "only-native: (none)",
        ].join("\n"),
      );

      expect(native.source.producer).toBe("native");
      expect(report.overlap).toBeGreaterThanOrEqual(PARITY_FLOOR);
    });
  }
});

describe("nativeAX() ↔ nativeTree() (one native vocabulary)", () => {
  // Both read the same `getFullAXTree`; both must normalize it with core's
  // shared vocabulary. `nativeAX()` once carried a private copy of the tables
  // that drifted (dropped named generics, unmapped Video/Audio), so the two
  // native views of one page disagreed about what was on it.
  for (const page of CORPUS) {
    it(`agree on every node of "${page.name}"`, async () => {
      const html = readFileSync(join(here, "corpus", page.file), "utf8");
      await session.open(dataUrl(html));

      const { tree, pairs } = await session.nativeAX();
      const native = await session.nativeTree();
      const fromTree = [...native.nodes.values()]
        .filter((n) => n.id !== "ax-root")
        .map((n) =>
          n.a11y.name ? `${n.a11y.role} "${n.a11y.name}"` : n.a11y.role,
        );

      expect(pairs).toEqual(tree.split("\n").map((l) => l.trim()));
      expect([...pairs].sort()).toEqual(fromTree.sort());
    });
  }
});

// ARIA 1.3's `image` is a synonym of `img`: Chromium exposes both as its one
// image role, and neither takes a name from its content. The DOM producer once
// kept the raw token and named it by its text — `image "🎉"` against native's
// bare `img` — so the image-alt audit never saw it.
describe("the img synonym role=image", () => {
  it("is an unnamed img in both producers", async () => {
    await session.open(
      dataUrl(
        `<main><span role="image">🎉</span><button role="image">🎊</button><span role="image" aria-label="Party">🥳</span></main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });

    for (const tree of [domTree, nativeTree]) {
      const lines = tree.split("\n").map((l) => l.trim());
      expect(lines.filter((l) => l === "img")).toHaveLength(2);
      expect(lines).toContain('img "Party"');
      expect(tree).not.toMatch(/\bimage\b/);
      expect(tree).not.toMatch(/🎉|🎊/);
    }
  });
});

// Core-AAM: a region or form with no accessible name is not exposed as a
// landmark, and the next token of the role value is used. The DOM producer once
// kept `region ""` / `form ""` and never reached the fallback token.
describe("an unnamed role=region or role=form", () => {
  it("falls back, and a named one keeps its landmark, in both producers", async () => {
    await session.open(
      dataUrl(
        `<main>
          <div role="region">r1</div>
          <div role="region group">r2</div>
          <div role="form navigation">r3</div>
          <div role="form">r4</div>
          <div role="region" aria-label="Results">r5</div>
          <div role="form" aria-label="Search">r6</div>
        </main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });

    for (const tree of [domTree, nativeTree]) {
      const roles = tree.split("\n").map((l) => l.trim().split(/\s/)[0]);
      expect(roles.filter((r) => r === "group")).toHaveLength(1);
      expect(roles.filter((r) => r === "navigation")).toHaveLength(1);
      expect(roles.filter((r) => r === "region")).toHaveLength(1);
      expect(roles.filter((r) => r === "form")).toHaveLength(1);
      expect(tree).toContain('region "Results"');
      expect(tree).toContain('form "Search"');
    }
  });
});

// HTML-AAM gives the color, date, datetime-local, month, week and time input
// states "No corresponding role", and a file input a button. The DOM producer
// once printed `textbox` for all seven. The native producer prints the date and
// time roles too; Chromium's `ColorWell` and `DateTime` (one token for three
// types) still pass through raw, so only the DOM side is asserted for those.
describe("input types with no ARIA role", () => {
  it("the DOM producer prints no textbox for them, and a file input is a button in both", async () => {
    const types = ["color", "date", "datetime-local", "month", "week", "time"];
    await session.open(
      dataUrl(
        `<main>${[...types, "file"]
          .map((t) => `<input type="${t}" aria-label="f-${t}">`)
          .join("")}</main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });
    expect(domTree).not.toContain("textbox");
    for (const t of types) {
      expect(domTree).toContain(`html-input-${t} "f-${t}"`);
    }
    expect(domTree).toContain('button "f-file"');
    expect(nativeTree).toContain('button "f-file"');
    expect(nativeTree).toContain('html-input-date "f-date"');
    expect(nativeTree).toContain('html-input-time "f-time"');
  });
});

// HTML-AAM maps `dl` to `list` and gives a date or time input the computed role
// `html-input-date` / `html-input-time`; an unnamed `<form>` is not exposed as a
// landmark. The native producer once printed Chromium's own tokens
// (`DescriptionList`, `Date`, `InputTime`) and kept the unnamed `form`.
describe("description lists, date and time inputs, and an unnamed form", () => {
  it("read the same in both producers", async () => {
    await session.open(
      dataUrl(
        `<main>
          <dl><dt>Plan</dt><dd>Basic</dd></dl>
          <form>
            <label for="d">Day</label><input id="d" type="date">
            <label for="t">Start</label><input id="t" type="time">
            <button>Save</button>
          </form>
          <form aria-label="Search"><input aria-label="q"></form>
        </main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });

    for (const tree of [domTree, nativeTree]) {
      const top = tree
        .split("\n")
        .filter((l) => /^ {2}\S/.test(l))
        .map((l) => l.trim());
      expect(top).toEqual([
        "list",
        'html-input-date "Day"',
        'html-input-time "Start"',
        'button "Save"',
        'form "Search"',
      ]);
    }
    expect(nativeTree).not.toMatch(/DescriptionList|\bDate\b|InputTime/);
  });
});

// WAI-ARIA 1.2 §8.4 lets aria-level set an implicit heading's level, and
// Core-AAM §3.6.3 reads 0 and negatives as 1. The DOM producer once ignored
// aria-level on h1-h6 and printed `(level 0)`, `(level -1)` and `(level NaN)`.
// The corpus parity metric cannot see this: `normalizePair` drops the level.
describe("heading levels from aria-level", () => {
  it("are the same in both producers", async () => {
    await session.open(
      dataUrl(
        `<main><h2 aria-level="3">a</h2><div role="heading" aria-level="0">b</div><div role="heading" aria-level="-1">c</div><div role="heading" aria-level="abc">d</div><div role="heading" aria-level="7">e</div><h4 aria-level="abc">f</h4><h4 aria-level="10">g</h4><h2 aria-level=" ">h</h2><h2 aria-level="3abc">i</h2><h4 aria-level="2147483648">j</h4></main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });
    const levels = (tree: string) =>
      Object.fromEntries(
        tree
          .split("\n")
          .map((l) => l.trim().match(/^heading "(\w)".*\(level (\S+)\)/))
          .filter((m): m is RegExpMatchArray => m !== null)
          .map((m) => [m[1], m[2]]),
      );

    const expected = {
      a: "3",
      b: "1",
      c: "1",
      d: "1",
      e: "7",
      f: "1",
      g: "4",
      h: "1",
      i: "3",
      j: "1",
    };
    expect(levels(domTree)).toEqual(expected);
    expect(levels(nativeTree)).toEqual(expected);
    expect(domTree).not.toContain("NaN");
  });
});

// HTML-AAM gives a submit, reset or image input a default name when nothing
// else names it. The DOM producer once left all three as `button ""`, where
// Chromium says "Submit", "Reset" and "Submit" — and the unlabeled-interactive
// audit flagged forms that assistive technology announces correctly.
describe("the default name of submit, reset and image inputs", () => {
  it("is the same in both producers", async () => {
    await session.open(
      dataUrl(
        `<main><input type="submit"><input type="reset"><input type="image" src="data:,"><input type="submit" title="Go"><input type="image" src="data:," title="Search"></main>`,
      ),
    );
    // About names and roles: compare them without each line's states block.
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false, states: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
      states: false,
    });

    for (const tree of [domTree, nativeTree]) {
      const buttons = tree
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.startsWith("button"));
      expect(buttons).toEqual([
        'button "Submit"',
        'button "Reset"',
        'button "Submit"',
        'button "Submit"',
        'button "Search"',
      ]);
    }
  });
});

// An input whose `list` names a <datalist> is a combobox in Chromium's tree
// for the text, number, date and time types. The DOM producer once ignored
// `list`, so every one of them read as a textbox (or a searchbox, or a
// spinbutton) there and a combobox in native.
describe("an input whose list names a <datalist>", () => {
  it("has the same role in both producers", async () => {
    const field = (label: string, attrs: string) =>
      `<input ${attrs} aria-label="${label}">`;
    await session.open(
      dataUrl(
        `<main>
          <datalist id="dl"><option value="a"></datalist>
          ${field("Text", 'list="dl"')}
          ${field("Search", 'type="search" list="dl"')}
          ${field("Email", 'type="email" list="dl"')}
          ${field("Tel", 'type="tel" list="dl"')}
          ${field("Url", 'type="url" list="dl"')}
          ${field("Number", 'type="number" list="dl"')}
          ${field("Date", 'type="date" list="dl"')}
          ${field("Time", 'type="time" list="dl"')}
          ${field("Later", 'list="later"')}
          ${field("Missing", 'list="nope"')}
          ${field("Search missing", 'type="search" list="nope"')}
          ${field("Not a datalist", 'list="adiv"')}
          ${field("Password", 'type="password" list="dl"')}
          ${field("Range", 'type="range" list="dl"')}
          ${field("Authored", 'list="dl" role="textbox"')}
          <div id="adiv">x</div>
          <div id="host"></div>
          <datalist id="later"></datalist>
        </main>
        <script>
          document.getElementById("host").attachShadow({ mode: "open" }).innerHTML =
            '<input list="dl" aria-label="Across a shadow root">' +
            '<input list="own" aria-label="Inside a shadow root"><datalist id="own"></datalist>';
        </script>`,
      ),
    );
    // About names and roles: compare them without each line's states block.
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false, states: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
      states: false,
    });

    for (const tree of [domTree, nativeTree]) {
      const lines = tree.split("\n").map((l) => l.trim());
      const roleOf = (name: string) =>
        lines.find((l) => l.endsWith(`"${name}"`))?.split(" ")[0];
      for (const name of [
        "Text",
        "Search",
        "Email",
        "Tel",
        "Url",
        "Number",
        "Date",
        "Time",
        "Later",
        "Inside a shadow root",
      ]) {
        expect(roleOf(name), name).toBe("combobox");
      }
      expect(roleOf("Missing")).toBe("textbox");
      expect(roleOf("Search missing")).toBe("searchbox");
      expect(roleOf("Not a datalist")).toBe("textbox");
      expect(roleOf("Password")).toBe("textbox");
      expect(roleOf("Range")).toBe("slider");
      expect(roleOf("Authored")).toBe("textbox");
      expect(roleOf("Across a shadow root")).toBe("textbox");
    }
  });
});

// Only a drop-down has a picker for `expanded` to describe: collapsed while it
// is closed and expanded while it is open, whatever aria-expanded says. On a
// list box, the combobox role is the author's and reads aria-expanded like any
// other. The DOM tree's states don't cross `session.call()`, so one page of
// our own feeds both producers.
describe("a combobox <select>'s expanded state follows its picker", () => {
  it("agrees in both producers", async () => {
    const listBox = { absent: undefined, true: true, false: false };
    const dropDown = { absent: false, true: false, false: false };
    const shapes = [
      ["multiple", listBox],
      ["size=3", listBox],
      ["size=1", dropDown],
      ["size=0", dropDown],
      ["multiple size=1", dropDown],
    ] as const;
    const want: Record<string, boolean | undefined> = {};
    let selects = "";
    for (const [attrs, states] of shapes) {
      for (const [state, expanded] of Object.entries(states)) {
        const name = `${attrs}, aria-expanded ${state}`;
        const aria = state === "absent" ? "" : ` aria-expanded="${state}"`;
        selects += `<select aria-label="${name}" ${attrs} role="combobox"${aria}><option>o</option></select>`;
        want[name] = expanded;
      }
    }

    const expandedByName = (nodes: Iterable<SemanticNode>) =>
      Object.fromEntries(
        [...nodes]
          .filter((n) => n.a11y.role === "combobox")
          .map((n) => [n.a11y.name, n.a11y.states.expanded]),
      );
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(`<main>${selects}</main>`);
      await page.addScriptTag({ content: pageBundleSource() });
      const bothReport = async (expected: typeof want) => {
        const dom = await page.evaluate(() => {
          const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
            extractA11yTree(root: Element): ExtractionResult;
          };
          return [...ra.extractA11yTree(document.body).nodes.values()];
        });
        const native = await nativeTree(page);
        // Strict, so a select missing from a tree can't pass as "unset".
        expect(expandedByName(native.nodes.values())).toStrictEqual(expected);
        expect(expandedByName(dom)).toStrictEqual(expected);
      };

      // Every picker closed.
      await bothReport(want);

      // A click opens a drop-down's picker, which expands it even against
      // aria-expanded="false". A list box has no picker, so it stays as it was.
      for (const [attrs, states] of shapes) {
        const name = `${attrs}, aria-expanded false`;
        await page.click(`select[aria-label="${name}"]`);
        await bothReport({
          ...want,
          [name]: states === dropDown || want[name],
        });
        await page.keyboard.press("Escape");
      }
    } finally {
      await browser.close();
    }
  });
});

// A <select> showing more than one row is a listbox in Chromium's tree, and
// one showing a single row is a drop-down combobox, `multiple` or not. The DOM
// producer once keyed on `multiple` alone, so `size="3"` read as a combobox
// and `multiple size="1"` as a listbox.
describe("a <select>'s role follows the rows it shows", () => {
  it("agrees in both producers", async () => {
    await session.open(
      dataUrl(
        `<main>
          <select aria-label="Plain"><option>o</option></select>
          <select aria-label="Three rows" size="3"><option>o</option></select>
          <select aria-label="Parsed rows" size=" 2abc"><option>o</option></select>
          <select aria-label="Zero rows" size="0"><option>o</option></select>
          <select aria-label="Many" multiple><option>o</option></select>
          <select aria-label="One row of many" multiple size="1"><option>o</option></select>
        </main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });

    for (const tree of [domTree, nativeTree]) {
      const lines = tree.split("\n").map((l) => l.trim());
      const roleOf = (name: string) =>
        lines.find((l) => l.includes(`"${name}"`))?.split(" ")[0];
      expect(roleOf("Plain")).toBe("combobox");
      expect(roleOf("Three rows")).toBe("listbox");
      expect(roleOf("Parsed rows")).toBe("listbox");
      expect(roleOf("Zero rows")).toBe("combobox");
      expect(roleOf("Many")).toBe("listbox");
      expect(roleOf("One row of many")).toBe("combobox");
    }
  });

  // Chromium puts a `MenuListPopup` between a drop-down select and its options.
  // It is not an ARIA role and the DOM producer prints no such node, so the
  // native normalizer flattens it: the options sit directly under the combobox.
  it("prints no MenuListPopup, and the options sit under the combobox", async () => {
    await session.open(
      dataUrl(
        `<main>
          <select aria-label="Sel"><option>A</option><option selected>B</option></select>
          <select aria-label="Pet"><option>None</option><optgroup label="Mammals"><option>Cat</option></optgroup></select>
        </main>`,
      ),
    );
    const native = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });
    expect(native).not.toMatch(/MenuListPopup/i);
    const lines = native.split("\n");
    const at = (needle: string) => lines.findIndex((l) => l.includes(needle));
    const indent = (i: number) => lines[i]!.match(/^ */)![0].length;

    const sel = at('"Sel"');
    expect(lines[sel]).toContain("combobox");
    expect(lines[sel + 1]).toContain('option "A"');
    expect(lines[sel + 2]).toContain('option "B"');
    expect(indent(sel + 1)).toBe(indent(sel) + 2);

    const pet = at('"Pet"');
    expect(lines[pet + 1]).toContain('option "None"');
    expect(lines[pet + 2]).toContain('group "Mammals"');
    expect(lines[pet + 3]).toContain('option "Cat"');
    expect(indent(pet + 2)).toBe(indent(pet) + 2);
    expect(indent(pet + 3)).toBe(indent(pet) + 4);
  });
});

// Chromium resolves `role` to the first token it recognises — skipping unknown
// and abstract ones, folding case — and drops a listitem, option or treeitem
// outside its required context, for the next token or the element's own role.
// The DOM producer once kept whatever the first token said: `foo "Save"`,
// `listitem` outside any list, `option` inside a list.
describe("roles Chromium discards", () => {
  it("are discarded by both producers", async () => {
    await session.open(
      dataUrl(
        `<main>` +
          `<div role="foo button" tabindex="0">Save</div>` +
          `<div role="widget link" tabindex="0">Docs</div>` +
          `<div role="BUTTON" tabindex="0">Upper</div>` +
          `<div role="directory" aria-label="Dir"><div role="listitem">x</div></div>` +
          `<div role="list" aria-label="Broken"><section><div role="listitem"><a href="#a">A</a></div></section></div>` +
          `<div role="listbox" aria-label="Fruit"><div role="option" aria-selected="false">Apple</div></div>` +
          `<ul role="list" aria-label="Not a listbox"><li role="option"><a href="#s">Spain</a></li></ul>` +
          `<button><span role="option">Apple</span> pie</button>` +
          `<ul role="none"><li><a href="#h">Home</a></li></ul>` +
          `</main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });

    for (const [producer, tree] of [
      ["dom", domTree],
      ["native", nativeTree],
    ]) {
      const lines = tree.split("\n").map((l) => l.trim());
      const roles = (role: string) =>
        lines.filter((l) => l === role || l.startsWith(`${role} `));
      expect(lines, producer).toContain('button "Save"');
      expect(lines, producer).toContain('link "Docs"');
      expect(lines, producer).toContain('button "Upper"');
      expect(lines, producer).toContain('list "Dir"');
      expect(lines, producer).toContain('option "Apple"');
      expect(lines, producer).toContain('button "Apple pie"');
      // The directory's item, and the <li role="option"> back on its own role.
      expect(roles("listitem"), producer).toHaveLength(2);
      expect(roles("option"), producer).toHaveLength(1);
      expect(tree, producer).not.toMatch(/\b(foo|widget|directory|BUTTON)\b/);
    }
  });
});

// AccName 1.2 §4.3.2 step 2I puts the Tooltip last: a title names an element
// only when nothing else, subtree content included, has. The DOM producer once
// returned it before name-from-content, so a titled link read "Tooltip".
describe("title does not outrank an element's content", () => {
  it("names a titled link, button and heading from content in both producers", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(
        `<main>` +
          `<a href="/" title="Tooltip">Home</a>` +
          `<button title="Tooltip">Save</button>` +
          `<h2 title="Tooltip">Section</h2>` +
          `<a href="/empty" title="Only title"></a>` +
          `</main>`,
      );
      await page.addScriptTag({ content: pageBundleSource() });
      const dom = await page.evaluate(() => {
        const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
          extractA11yTree(root: Element): ExtractionResult;
        };
        return [...ra.extractA11yTree(document.body).nodes.values()];
      });
      const native = await nativeTree(page);
      const namesByRole = (nodes: Iterable<SemanticNode>) =>
        Object.fromEntries(
          [...nodes]
            .filter((n) => ["link", "button", "heading"].includes(n.a11y.role))
            .map((n) => [n.a11y.role + ":" + n.a11y.name, true]),
        );
      const want = {
        "link:Home": true,
        "button:Save": true,
        "heading:Section": true,
        "link:Only title": true,
      };
      expect(namesByRole(native.nodes.values())).toStrictEqual(want);
      expect(namesByRole(dom)).toStrictEqual(want);
    } finally {
      await browser.close();
    }
  });
});

// WAI-ARIA 1.2 removes the implicit semantics of a presentational table's
// required children (thead/tbody/tr/th/td). The DOM producer once kept
// rowgroup, row, columnheader and cell. aria-label or tabindex on the table
// voids its presentation, so a labelled one keeps its table semantics.
describe("presentational table parts", () => {
  it("are dropped by both producers, and kept when the table is labelled", async () => {
    const body =
      "<thead><tr><th>H</th></tr></thead><tbody><tr><td>C</td></tr></tbody>";
    const load = async (attrs: string) => {
      await session.open(
        dataUrl(`<main><table ${attrs}>${body}</table></main>`),
      );
      const dom = await session.call<string>("treeSnapshot", "body", [
        { markFocus: false },
      ]);
      const native = serializeTree(await session.nativeTree(), {
        markFocus: false,
      });
      return [
        ["dom", dom],
        ["native", native],
      ] as const;
    };

    for (const [producer, tree] of await load('role="presentation"')) {
      expect(tree, producer).not.toMatch(
        /\b(rowgroup|row|columnheader|cell)\b/,
      );
    }
    for (const [producer, tree] of await load(
      'role="presentation" aria-label="L"',
    )) {
      expect(tree, producer).toMatch(/\btable "L"/);
      expect(tree, producer).toMatch(/\brow\b/);
      expect(tree, producer).toMatch(/\bcell\b/);
    }
  });
});

// HTML-AAM maps <caption> to a node of its own, even when its text is also the
// table's name. The DOM producer once dropped it, so the two disagreed on every
// captioned table. A presentational table loses its caption with the rest.
describe("table caption", () => {
  it("is kept by both producers when it names the table", async () => {
    await session.open(
      dataUrl(
        `<main><table><caption>Sales</caption><thead><tr><th scope="col">Region</th></tr></thead>` +
          `<tbody><tr><td>North</td></tr></tbody></table></main>`,
      ),
    );
    const dom = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const native = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });
    const lineAfterTable = (tree: string) => {
      const lines = tree.split("\n");
      const i = lines.findIndex((l) => /\btable "Sales"/.test(l));
      return { found: i >= 0, next: lines[i + 1]?.trim() };
    };
    const d = lineAfterTable(dom);
    const n = lineAfterTable(native);
    expect(d.found, dom).toBe(true);
    expect(n.found, native).toBe(true);
    expect(d.next).toMatch(/^caption "Sales"/);
    expect(d.next).toBe(n.next);
  });

  it("is not exposed by the DOM producer under a presentational table", async () => {
    await session.open(
      dataUrl(
        `<main><table role="none"><caption>Cap</caption><tbody><tr><td>x</td></tr></tbody></table></main>`,
      ),
    );
    const dom = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    expect(dom).not.toMatch(/\bcaption\b/);
  });
});

// The DOM producer walks the flat tree through open shadow roots and slots,
// as Chromium does. Before that, every node below came from native only.
describe("web components reach the DOM producer", () => {
  it("extracts shadow content, slotted content and shadow-scoped IDREFs", async () => {
    const html = readFileSync(
      join(here, "corpus", "web-components.html"),
      "utf8",
    );
    await session.open(dataUrl(html));
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });

    for (const tree of [domTree, nativeTree]) {
      expect(tree).toContain('button "Skip To Content, shortcut Alt + 0"');
      expect(tree).toContain('heading "Card title"');
      expect(tree).toContain('link "Read the docs"');
      expect(tree).toContain('button "Close card"');
      expect(tree).toContain('textbox "Email address"');
      expect(tree).toContain('navigation "Inner"');
      expect(tree).toContain('link "Forwarded link"');
      expect(tree).not.toContain("Unrendered");
      expect(tree).not.toContain("Wrong label");
    }
  });
});

// Chromium names no `generic`, so a `<div>` of text is an unnamed generic with
// its text on a text run of its own. The native normalizer dropped both, and
// beside other content the text printed nowhere: an APG pattern card's
// description beside the link to the pattern, a sentence beside a button. The
// native tree keeps such a block now, named from its own text, as the DOM
// producer does. A generic prints only with `includeGeneric`, in either tree.
describe("a block of text beside other content", () => {
  it("is a generic named from its own text in both producers", async () => {
    await session.open(
      dataUrl(
        `<main>` +
          `<ul><li><a href="#ws"><h2>Window Splitter</h2></a><div>A window splitter is a moveable separator.</div></li></ul>` +
          `<div>Loose block</div><button>Save</button>` +
          `<div role="dialog"><div>Delete this project?</div><button>Cancel</button></div>` +
          `<nav><div>Only text</div></nav>` +
          `</main>` +
          `<div>Outside every landmark</div>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false, includeGeneric: true },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
      includeGeneric: true,
    });

    for (const [producer, tree] of [
      ["dom", domTree],
      ["native", nativeTree],
    ]) {
      const lines = tree.split("\n").map((l) => l.trim());
      for (const text of [
        "A window splitter is a moveable separator.",
        "Loose block",
        "Delete this project?",
        "Only text",
        "Outside every landmark",
      ]) {
        expect(lines, producer).toContain(`generic "${text}"`);
      }
      // The dialog's message is content, not its name.
      expect(lines, producer).toContain("dialog");
      expect(lines, producer).toContain("navigation");
    }
  });

  it("is never made of what a field holds, its own node gone", async () => {
    // `role="none"` on a disabled field takes the field's node out of
    // Chromium's tree, and leaves its inner text box as a bare generic: the
    // AX tree can't tell it from a `<div>`, so the DOM walk does.
    await session.open(
      dataUrl(
        `<main>` +
          `<input disabled role="none" autocomplete="cc-number" value="4111111111111111">` +
          `<input type="password" disabled role="presentation" value="hunter2">` +
          `<textarea disabled role="none">private note</textarea>` +
          `<input type="date" disabled role="none" value="2026-10-18">` +
          `<ul><li><input disabled role="none" value="item-secret"></li></ul>` +
          `<div>Loose block</div><button>Pay</button>` +
          `</main>`,
      ),
    );
    for (const redactInput of [false, true]) {
      const tree = serializeTree(await session.nativeTree({ redactInput }), {
        markFocus: false,
        includeGeneric: true,
      });
      for (const held of [
        "4111111111111111",
        "•",
        "private note",
        "/",
        "item-secret",
      ]) {
        expect(tree, `${held} (strict: ${redactInput})`).not.toContain(held);
      }
      expect(tree).toContain('generic "Loose block"');
    }
  });

  it("never names what holds a field after its value, the field's node gone", async () => {
    // Chromium still names a cell, a link, a button or a labelled region from
    // what a disabled `role="none"` field holds, and a month input's parts
    // still announce the month and year. What stands in for the field is
    // classified by its own markup.
    await session.open(
      dataUrl(
        `<main><table>` +
          `<tr><td><input disabled role="none" autocomplete="cc-number" value="4111111111111111"></td></tr>` +
          `<tr><td><input disabled role="presentation" type="password" value="hunter2"></td></tr>` +
          `<tr><td><textarea disabled role="none" autocomplete="cc-number">4222222222222222</textarea></td></tr>` +
          `<tr><td><input disabled role="none" autocomplete="cc-number" placeholder="Card number"></td></tr>` +
          `<tr><td><input disabled role="none" value="plain-value"></td></tr>` +
          `</table>` +
          `<a href="#x"><input disabled role="none" autocomplete="cc-csc" value="321"> card code</a>` +
          `<label><input type="checkbox"> Use <input disabled role="none" value="label-secret"></label>` +
          `<p><input type="month" disabled role="none" autocomplete="cc-exp" value="2030-04"></p>` +
          `<div id="lbl"><input disabled role="none" autocomplete="cc-number" value="4444444444444444"></div>` +
          `<div role="region" aria-labelledby="lbl">Region</div>` +
          `</main>`,
      ),
    );
    for (const redactInput of [false, true]) {
      const tree = serializeTree(await session.nativeTree({ redactInput }), {
        markFocus: false,
        values: true,
      });
      for (const held of [
        "4111",
        "4222",
        "4444",
        "321",
        "•",
        "April",
        "2030",
      ]) {
        expect(tree, `${held} (strict: ${redactInput})`).not.toContain(held);
      }
      // An empty field gives nothing away: its placeholder names its cell.
      expect(tree).toContain('LayoutTableCell "Card number"');
      expect(tree).toContain('region "[redacted]"');
      expect(tree).toContain('link "[redacted]"');
    }
    // A value that isn't sensitive is page content by default, and withheld
    // in strict mode.
    const shown = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });
    expect(shown).toContain('LayoutTableCell "plain-value"');
    expect(shown).toContain('checkbox "Use label-secret"');
    const strict = serializeTree(
      await session.nativeTree({ redactInput: true }),
      { markFocus: false },
    );
    expect(strict).not.toContain("plain-value");
    expect(strict).not.toContain("label-secret");
  });

  it("never names what references a field after its value, the field's node gone", async () => {
    // `aria-labelledby` and `aria-describedby` still read a disabled
    // `role="none"` field, which has no node of its own to point at: what
    // stands in for it answers for it. And a field masked by CSS in circles
    // or squares gives its length away as bullets do.
    await session.open(
      dataUrl(
        `<main>` +
          `<div role="region" aria-labelledby="cc">Saved card</div>` +
          `<p><input id="cc" disabled role="none" autocomplete="cc-number" value="4111111111111111"></p>` +
          `<div role="region" aria-labelledby="ta">Saved note</div>` +
          `<p><textarea id="ta" disabled role="none" autocomplete="cc-number">4222222222222222</textarea></p>` +
          `<div role="region" aria-labelledby="exp">Expiry</div>` +
          `<p><input id="exp" type="month" disabled role="none" autocomplete="cc-exp" value="2030-04"></p>` +
          `<div role="region" aria-labelledby="pw">Vault</div>` +
          `<p><input id="pw" disabled role="none" type="password" value="hunter2"></p>` +
          `<button aria-describedby="cvc">Pay</button>` +
          `<p><input id="cvc" disabled role="none" autocomplete="cc-csc" value="321"></p>` +
          `<div role="region" aria-labelledby="pv">Plain</div>` +
          `<p><input id="pv" disabled role="none" value="plain-value"></p>` +
          `<table>` +
          `<tr><td><input disabled role="none" style="-webkit-text-security: circle" value="482913"></td></tr>` +
          `<tr><td><input disabled role="none" style="-webkit-text-security: square" value="482913"></td></tr>` +
          `</table>` +
          `</main>`,
      ),
    );
    for (const redactInput of [false, true]) {
      const tree = await session.nativeTree({ redactInput });
      const text = serializeTree(tree, { markFocus: false, values: true });
      for (const held of [
        "4111",
        "4222",
        "April",
        "2030",
        "321",
        "•",
        "◦",
        "■",
      ]) {
        expect(text, `${held} (strict: ${redactInput})`).not.toContain(held);
      }
      const pay = [...tree.nodes.values()].find(
        (n) => n.a11y.role === "button",
      );
      expect(pay?.a11y.description, `strict: ${redactInput}`).toBe("");
    }
    // A field that isn't sensitive names what references it, except in
    // strict mode.
    expect(
      serializeTree(await session.nativeTree(), { markFocus: false }),
    ).toContain('region "plain-value"');
    expect(
      serializeTree(await session.nativeTree({ redactInput: true }), {
        markFocus: false,
      }),
    ).not.toContain("plain-value");
  });

  it("keeps a field's mask, a button's label and a pseudo-element apart", async () => {
    // A field masked by CSS gives its length away as bullets whatever its
    // markup. A button's internals hold the page's label. And a `::before` or
    // `::after` laid out as a box has a node of its own, keyed to the
    // pseudo-element, which the DOM walk must see as the page's.
    await session.open(
      dataUrl(
        `<style>` +
          `a.ext::after { content: " (opens)"; display: inline-block; }` +
          `td.req::before { content: "Required: "; display: block; }` +
          `button.ico::before { content: "+"; display: inline-block; }` +
          `</style>` +
          `<main><table>` +
          `<tr><td><input disabled role="none" style="-webkit-text-security: disc" value="482913"></td></tr>` +
          `<tr><td><input type="submit" disabled role="none" value="Pay now"></td></tr>` +
          `<tr><td class="req">Name</td></tr>` +
          `</table>` +
          `<a class="ext" href="#docs">Docs</a>` +
          `<button class="ico">Add</button>` +
          `</main>`,
      ),
    );
    for (const redactInput of [false, true]) {
      const tree = serializeTree(await session.nativeTree({ redactInput }), {
        markFocus: false,
      });
      expect(tree, `strict: ${redactInput}`).not.toMatch(/[•●]/);
      expect(tree, `strict: ${redactInput}`).toContain(
        'LayoutTableCell "Pay now"',
      );
      expect(tree, `strict: ${redactInput}`).toContain(
        'LayoutTableCell "Required: Name"',
      );
      expect(tree, `strict: ${redactInput}`).toContain('link "Docs (opens)"');
      expect(tree, `strict: ${redactInput}`).toContain('button "+ Add"');
    }
  });

  it("is never kept where its text is already a name, a value or typed", async () => {
    await session.open(
      dataUrl(
        `<main>` +
          `<a href="#card"><div>Card title</div><div>Card desc</div><img alt="pic" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></a>` +
          `<label>Email <div>hint</div><input></label>` +
          `<input type="date" aria-label="Due" value="2026-10-18">` +
          `<div contenteditable="true"><div>typed line</div><a href="#lnk">lnk</a></div>` +
          `<button>Go</button>` +
          `</main>`,
      ),
    );
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
      includeGeneric: true,
    });
    expect(nativeTree).toContain('link "Card title Card desc pic"');
    expect(nativeTree).toContain('textbox "Email hint"');
    expect(nativeTree).not.toMatch(/generic "/);
    expect(nativeTree).not.toContain("typed");
  });
});

// A child lends an ancestor's name its own text alternative — an image's alt,
// an aria-label, an SVG's <title> — before anything is read from its content
// (accname §2F.iii). The DOM producer once read content only, so a logo link
// came out unnamed and an icon button was named after its glyph.
describe("a name from content reads each child's text alternative", () => {
  it("names the same in both producers", async () => {
    await session.open(
      dataUrl(
        `<meta charset="utf-8"><main>
          <a href="/"><img alt="Home"></a>
          <button><img alt="Print"></button>
          <a href="/kb"><img alt="Help"> center</a>
          <button><span aria-label="Close">×</span></button>
          <h2><img alt="Acme"></h2>
          <button><span role="img">★</span> Favourite</button>
          <button><svg width="8" height="8"><title>Settings</title></svg></button>
          <h3>Go to<a href="/docs" aria-label="Docs">D</a>now</h3>
          <label for="q"><img alt="Search"></label><input id="q">
          <textarea placeholder="Your reply"></textarea>
          <a href="/start"><svg role="img" aria-labelledby="start" width="8" height="8"></svg><span id="start">Start</span></a>
          <a href="/logo"><img aria-label=" " alt="Logo"></a>
          <div id="who">Name <span id="req"><img alt="star"> required</span></div>
          <input aria-labelledby="who req">
          <h4>Go to<a href="/next"><img alt="Next"></a>now</h4>
          <button aria-labelledby="chart">x</button><span id="chart" role="img">Revenue up</span>
        </main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });

    for (const tree of [domTree, nativeTree]) {
      const lines = tree.split("\n").map((l) => l.trim());
      for (const expected of [
        'link "Home"',
        'button "Print"',
        'link "Help center"',
        'button "Close"',
        'heading "Acme" (level 2)',
        'button "Favourite"',
        'button "Settings"',
        'heading "Go to Docs now" (level 3)',
        'textbox "Search"',
        'textbox "Your reply"',
        'link "Start"',
        'link "Logo"',
        'textbox "Name star required star required"',
        'heading "Go toNextnow" (level 4)',
        'button "Revenue up"',
      ]) {
        expect(lines).toContain(expected);
      }
    }
  });
});

// A role-less inline wrapper gets no node of its own in Chromium, so its text
// is the paragraph's. The DOM producer once read only a paragraph's own text
// nodes, so the words in a `<span>`, a `<b>` or an unknown element went
// missing from every printed tree: v-html's `<semanticnavigator>` cut a docs
// card to "Drop in", and a highlighted code block printed as a bare `code`.
describe("a paragraph's text through role-less inline wrappers", () => {
  it("prints the same tree in both producers", async () => {
    await session.open(
      dataUrl(
        `<main>
          <p>Drop in <semanticnavigator> and the tree panel appears.</semanticnavigator></p>
          <p>A <span>span</span> <b>b</b> <x-foo>custom</x-foo> <span role="none">none</span> B</p>
          <p>A <a>anchor</a> <span role="">empty</span> <span role="foo">unknown</span> B</p>
          <p><span>only</span></p>
          <p>A<span>B</span>C</p>
          <p>Line one<br>Line two</p>
          <p>Hidden<br hidden>break</p>
          <p>A <span>s1 <em>em</em> <a href="#">L</a> s2</span> B</p>
          <p>Kept <span id="x">id</span> <span title="t">title</span> <span aria-live="polite">live</span> <label>label</label> out</p>
          <ul><li>Item <span>text</span></li></ul>
          <div role="status">Saved <span>3</span> files</div>
          <pre><code><span style="color: red">import</span><span> { a } </span><span>from</span><span> "b"</span><span>;</span></code></pre>
        </main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });

    const expected = [
      "main",
      '  paragraph "Drop in and the tree panel appears."',
      '  paragraph "A span b custom none B"',
      '  paragraph "A anchor empty unknown B"',
      '  paragraph "only"',
      '  paragraph "ABC"',
      '  paragraph "Line one Line two"',
      '  paragraph "Hiddenbreak"',
      // Text beside kept children: a `text` row per run, in reading order,
      // with the `<span>` part of the runs around it.
      "  paragraph",
      '    text "A s1"',
      '    emphasis "em"',
      '    link "L"',
      '    text "s2 B"',
      '  paragraph "Kept out"',
      "  list",
      '    listitem "Item text"',
      '  status "Saved 3 files"',
      '  code "import { a } from "b";"',
    ];
    expect(domTree.split("\n")).toEqual(expected);
    // A list item carries no level in either producer.
    expect(nativeTree.split("\n")).toEqual(expected);
  });
});

// A prose element that mixes its text with children that have a node of their
// own keeps the reading order: Chromium hangs `StaticText, link, StaticText`
// on the paragraph, and both producers print each run as a `text` row there.
// Folded into the paragraph's name, the runs read "You accept our and have read
// our ." and said where neither link sits.
describe("text beside kept children", () => {
  it("reads in order in both producers", async () => {
    await session.open(
      dataUrl(
        `<main>
          <p>You accept our <a href="/terms">terms</a> and have read our <a href="/privacy">privacy policy</a>.</p>
          <p>Run <code>pnpm verify</code> before you <strong>push</strong>, <b>always</b>.</p>
          <p>Sent</p>
          <p>Pure <b>bold</b> text.</p>
          <h2>Read the <a href="/docs">docs</a></h2>
          <ul><li>Buy <a href="/milk">milk</a> now</li><li>Plain item</li></ul>
          <blockquote>Quote <a href="/src">source</a></blockquote>
          <p><a href="/a">a</a> <a href="/b">b</a></p>
          <p>Line one<br>Line two <a href="/c">c</a></p>
          <p aria-label="Named">Text <a href="/d">d</a></p>
        </main>`,
      ),
    );
    const domTree = await session.call<string>("treeSnapshot", "body", [
      { markFocus: false },
    ]);
    const nativeTree = serializeTree(await session.nativeTree(), {
      markFocus: false,
    });

    const expected = [
      "main",
      "  paragraph",
      '    text "You accept our"',
      '    link "terms"',
      '    text "and have read our"',
      '    link "privacy policy"',
      '    text "."',
      "  paragraph",
      '    text "Run"',
      '    code "pnpm verify"',
      '    text "before you"',
      '    strong "push"',
      '    text ", always."',
      '  paragraph "Sent"',
      '  paragraph "Pure bold text."',
      '  heading "Read the docs" (level 2)',
      '    link "docs"',
      "  list",
      "    listitem",
      '      text "Buy"',
      '      link "milk"',
      '      text "now"',
      '    listitem "Plain item"',
      "  blockquote",
      '    text "Quote"',
      '    link "source"',
      "  paragraph",
      '    link "a"',
      '    link "b"',
      "  paragraph",
      '    text "Line one Line two"',
      '    link "c"',
      '  paragraph "Named"',
      '    link "d"',
    ];
    expect(domTree.split("\n")).toEqual(expected);
    expect(nativeTree.split("\n")).toEqual(expected);
  });
});

// accname §2A: `visibility: hidden` and `collapse` text is hidden, so it names
// nothing and describes nothing, unless the traversal began at a hidden node.
// The DOM producer used to read it all; Chromium and the native producer never
// did. `visibility` is per element: a child may set itself visible again.
describe("visibility:hidden text in names and descriptions", () => {
  const H = `style="visibility:hidden"`;
  const cases: [string, string, Record<string, [string, string?]>][] = [
    [
      "name from content, a label and a label's wrapper",
      `<h2 id="h">visible <span ${H}>hidden</span> more</h2>` +
        `<label for="i">Email <span ${H}>(hidden)</span></label><input id="i">` +
        `<label>Wrapped <span ${H}>(hidden)</span><input id="w"></label>` +
        `<button id="c">visible <span style="visibility:collapse">collapsed</span></button>`,
      {
        h: ["visible more"],
        i: ["Email"],
        w: ["Wrapped"],
        c: ["visible"],
      },
    ],
    [
      "a reference to a visible target, and a description",
      `<span id="l">foo <span ${H}>bar</span></span><button id="lb" aria-labelledby="l">x</button>` +
        `<button id="d" aria-describedby="dd">b</button><p id="dd">Help <span ${H}>secret</span></p>`,
      { lb: ["foo"], d: ["b", "Help"] },
    ],
    [
      "a child that sets itself visible again, and aria-label as the fallback",
      `<h2 id="v">visible <span ${H}>hidden <span style="visibility:visible">un-hidden</span></span></h2>` +
        `<button id="f" aria-labelledby="s5" aria-label="foo"><span id="s5"><span ${H}>label</span></span>x</button>`,
      { v: ["visible un-hidden"], f: ["foo"] },
    ],
    [
      "a hidden target, which lends its whole subtree",
      `<span id="t" ${H}>foo <span ${H}>bar</span></span><button id="tb" aria-labelledby="t">x</button>`,
      { tb: ["foo bar"] },
    ],
  ];

  it.each(cases)("%s", async (_case, html, want) => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(html);
      await page.addScriptTag({ content: pageBundleSource() });
      const dom = await page.evaluate(() => {
        const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
          extractA11yTree(root: Element): ExtractionResult;
        };
        return [...ra.extractA11yTree(document.body).nodes.values()];
      });
      const native = [...(await nativeTree(page)).nodes.values()];
      const read = (nodes: SemanticNode[]) =>
        Object.fromEntries(
          Object.keys(want).map((id) => {
            const node = nodes.find((n) => n.dom?.attributes["id"] === id);
            return [id, [node?.a11y.name, node?.a11y.description || undefined]];
          }),
        );
      const expected = Object.fromEntries(
        Object.entries(want).map(([id, [name, description]]) => [
          id,
          [name, description],
        ]),
      );
      expect(read(native), "native").toStrictEqual(expected);
      expect(read(dom), "dom").toStrictEqual(expected);
    } finally {
      await browser.close();
    }
  });
});

// HTML-AAM names an option and optgroup from their `label` attribute, an
// output, meter and progress from an associated label, and a text input from
// aria-placeholder after placeholder. The DOM producer read none of them.
describe("host-language name sources", () => {
  it("name option, optgroup, output, meter, progress and aria-placeholder alike in both producers", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(
        `<select><option label="Lab">Text</option></select>` +
          `<select><optgroup label="EU"><option>France</option></optgroup></select>` +
          `<label for="o">Result</label><output id="o">42</output>` +
          `<label for="m">Disk</label><meter id="m" value="0.5">half</meter>` +
          `<label for="p">Upload</label><progress id="p" value="0.3">30%</progress>` +
          `<input aria-placeholder="Ph">`,
      );
      await page.addScriptTag({ content: pageBundleSource() });
      const dom = await page.evaluate(() => {
        const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
          extractA11yTree(root: Element): ExtractionResult;
        };
        return [...ra.extractA11yTree(document.body).nodes.values()];
      });
      const native = [...(await nativeTree(page)).nodes.values()];
      const targets = [
        "option:Lab",
        "group:EU",
        "status:Result",
        "meter:Disk",
        "progressbar:Upload",
        "textbox:Ph",
      ];
      const read = (nodes: SemanticNode[]) =>
        targets.filter((t) =>
          nodes.some((n) => `${n.a11y.role}:${n.a11y.name}` === t),
        );
      expect(read(dom), "dom").toStrictEqual(targets);
      expect(read(native), "native").toStrictEqual(targets);
    } finally {
      await browser.close();
    }
  });
});

// AccName 1.2 step 2F makes a shadow root's children the host's rendered
// children, whatever the root's mode. Page script cannot reach a closed root,
// and the DOM producer runs as page script, so its tree has an empty host
// where Chromium's own tree has the content. This is a documented limitation
// of the in-page walk (see the troubleshooting guide), pinned here because the
// parity overlap percentage (`shared / domCount`) never drops for a node only
// native has; only the `onlyNative` list names it.
describe("a closed shadow root", () => {
  it("is empty to the DOM producer and read by the native producer", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(
        `<x-closed></x-closed>` +
          `<script>customElements.define("x-closed", class extends HTMLElement {` +
          `connectedCallback() { this.attachShadow({ mode: "closed" }).innerHTML = "<button>Closed button</button>"; }` +
          `});</script>`,
      );
      // The host must be upgraded, so an empty DOM tree means "closed root
      // unreadable" and not "component never rendered".
      await page.waitForFunction(() => customElements.get("x-closed"));
      await page.addScriptTag({ content: pageBundleSource() });
      const dom = await page.evaluate(() => {
        const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
          extractA11yTree(root: Element): ExtractionResult;
        };
        const result = ra.extractA11yTree(document.body);
        return {
          producer: result.source.producer,
          lines: [...result.nodes.values()].map(
            (n) => `${n.a11y.role} "${n.a11y.name}"`,
          ),
        };
      });
      const native = await nativeTree(page);
      const nativeLines = [...native.nodes.values()].map(
        (n) => `${n.a11y.role} "${n.a11y.name}"`,
      );

      expect(dom.producer).toBe("dom");
      expect(native.source.producer).toBe("native");
      expect(dom.lines).not.toContain('button "Closed button"');
      expect(nativeLines).toContain('button "Closed button"');
      expect(
        computeParity(dom.lines.join("\n"), nativeLines.join("\n")).onlyNative,
      ).toContain('button "Closed button"');
    } finally {
      await browser.close();
    }
  });
});
