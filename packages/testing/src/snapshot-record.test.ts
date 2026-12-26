import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  boxedOutlineSnapshot,
  boxedTabSequenceSnapshot,
  boxedTreeSnapshot,
} from "./matchers.js";
import { a11ySnapshotSerializer } from "./snapshot-box.js";
import {
  bindSnapshotRecorder,
  recordFolder,
  TREES_DIR_ENV,
  type SnapshotRecord,
} from "./snapshot-record.js";

import {
  a11yDiff,
  capture,
  extract,
  getTabSequence,
  outlineSnapshot,
  tabSequenceSnapshot,
  type ExtractionResult,
} from "./index.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "a11y-trees-"));
  process.env[TREES_DIR_ENV] = dir;
  bindSnapshotRecorder(expect);
});

afterEach(() => {
  delete process.env[TREES_DIR_ENV];
  rmSync(dir, { recursive: true, force: true });
  document.body.innerHTML = "";
});

function mount(html: string): HTMLElement {
  document.body.innerHTML = `<main>${html}</main>`;
  return document.querySelector("main")!;
}

/** The files the recorder wrote, as written. */
function rawRecords(under = dir): string[] {
  const found: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else found.push(readFileSync(path, "utf8"));
    }
  };
  walk(under);
  return found;
}

/** What the recorder wrote, in the order the test took them. */
function records(under = dir): SnapshotRecord[] {
  return rawRecords(under)
    .map((raw) => JSON.parse(raw) as SnapshotRecord)
    .sort((a, b) => a.sequence - b.sequence);
}

function nodeOf(record: SnapshotRecord, role: string) {
  return record.tree!.nodes.find(([, node]) => node.a11y.role === role)![1];
}

function roles(record: SnapshotRecord, side: "tree" | "before" | "after") {
  return record[side]!.nodes.map(([, node]) => node.a11y.role);
}

describe("snapshot recorder", () => {
  it("writes the tree behind a boxed tree snapshot", () => {
    const box = boxedTreeSnapshot(mount(`<h1>Hi</h1><button>Go</button>`));
    expect(a11ySnapshotSerializer.serialize(box)).toBe(box.text);

    const [record] = records();
    expect(record).toMatchObject({
      version: 2,
      kind: "tree",
      index: 1,
      text: box.text,
      test: "snapshot recorder > writes the tree behind a boxed tree snapshot",
      file: expect.stringMatching(/snapshot-record\.test\.ts$/),
    });
    expect(roles(record!, "tree")).toEqual(
      expect.arrayContaining(["heading", "button"]),
    );
  });

  it("drops a relation's link to a row the record no longer holds, and keeps one to a row it does", () => {
    const box = boxedTreeSnapshot(
      mount(
        `<button id="b" aria-controls="gone kept">Go</button>` +
          `<div role="region" aria-label="Kept" id="kept">k</div>` +
          `<div contenteditable="true" role="textbox" aria-label="Notes">` +
          `<p id="gone">draft text</p></div>`,
      ),
    );
    a11ySnapshotSerializer.serialize(box);
    const [record] = records();
    const rows = new Map(record!.tree!.nodes);
    const button = nodeOf(record!, "button");
    const ids = button.a11y.relations?.controls ?? [];
    expect(ids).toHaveLength(1);
    expect(rows.get(ids[0]!)?.a11y.name).toBe("Kept");
    for (const [, node] of record!.tree!.nodes) {
      for (const list of Object.values(node.a11y.relations ?? {})) {
        for (const id of list) expect(rows.has(id)).toBe(true);
      }
    }
  });

  it("writes the whole tree behind a tab sequence, to open on the TAB view", () => {
    const root = mount(
      `<h1>Hi</h1><a href="/a">Home</a><p>Text</p><button>Go</button>`,
    );
    const box = boxedTabSequenceSnapshot(root);
    expect(box.text).toBe(tabSequenceSnapshot(root));
    a11ySnapshotSerializer.serialize(box);

    const [record] = records();
    expect(record).toMatchObject({ kind: "tree", view: "tab", text: box.text });
    // The tree, not only its tab stops: the TAB view is one view of it.
    expect(roles(record!, "tree")).toEqual(
      expect.arrayContaining(["heading", "link", "paragraph", "button"]),
    );
  });

  it("prints a ghost stop with the recorder on, as it does with it off", () => {
    const root = mount(
      `<div aria-hidden="true"><button>Close</button></div><button>end</button>`,
    );
    const box = boxedTabSequenceSnapshot(root);
    expect(box.text).toBe(tabSequenceSnapshot(root));
    expect(box.text).toBe('button "Close" [aria-hidden]\nbutton "end"');
  });

  it("keeps the DOM tree for the tab sequence and an a11y tree without aria-hidden controls for the A11Y view", () => {
    const root = mount(
      `<div aria-hidden="true"><button>Close</button></div><button>Continue</button>`,
    );
    a11ySnapshotSerializer.serialize(boxedTabSequenceSnapshot(root));

    const [record] = records();
    expect(record!.view).toBe("tab");
    expect(names(record!.tree!)).toEqual(
      expect.arrayContaining(["Close", "Continue"]),
    );
    expect(names(record!.a11yTree!)).toContain("Continue");
    expect(names(record!.a11yTree!)).not.toContain("Close");
  });

  it("applies redact to the a11y tree's attributes as to the tree's", () => {
    const root = mount(
      `<button data-token="secret-123">Go</button><button>Next</button>`,
    );
    a11ySnapshotSerializer.serialize(
      boxedTabSequenceSnapshot(root, { redact: [/secret-123/] }),
    );
    expect(rawRecords().join("\n")).not.toContain("secret-123");
  });

  it("writes no separate a11y tree for a snapshot that already read one", () => {
    a11ySnapshotSerializer.serialize(
      boxedTreeSnapshot(mount(`<button>Go</button>`)),
    );
    expect(records()[0]!.a11yTree).toBeUndefined();
  });

  it("records the tree a boxed snapshot read with exclude, without what it left out", () => {
    document.body.innerHTML = `<main><h1>Orders</h1><button>New order</button></main>
      <aside id="dev-overlay"><button>Switch variant</button></aside>`;
    const out = { exclude: ["#dev-overlay"] };
    const box = boxedTabSequenceSnapshot(document.body, out);
    expect(box.text).toBe(tabSequenceSnapshot(document.body, out));
    expect(box.text).toBe('Excluded: #dev-overlay\n\nbutton "New order"');
    a11ySnapshotSerializer.serialize(box);

    const [record] = records();
    expect(record).toMatchObject({ kind: "tree", view: "tab", text: box.text });
    expect(roles(record!, "tree")).toEqual(
      expect.arrayContaining(["main", "heading", "button"]),
    );
    expect(roles(record!, "tree")).not.toContain("complementary");
  });

  it("refuses a root inside what exclude leaves out with the recorder on, as with it off", () => {
    document.body.innerHTML = `<aside id="dev-overlay"><button>Switch</button></aside>`;
    const overlay = document.querySelector("#dev-overlay")!;
    const out = { exclude: ["#dev-overlay"] };
    for (const [boxed, fn] of [
      [boxedTreeSnapshot, "serializeTree"],
      [boxedOutlineSnapshot, "serializeOutline"],
      [boxedTabSequenceSnapshot, "serializeTabSequence"],
    ] as const) {
      expect(() => boxed(overlay, out)).toThrow(
        `${fn}: the root element is inside what exclude leaves out, so there is nothing to read.`,
      );
    }
    expect(() => boxedTreeSnapshot(document.body, { exclude: ["!!"] })).toThrow(
      'Invalid exclude: "!!".',
    );
    expect(records()).toEqual([]);
  });

  it("writes the whole tree behind an outline, to open on the headings", () => {
    const root = mount(`<h1>Hi</h1><h2>More</h2><button>Go</button>`);
    const box = boxedOutlineSnapshot(root);
    expect(box.text).toBe(outlineSnapshot(root));
    a11ySnapshotSerializer.serialize(box);

    const [record] = records();
    expect(record).toMatchObject({
      kind: "tree",
      view: "headings",
      text: box.text,
    });
    expect(roles(record!, "tree")).toEqual(
      expect.arrayContaining(["heading", "button"]),
    );
  });

  it("names no view for a snapshot of the whole tree", () => {
    a11ySnapshotSerializer.serialize(
      boxedTreeSnapshot(mount(`<button>Go</button>`)),
    );
    expect(records()[0]).not.toHaveProperty("view");
  });

  describe("a tab stop the record can't place", () => {
    /** A roving-tabindex list box a card-expiry field controls: 03 is chosen. */
    const months = (others: string) =>
      `<input role="combobox" aria-label="Month" aria-expanded="true" aria-controls="lb" autocomplete="cc-exp-month">` +
      `<ul role="listbox" id="lb" aria-label="Months">` +
      `<li role="option" id="o1" ${others}>01</li>` +
      `<li role="option" id="o3" tabindex="0" aria-selected="true">03</li></ul>`;

    /** A recorded option, less what sets any two options apart: its own
     *  name, text and element id. */
    const shape = (record: SnapshotRecord, name: string) => {
      const node = record.tree!.nodes.find(
        ([, n]) => n.a11y.role === "option" && n.a11y.name === name,
      )![1];
      const { id: _id, ...attributes } = node.dom!.attributes;
      return {
        a11y: { ...node.a11y, name: "" },
        interaction: node.interaction,
        dom: {
          ...node.dom!,
          attributes,
          textContent: null,
          descendantText: "",
          locator: undefined,
        },
      };
    };

    for (const others of ['tabindex="-1"', ""]) {
      for (const redactInput of [false, true]) {
        it(`says no sensitive choice: options ${others || "without tabindex"}, redactInput ${redactInput}`, () => {
          const root = mount(months(others));
          root.querySelector<HTMLElement>("#o3")!.focus();
          const box = boxedTabSequenceSnapshot(root, { redactInput });
          // The text names the stop `[redacted]`…
          expect(box.text).toContain('option "[redacted]" [focused]');
          a11ySnapshotSerializer.serialize(box);
          a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));

          // …and neither record says which option it is: the chosen one
          // reads as the other does, and focus is on the list.
          for (const record of records()) {
            expect(shape(record, "03")).toEqual(shape(record, "01"));
            const focused = new Map(record.tree!.nodes).get(
              record.tree!.focusedId!,
            );
            expect(focused?.a11y.role).toBe("listbox");
            expect(JSON.stringify(record.tree)).not.toContain("choiceWithheld");
          }
          // The TAB view can't list that stop, so the record opens on the tree.
          expect(records()[0]).not.toHaveProperty("view");
        });
      }
    }

    const COMPOSER = `
      <h1>Compose</h1>
      <div contenteditable="true" role="textbox" aria-label="Message">
        <p>Reset link: <a href="https://x.test/reset?token=abc123">https://x.test/reset?token=abc123</a></p>
        <h3>Q3 layoffs plan</h3>
        <p>cc <a contenteditable="false" href="/u/alice" aria-label="Mention Alice">@alice</a></p>
      </div>
      <article><div contenteditable="true">my password is hunter2</div></article>`;

    it("moves a diff's focus off a sensitive choice's option, on both sides", () => {
      const root = mount(months('tabindex="-1"'));
      root.querySelector<HTMLElement>("#o1")!.focus();
      const before = capture(root);
      root.querySelector<HTMLElement>("#o3")!.focus();
      a11ySnapshotSerializer.serialize(a11yDiff(before, root));

      const [record] = records();
      for (const side of ["before", "after"] as const) {
        const focus =
          side === "before" ? record!.focusBefore : record!.focusAfter;
        expect(new Map(record![side]!.nodes).get(focus!)?.a11y.role).toBe(
          "listbox",
        );
      }
    });

    /** Three choices in a dialog a card-expiry field controls. */
    const popup = (items: string) =>
      `<input role="combobox" aria-label="Month" aria-expanded="true" aria-controls="pop" autocomplete="cc-exp-month">` +
      `<div role="dialog" id="pop" aria-label="Months">${items}</div>`;

    // Outside a list box or a grid, the tree marks only the chosen item: the
    // one whose own choice state it withheld.
    const onlyChosenMarked = [
      {
        role: "button",
        html: popup(
          `<button id="c1" aria-pressed="true">01</button><button id="c2">02</button><button id="c3">03</button>`,
        ),
        choose: (el: Element, on: boolean) =>
          on
            ? el.setAttribute("aria-pressed", "true")
            : el.removeAttribute("aria-pressed"),
      },
      {
        role: "tab",
        html: popup(
          `<div role="tablist" aria-label="Months">` +
            `<div role="tab" id="c1" tabindex="0" aria-selected="true">01</div>` +
            `<div role="tab" id="c2" tabindex="-1">02</div>` +
            `<div role="tab" id="c3" tabindex="-1">03</div></div>`,
        ),
        choose: (el: Element, on: boolean) => {
          el.setAttribute("tabindex", on ? "0" : "-1");
          if (on) el.setAttribute("aria-selected", "true");
          else el.removeAttribute("aria-selected");
        },
      },
      {
        role: "link",
        html: popup(
          `<a id="c1" href="#" aria-current="true">01</a><a id="c2" href="#">02</a><a id="c3" href="#">03</a>`,
        ),
        choose: (el: Element, on: boolean) =>
          on
            ? el.setAttribute("aria-current", "true")
            : el.removeAttribute("aria-current"),
      },
    ];

    for (const { role, html, choose } of onlyChosenMarked) {
      it(`keeps a chosen ${role} that alone is marked as its siblings read, on both sides of a diff`, () => {
        const root = mount(html);
        const marked = [...extract(root).nodes.values()]
          .filter((n) => n.a11y.choiceWithheld)
          .map((n) => n.a11y.name);
        expect(marked).toEqual(["01"]);

        const read = (
          record: SnapshotRecord,
          side: "tree" | "before" | "after",
          name: string,
        ) => {
          const node = record[side]!.nodes.find(
            ([, n]) => n.a11y.role === role && n.a11y.name === name,
          )![1];
          const { id: _id, ...attributes } = node.dom!.attributes;
          return {
            states: node.a11y.states,
            interaction: node.interaction,
            attributes,
          };
        };

        a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));
        const before = capture(root);
        choose(root.querySelector("#c1")!, false);
        choose(root.querySelector("#c3")!, true);
        const diff = a11yDiff(before, root);
        expect(diff.text).toBe("(no changes)");
        a11ySnapshotSerializer.serialize(diff);

        const [tree, change] = records();
        for (const name of ["01", "03"]) {
          expect(read(tree!, "tree", name)).toEqual(read(tree!, "tree", "02"));
        }
        // What the text calls no change, the viewer marks as none: every
        // item reads the same before as after.
        for (const name of ["01", "02", "03"]) {
          expect(read(change!, "before", name)).toEqual(
            read(change!, "after", name),
          );
        }
      });
    }

    it("opens a tab sequence on the tree when it printed a stop as [redacted]", () => {
      const root = mount(onlyChosenMarked[0]!.html);
      const box = boxedTabSequenceSnapshot(root);
      expect(box.text).toContain('button "[redacted]"');
      a11ySnapshotSerializer.serialize(box);
      // The record keeps that stop by its name, as the other buttons read.
      expect(records()[0]).not.toHaveProperty("view");
    });

    it("moves focus on a date grid's day to the grid, not the day's cell", () => {
      const root = mount(
        `<input role="combobox" aria-label="Expiry" aria-expanded="true" aria-controls="cal" autocomplete="cc-exp">` +
          `<table role="grid" id="cal" aria-label="Days"><tbody><tr>` +
          `<td><button id="d14" tabindex="-1">14</button></td>` +
          `<td><button id="d15" tabindex="0" aria-pressed="true">15</button></td>` +
          `<td><button id="d16" tabindex="-1">16</button></td>` +
          `</tr></tbody></table>`,
      );
      const roleOf = (
        nodes: SnapshotRecord["tree"],
        id: string | null | undefined,
      ) => new Map(nodes!.nodes).get(id!)?.a11y.role;

      root.querySelector<HTMLElement>("#d15")!.focus();
      a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));
      const before = capture(root);
      root.querySelector<HTMLElement>("#d16")!.focus();
      a11ySnapshotSerializer.serialize(a11yDiff(before, root));

      const [tree, diff] = records();
      expect(roleOf(tree!.tree, tree!.tree!.focusedId)).toBe("grid");
      expect(roleOf(diff!.before, diff!.focusBefore)).toBe("grid");
      expect(roleOf(diff!.after, diff!.focusAfter)).toBe("grid");
      expect(diff!.focusBefore).toBe(diff!.focusAfter);
    });

    it("makes no tab stop of a chosen tab that focus has left", () => {
      // Manual activation: the arrow keys moved focus, and the stop, to 02,
      // while 01 stays selected.
      const root = mount(
        popup(
          `<div role="tablist" aria-label="Months">` +
            `<div role="tab" id="c1" tabindex="-1" aria-selected="true">01</div>` +
            `<div role="tab" id="c2" tabindex="0">02</div>` +
            `<div role="tab" id="c3" tabindex="-1">03</div></div>`,
        ),
      );
      root.querySelector<HTMLElement>("#c2")!.focus();
      const box = boxedTabSequenceSnapshot(root);
      a11ySnapshotSerializer.serialize(box);

      const [record] = records();
      const tree: ExtractionResult = {
        ...record!.tree!,
        nodes: new Map(record!.tree!.nodes),
      };
      const nameOf = (id: string) => tree.nodes.get(id)!.a11y.name;
      expect(getTabSequence(tree).map((n) => nameOf(n.id))).toEqual(
        getTabSequence(extract(root)).map((n) => n.a11y.name),
      );
      expect(record).toMatchObject({ view: "tab" });
      const tab = (name: string) =>
        [...tree.nodes.values()].find(
          (n) => n.a11y.role === "tab" && n.a11y.name === name,
        )!;
      expect(tab("01").dom!.attributes.tabindex).toBe("-1");
      expect(tab("01").interaction).toEqual(tab("03").interaction);
    });

    it.each([
      [
        "a list",
        `<ul aria-label="Months">` +
          `<li id="c1" tabindex="-1">01</li>` +
          `<li id="c2" tabindex="0" aria-current="true">02</li>` +
          `<li id="c3" tabindex="-1">03</li></ul>`,
      ],
      [
        "a grid",
        `<table role="grid" aria-label="May"><tbody><tr>` +
          `<td><span id="c1" tabindex="-1">01</span></td>` +
          `<td><span id="c2" tabindex="0" aria-current="date">02</span></td>` +
          `<td><span id="c3" tabindex="-1">03</span></td></tr></tbody></table>`,
      ],
      [
        "a list box",
        `<div role="listbox" aria-label="Months">` +
          `<div id="c1" tabindex="-1">01</div>` +
          `<div id="c2" tabindex="0" aria-selected="true">02</div>` +
          `<div id="c3" tabindex="-1">03</div></div>`,
      ],
    ])(
      "gives every item of a roving choice in %s the same actions, whatever its tabindex",
      (_, items) => {
        // A tabindex="0" stop gets a click from its tabindex, and its
        // tabindex="-1" peers, focus targets, none. A record mustn't tell
        // them apart, or it says which one is the stop.
        const root = mount(popup(items));
        root.querySelector<HTMLElement>("#c2")!.focus();
        a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));
        const nodes = records()[0]!.tree!.nodes.map(([, n]) => n);
        const item = (id: string) =>
          nodes.find((n) => n.dom?.attributes.id === id);
        expect(item("c2")?.interaction).toEqual(item("c1")?.interaction);
        expect(item("c2")?.interaction).toEqual(item("c3")?.interaction);
      },
    );

    it("keeps a chosen button as most of its siblings read, not as a disabled one", () => {
      a11ySnapshotSerializer.serialize(
        boxedTreeSnapshot(
          mount(
            popup(
              `<button disabled>00</button><button aria-pressed="true">01</button><button>02</button><button>03</button>`,
            ),
          ),
        ),
      );
      const nodes = records()[0]!.tree!.nodes.map(([, n]) => n);
      const button = (name: string) =>
        nodes.find((n) => n.a11y.role === "button" && n.a11y.name === name)!;
      expect(button("01").interaction).toEqual(button("02").interaction);
      expect(button("01").interaction?.isFocusable).toBe(true);
    });

    it("moves focus on a choice in a popup to the popup, not a grid around it", () => {
      // A saved-cards grid holds the expiry field and its popup in one cell.
      const root = mount(
        `<table role="grid" aria-label="Cards"><tbody><tr><td>` +
          `<input id="exp" role="combobox" aria-label="Month" aria-expanded="true" aria-controls="months" autocomplete="cc-exp-month">` +
          `<div role="dialog" id="months" aria-label="Months">` +
          `<button id="m3" aria-pressed="true">03</button><button>Cancel</button></div>` +
          `</td></tr></tbody></table>`,
      );
      root.querySelector<HTMLElement>("#exp")!.focus();
      const before = capture(root);
      root.querySelector<HTMLElement>("#m3")!.focus();
      a11ySnapshotSerializer.serialize(a11yDiff(before, root));
      a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));

      const [diff, tree] = records();
      const roleOf = (side: SnapshotRecord["tree"], id?: string | null) =>
        new Map(side!.nodes).get(id!)?.a11y.role;
      expect(roleOf(diff!.before, diff!.focusBefore)).toBe("combobox");
      expect(roleOf(diff!.after, diff!.focusAfter)).toBe("dialog");
      expect(roleOf(tree!.tree, tree!.tree!.focusedId)).toBe("dialog");
    });

    it("keeps the stops of an editor the tab order lists, and no other", () => {
      // A DOM-view read keeps a hidden button, which the tab order skips; a
      // tabindex out of range reads as none, so that button is a stop.
      const root = mount(
        `<div contenteditable="true" role="textbox" aria-label="Notes"><p><span contenteditable="false">` +
          `<button style="visibility: hidden">Hidden</button>` +
          `<button tabindex="-2147483649">Shown</button>` +
          `</span></p></div>`,
      );
      const box = boxedTabSequenceSnapshot(extract(root, "dom"));
      expect(box.text).toBe('textbox "Notes"\nbutton "Shown"');
      a11ySnapshotSerializer.serialize(box);

      const [record] = records();
      expect(record).toMatchObject({ view: "tab" });
      const buttons = record!.tree!.nodes.filter(
        ([, n]) => n.a11y.role === "button",
      );
      expect(buttons).toHaveLength(1);
    });

    it("opens an outline on the tree when a heading inside an editor is a stop", () => {
      // The record keeps the heading as a nameless stop, with no level.
      const root = mount(
        `<h1>Notes</h1><div contenteditable="true" role="textbox" aria-label="Notes">` +
          `<div contenteditable="false"><h3 tabindex="0">Plan</h3></div></div>`,
      );
      const box = boxedOutlineSnapshot(root);
      expect(box.text).toContain("h3 Plan");
      a11ySnapshotSerializer.serialize(box);
      expect(records()[0]).not.toHaveProperty("view");
    });

    it("keeps no state of a stop inside an editor", () => {
      a11ySnapshotSerializer.serialize(
        boxedTabSequenceSnapshot(
          mount(
            `<div contenteditable="true" role="textbox" aria-label="Notes"><p><span contenteditable="false"><input type="checkbox" checked aria-label="Pay rent"></span></p></div>`,
          ),
        ),
      );
      const [record] = records();
      const stop = record!.tree!.nodes.find(
        ([, n]) => n.a11y.role === "checkbox",
      )![1];
      expect(stop.a11y.name).toBe("[redacted]");
      expect(stop.a11y.states).toEqual({});
      expect(JSON.stringify(record!.tree)).not.toContain("Pay rent");
    });

    it("keeps no checkedness of a radio stop inside an editor", () => {
      a11ySnapshotSerializer.serialize(
        boxedTabSequenceSnapshot(
          mount(
            `<div contenteditable="true" role="textbox" aria-label="Notes"><p><span contenteditable="false"><input type="radio" name="r" aria-label="Pay rent" role="button" aria-pressed="true" checked></span></p></div>`,
          ),
        ),
      );
      const [record] = records();
      const stop = record!.tree!.nodes.find(
        ([, n]) => n.a11y.name === "[redacted]",
      )![1];
      expect(stop.interaction).not.toHaveProperty("radioChecked");
      expect(JSON.stringify(record!.tree)).not.toContain("radioChecked");
    });

    it("keeps the Tab view for a radio group that spans an editor boundary", () => {
      const box = boxedTabSequenceSnapshot(
        mount(
          `<form><input type="radio" name="r" aria-label="Outside"><div contenteditable="true" role="textbox" aria-label="Notes"><span contenteditable="false"><input type="radio" name="r" aria-label="Inside" checked></span></div></form>`,
        ),
      );
      a11ySnapshotSerializer.serialize(box);

      const [record] = records();
      // The text lists the editor's radio, and the record still opens on the Tab view.
      expect(box.text.split("\n")).toHaveLength(2);
      expect(box.text).toContain("Notes");
      expect(record).toMatchObject({ view: "tab" });
      const tree: ExtractionResult = {
        ...record!.tree!,
        nodes: new Map(record!.tree!.nodes),
      };
      expect(getTabSequence(tree).map((n) => n.a11y.name)).toEqual([
        "Notes",
        "[redacted]",
      ]);
      expect(JSON.stringify(record!.tree)).not.toContain("radioChecked");
    });

    it("leaves a radio group outside every editor as it was", () => {
      a11ySnapshotSerializer.serialize(
        boxedTabSequenceSnapshot(
          mount(
            `<input type="radio" name="q" aria-label="Q1"><input type="radio" name="q" aria-label="Q2" checked><div contenteditable="true" role="textbox" aria-label="Notes"><span contenteditable="false"><input type="radio" name="r" aria-label="Inside"></span></div>`,
          ),
        ),
      );
      const [record] = records();
      expect(record).toMatchObject({ view: "tab" });
      const radios = record!
        .tree!.nodes.map(([, n]) => n)
        .filter((n) => n.a11y.name === "Q1" || n.a11y.name === "Q2");
      expect(radios).toHaveLength(2);
      for (const radio of radios) {
        expect(radio.interaction).not.toHaveProperty("radioStopLeftOut");
        expect(radio.interaction?.radioGroup).toBeDefined();
      }
    });

    it("keeps an editor's tab stops in place, without their names", () => {
      const root = mount(COMPOSER);
      const box = boxedTabSequenceSnapshot(root);
      expect(box.text).toBe(
        ['textbox "Message"', 'link "Mention Alice"', "generic"].join("\n"),
      );
      a11ySnapshotSerializer.serialize(box);

      const [record] = records();
      expect(record).toMatchObject({ view: "tab" });
      const tree: ExtractionResult = {
        ...record!.tree!,
        nodes: new Map(record!.tree!.nodes),
      };
      expect(
        getTabSequence(tree).map((n) => `${n.a11y.role} ${n.a11y.name}`),
      ).toEqual(["textbox Message", "link [redacted]", "generic "]);
      const raw = JSON.stringify(record!.tree);
      for (const typed of [
        "Alice",
        "alice",
        "abc123",
        "Q3 layoffs",
        "hunter2",
      ]) {
        expect(raw).not.toContain(typed);
      }
    });

    it("opens an outline on the tree when the record leaves a heading out", () => {
      // The heading inside the editor is in the outline, not in the record.
      a11ySnapshotSerializer.serialize(boxedOutlineSnapshot(mount(COMPOSER)));
      expect(records()[0]!.text).toContain("h3 Q3 layoffs plan");
      expect(records()[0]).not.toHaveProperty("view");
    });

    it("opens an outline on the tree when the panel would list headings AT can't reach", () => {
      // A DOM-view tree keeps aria-hidden subtrees; the outline leaves them out.
      const root = mount(
        `<h2 aria-hidden="true">Decorative</h2><div aria-hidden="true"><h2>Behind a modal</h2></div><h2>Shown</h2>`,
      );
      const box = boxedOutlineSnapshot(extract(root, "dom"));
      expect(box.text).toBe("  h2 Shown");
      a11ySnapshotSerializer.serialize(box);
      a11ySnapshotSerializer.serialize(boxedOutlineSnapshot(root));

      const [dom, a11y] = records();
      expect(dom).not.toHaveProperty("view");
      // An a11y-view read leaves them out itself, so its record opens on them.
      expect(a11y).toMatchObject({ view: "headings" });
    });
  });

  it("redacts a tab sequence's record as its text", () => {
    const box = boxedTabSequenceSnapshot(
      mount(`<button>Order 4821-7730</button>`),
      { redact: [/\d{4}-\d{4}/] },
    );
    expect(box.text).toBe(`button "Order [REDACTED]"`);
    a11ySnapshotSerializer.serialize(box);
    expect(rawRecords().join("")).not.toContain("4821-7730");
  });

  it("writes both sides of a diff and where focus went", () => {
    const root = mount(`<button id="open">Open</button>`);
    root.querySelector<HTMLButtonElement>("#open")!.focus();
    const before = capture(root);
    root.insertAdjacentHTML(
      "beforeend",
      `<div role="alert" tabindex="-1" id="msg">Saved</div>`,
    );
    root.querySelector<HTMLElement>("#msg")!.focus();

    const box = a11yDiff(before, root);
    a11ySnapshotSerializer.serialize(box);

    const [record] = records();
    expect(record!.kind).toBe("diff");
    expect(roles(record!, "before")).not.toContain("alert");
    expect(roles(record!, "after")).toContain("alert");
    const after = new Map(record!.after!.nodes);
    expect(after.get(record!.focusBefore!)?.a11y.role).toBe("button");
    expect(after.get(record!.focusAfter!)?.a11y.role).toBe("alert");
  });

  it("redacts what the snapshot redacts, everywhere in the record", () => {
    const box = boxedTreeSnapshot(
      mount(`<button>Pay order 4821-7730</button>`),
      { redact: [/\d{4}-\d{4}/] },
    );
    a11ySnapshotSerializer.serialize(box);

    const [raw] = rawRecords();
    expect(raw).not.toContain("4821-7730");
    expect(raw).toContain("Pay order [REDACTED]");
  });

  it("redacts what a page supplied, never the ids the tree is built from", () => {
    const box = boxedTreeSnapshot(
      mount(
        `<button>Go 1</button><button>Go 2</button><a href="#3">Link 3</a>`,
      ),
      { redact: [/\d+/g] },
    );
    a11ySnapshotSerializer.serialize(box);

    const [record] = records();
    const ids = record!.tree!.nodes.map(([id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(4);
    const names = record!.tree!.nodes.map(([, node]) => node.a11y.name);
    expect(names).toContain("Go [REDACTED]");
    expect(JSON.stringify(record)).not.toMatch(/Go \d|Link \d/);
  });

  it("redacts the page's element ids and the references to them alike", () => {
    const box = boxedTreeSnapshot(
      mount(
        `<button id="order-4821" aria-describedby="hint-4821">Pay</button><p id="hint-4821">Charged today</p>`,
      ),
      { redact: [/\d{4}/g] },
    );
    a11ySnapshotSerializer.serialize(box);

    const [raw] = rawRecords();
    expect(raw).not.toContain("4821");
    const button = records()[0]!.tree!.nodes.find(
      ([, node]) => node.a11y.role === "button",
    )![1];
    // The references go wherever the record keeps them: the raw check above.
    expect(button.dom?.attributes.id).toBe("order-[REDACTED]");
  });

  it("redacts no attribute or property the viewer reads as structure", () => {
    const box = boxedTreeSnapshot(
      mount(
        `<h2>Title 2</h2><div role="dialog" tabindex="-1" aria-label="Step 1">x</div><a href="#a" tabindex="3">Link 4</a>`,
      ),
      { redact: [/\d+/g] },
    );
    a11ySnapshotSerializer.serialize(box);

    const [record] = records();
    expect(box.text).toContain("(level 2)");
    expect(nodeOf(record!, "heading").a11y.properties.level).toBe("2");
    expect(nodeOf(record!, "heading").a11y.name).toBe("Title [REDACTED]");
    expect(nodeOf(record!, "dialog").dom?.attributes.tabindex).toBe("-1");
    expect(nodeOf(record!, "link").dom?.attributes.tabindex).toBe("3");
  });

  it("files one test file's records apart per Vitest project", () => {
    const file = "src/p.test.ts";
    const folders = new Set([
      recordFolder(file),
      recordFolder(file, "jsdom"),
      recordFolder(file, "happy-dom"),
    ]);
    expect(folders.size).toBe(3);
  });

  it("orders and dates records by the real clock, not a faked one", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2020-01-01T00:00:00Z"));
    try {
      const root = mount(`<button>Go</button>`);
      a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));
      a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));
    } finally {
      vi.useRealTimers();
    }

    const [first, second] = records();
    expect(first!.recordedAt.startsWith("2020")).toBe(false);
    expect(second!.sequence).toBe(first!.sequence + 1);
  });

  it("throws on a root that is neither an element nor a tree, as without it", () => {
    expect(() => boxedTreeSnapshot(document as never)).toThrow(
      /expected a DOM Element or an extracted a11y tree/,
    );
    expect(() => boxedTreeSnapshot(null as never)).toThrow(
      /expected a DOM Element or an extracted a11y tree/,
    );
    expect(rawRecords()).toHaveLength(0);
  });

  it("records nothing when it can't tell which test is running", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    bindSnapshotRecorder({ getState: () => ({}) });
    a11ySnapshotSerializer.serialize(
      boxedTreeSnapshot(mount(`<button>Go</button>`)),
    );

    expect(rawRecords()).toHaveLength(0);
    warn.mockRestore();
  });

  it("keeps no panel state in a record", () => {
    a11ySnapshotSerializer.serialize(
      boxedTreeSnapshot(mount(`<button>Go</button>`)),
    );

    const [record] = records();
    expect(record!.tree!.nodes.every(([, node]) => !("ui" in node))).toBe(true);
  });

  it("files two paths that slug alike in two folders", () => {
    expect(recordFolder("src/foo-bar.test.ts")).not.toBe(
      recordFolder("src/foo/bar.test.ts"),
    );
    expect(recordFolder("src\\foo\\bar.test.ts")).toBe(
      recordFolder("src/foo/bar.test.ts"),
    );
  });

  describe("field values", () => {
    it("keeps nothing typed into an editor's lines and runs", () => {
      const root = mount(
        `<div role="textbox" contenteditable="true" aria-label="Note">FIRST-LINE<div>SECOND-LINE</div><b>BOLD-RUN</b></div>`,
      );
      const box = boxedTreeSnapshot(root);
      a11ySnapshotSerializer.serialize(box);

      const [record] = records();
      const raw = JSON.stringify(record);
      expect(box.text).toContain('textbox "Note"');
      for (const typed of ["FIRST-LINE", "SECOND-LINE", "BOLD-RUN"]) {
        expect(raw).not.toContain(typed);
      }
      expect(nodeOf(record!, "textbox").childIds).toEqual([]);
      const ids = new Set(record!.tree!.nodes.map(([id]) => id));
      expect(
        record!.tree!.nodes.every(
          ([, node]) => node.parentId === null || ids.has(node.parentId),
        ),
      ).toBe(true);
    });

    it("keeps no editor's text, nor its ancestors' previews of it", () => {
      const root = mount(
        `<section><div role="textbox" contenteditable="true" aria-label="Note">EDITOR-SENTINEL</div></section>`,
      );
      const box = boxedTreeSnapshot(root);
      a11ySnapshotSerializer.serialize(box);

      const [raw] = rawRecords();
      expect(box.text).not.toContain("EDITOR-SENTINEL");
      expect(raw).not.toContain("EDITOR-SENTINEL");
    });

    it("keeps the own text of a node above a field", () => {
      const root = mount(
        `<p>Before <input aria-label="Email" value="jane@x.com"> after</p>`,
      );
      a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));

      const [record] = records();
      const paragraph = record!.tree!.nodes.find(
        ([, node]) => node.a11y.role === "paragraph",
      )![1];
      expect(paragraph.dom?.textContent).toContain("Before");
      expect(JSON.stringify(record)).not.toContain("jane@x.com");
    });

    const form = `
      <label>Email <input id="email" value="jane@x.com"></label>
      <label>Tip <input id="tip" type="range" min="0" max="20" value="15"></label>
      <div role="slider" aria-label="Volume" aria-valuenow="7" aria-valuetext="seven" tabindex="0"></div>`;

    it("keeps none that the text didn't print", () => {
      const root = mount(form);
      const box = boxedTreeSnapshot(root);
      a11ySnapshotSerializer.serialize(box);

      const [raw] = rawRecords();
      expect(box.text).not.toContain("jane@x.com");
      expect(raw).not.toContain("jane@x.com");
      expect(raw).not.toMatch(/"(value|aria-valuenow|aria-valuetext)":/);
      // What a row shows apart from its value stays.
      expect(raw).toContain('"name":"Email"');
    });

    it("keeps none even where the text printed them", () => {
      const box = boxedTreeSnapshot(mount(form), { values: true });
      a11ySnapshotSerializer.serialize(box);

      // The text holds what it printed; the tree beside it holds none.
      const [record] = records();
      const tree = JSON.stringify(record!.tree);
      expect(record!.text).toContain('"jane@x.com"');
      expect(tree).not.toContain("jane@x.com");
      expect(tree).not.toMatch(/"(value|aria-valuenow|aria-valuetext)":/);
    });

    it("keeps none behind a tab sequence or an outline that printed them", () => {
      const root = mount(
        `<h1>Order</h1>${form}<div role="textbox" contenteditable="true" aria-label="Note">EDITOR-SENTINEL</div>`,
      );
      const tabs = boxedTabSequenceSnapshot(root, { values: true });
      const strict = boxedTabSequenceSnapshot(root, {
        values: true,
        redactInput: true,
      });
      a11ySnapshotSerializer.serialize(tabs);
      a11ySnapshotSerializer.serialize(strict);
      a11ySnapshotSerializer.serialize(boxedOutlineSnapshot(root));

      const [plain, masked, outline] = records();
      // Each text holds what the string would print…
      expect(plain!.text).toBe(tabSequenceSnapshot(root, { values: true }));
      expect(plain!.text).toContain('"jane@x.com"');
      expect(masked!.text).toBe(
        tabSequenceSnapshot(root, { values: true, redactInput: true }),
      );
      expect(masked!.text).not.toContain("jane@x.com");
      // …and no tree beside it holds a value or an editor's text.
      for (const record of [plain, masked, outline]) {
        const tree = JSON.stringify(record!.tree);
        expect(tree).not.toContain("jane@x.com");
        expect(tree).not.toContain("EDITOR-SENTINEL");
        expect(tree).not.toMatch(/"(value|aria-valuenow|aria-valuetext)":/);
      }
      expect(masked!.tree!.source).toMatchObject({ redactInput: true });
    });

    it("keeps none on either side of a diff that didn't print them", () => {
      const root = mount(form);
      const before = capture(root);
      root.querySelector<HTMLInputElement>("#email")!.value = "ada@x.com";
      a11ySnapshotSerializer.serialize(a11yDiff(before, root));

      const [raw] = rawRecords();
      expect(raw).not.toContain("jane@x.com");
      expect(raw).not.toContain("ada@x.com");
    });

    it("masks a sensitive field even when values are printed", () => {
      const box = boxedTreeSnapshot(
        mount(
          `<label>Password <input type="password" value="hunter2"></label>`,
        ),
        { values: true },
      );
      a11ySnapshotSerializer.serialize(box);

      const [raw] = rawRecords();
      expect(raw).not.toContain("hunter2");
    });
  });

  it("numbers a test's snapshots in the order it takes them", () => {
    const root = mount(`<button>Go</button>`);
    expect(
      a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root)),
    ).toBeTruthy();
    expect(
      a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root)),
    ).toBeTruthy();

    expect(records().map((r) => r.index)).toEqual([1, 2]);
  });

  it("records the page as it was when the box was made", () => {
    const root = mount(`<button>Open</button>`);
    const box = boxedTreeSnapshot(root);
    root.insertAdjacentHTML("beforeend", `<div role="dialog">Later</div>`);
    a11ySnapshotSerializer.serialize(box);

    const [record] = records();
    expect(box.text).not.toContain("dialog");
    expect(roles(record!, "tree")).not.toContain("dialog");
  });

  it("records a box once, however often it is printed", () => {
    const box = boxedTreeSnapshot(mount(`<button>Go</button>`));
    a11ySnapshotSerializer.serialize(box);
    a11ySnapshotSerializer.serialize(box);

    expect(records()).toHaveLength(1);
  });

  it("records nothing while the directory isn't set", () => {
    delete process.env[TREES_DIR_ENV];
    a11ySnapshotSerializer.serialize(
      boxedTreeSnapshot(mount(`<button>Go</button>`)),
    );

    expect(records()).toHaveLength(0);
  });
});

describe("a retried test", () => {
  // Hooks run again for each try, and the outer ones make a fresh directory:
  // this one outlives the tries, as a real run's records directory does.
  const shared = mkdtempSync(join(tmpdir(), "a11y-retry-"));
  afterAll(() => rmSync(shared, { recursive: true, force: true }));
  let tries = 0;

  it("keeps only the records of the try that counted", { retry: 1 }, () => {
    process.env[TREES_DIR_ENV] = shared;
    tries++;
    const root = mount(`<button>Try ${tries}</button>`);
    a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));
    if (tries === 1) {
      a11ySnapshotSerializer.serialize(boxedTreeSnapshot(root));
      throw new Error("the first try fails, after two snapshots");
    }

    const kept = records(shared);
    expect(kept.map((r) => r.index)).toEqual([1]);
    expect(kept[0]!.text).toContain("Try 2");
  });
});

describe("two tests that share a name", () => {
  const shared = mkdtempSync(join(tmpdir(), "a11y-same-name-"));
  afterAll(() => rmSync(shared, { recursive: true, force: true }));
  let tries = 0;

  it("renders", () => {
    process.env[TREES_DIR_ENV] = shared;
    a11ySnapshotSerializer.serialize(
      boxedTreeSnapshot(mount(`<button>First</button>`)),
    );
  });

  it("renders", { retry: 1 }, () => {
    process.env[TREES_DIR_ENV] = shared;
    tries++;
    a11ySnapshotSerializer.serialize(
      boxedTreeSnapshot(mount(`<button>Second, try ${tries}</button>`)),
    );
    if (tries === 1) throw new Error("the first try fails");

    // The retry replaced only its own failed try, not the other test's.
    const kept = records(shared);
    expect(kept.map((r) => [r.index, r.text.includes("First")])).toEqual([
      [1, true],
      [2, false],
    ]);
    expect(kept[1]!.text).toContain("Second, try 2");
  });
});

describe.concurrent("concurrent tests", () => {
  it("record nothing: the runner can't place their snapshots", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    a11ySnapshotSerializer.serialize(
      boxedTreeSnapshot(mount(`<button>Go</button>`)),
    );

    expect(rawRecords()).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/concurrent/));
    warn.mockRestore();
  });
});

function names(tree: NonNullable<SnapshotRecord["tree"]>): string[] {
  return tree.nodes.map(([, n]) => n.a11y.name);
}
