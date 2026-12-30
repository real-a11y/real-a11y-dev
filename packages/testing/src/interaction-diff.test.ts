import { extract } from "@real-a11y-dev/serialize";
import { describe, it, expect, afterEach } from "vitest";

import { a11ySnapshotSerializer } from "./snapshot-box.js";

import { a11yDiff, capture, flow } from "./index.js";

function mount(html: string): HTMLElement {
  document.body.innerHTML = "";
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("capture", () => {
  it("captures the tree and the focused node", () => {
    const root = mount(`<main><button id="b">Go</button></main>`);
    root.querySelector<HTMLButtonElement>("#b")!.focus();
    const cap = capture(root);
    expect(cap.tree.nodes.size).toBeGreaterThan(0);
    expect(cap.focus?.a11y.role).toBe("button");
  });

  it("focus is null when nothing inside the root is focused", () => {
    const root = mount(`<main><button>Go</button></main>`);
    expect(capture(root).focus).toBeNull();
  });
});

describe("a11yDiff", () => {
  it("boxes the change list; after may be a live Element (captured now)", () => {
    const root = mount(`<ul role="listbox"></ul>`);
    const before = capture(root);
    root
      .querySelector("ul")!
      .insertAdjacentHTML("beforeend", '<li role="option">Spain</li>');
    const box = a11yDiff(before, root);
    expect(box.text).toContain('+ option "Spain"');
    expect(box.text).toContain("childIds 0 children → 1 child");
  });

  it("leaves out the childIds lines an add explains with childIds: false", () => {
    const root = mount(`
      <main>
        <ul aria-label="Todo"><li>a</li></ul>
        <ul aria-label="Done"><li id="moving">b</li></ul>
      </main>`);
    const before = capture(root);
    const [todo, done] = root.querySelectorAll("ul");
    todo!.insertAdjacentHTML("beforeend", "<li>Ship</li>");
    done!.insertAdjacentHTML("beforeend", "<li>Test</li>");

    // By default, the count lines also say which list each item joined.
    expect(a11yDiff(before, root).text).toBe(
      [
        '+ listitem "Ship"',
        '+ listitem "Test"',
        '~ list "Todo": childIds 1 child → 2 children',
        '~ list "Done": childIds 1 child → 2 children',
      ].join("\n"),
    );
    expect(a11yDiff(before, root, { childIds: false }).text).toBe(
      '+ listitem "Ship"\n+ listitem "Test"',
    );

    // A move has no +/- line, so its count lines stay.
    const moved = capture(root);
    todo!.append(root.querySelector("#moving")!);
    expect(a11yDiff(moved, root, { childIds: false }).text).toBe(
      '~ list "Todo": childIds 2 children → 3 children\n' +
        '~ list "Done": childIds 2 children → 1 child',
    );
  });

  it("prints a text change once when it is also the name change", () => {
    const root = mount(
      `<main><p role="status"></p><p>Pending</p><button aria-label="Save">Old</button></main>`,
    );
    const before = capture(root);
    root.querySelector("[role=status]")!.textContent = "That hour is closed.";
    root.querySelectorAll("p")[1]!.textContent = "Cancelled";
    root.querySelector("button")!.textContent = "New";

    // The button's name stays "Save", so its text change is news of its own.
    expect(a11yDiff(before, root).text).toBe(
      [
        '~ status "That hour is closed.": a11y.name "" → "That hour is closed."',
        '~ paragraph "Cancelled": a11y.name "Pending" → "Cancelled"',
        '~ button "Save": dom.textContent "Old" → "New"',
      ].join("\n"),
    );
  });

  it("(no changes) when the tree is untouched", () => {
    const root = mount(`<main><button>Go</button></main>`);
    const before = capture(root);
    expect(a11yDiff(before, root).text).toBe("(no changes)");
  });

  it("shows a field becoming invalid, and valid again", () => {
    const root = mount(`
      <main>
        <label for="zip">Postal code</label>
        <input id="zip">
      </main>`);
    const main = root.querySelector("main")!;
    const zip = root.querySelector("#zip")!;
    const before = capture(main);

    zip.setAttribute("aria-invalid", "true");
    const invalid = capture(main);
    expect(a11yDiff(before, invalid).text).toBe(
      '~ textbox "Postal code": a11y.states.invalid (unset) → true',
    );

    zip.setAttribute("aria-invalid", "false");
    expect(a11yDiff(invalid, main).text).toBe(
      '~ textbox "Postal code": a11y.states.invalid true → false',
    );
  });

  it("shows a field failing its own validation", () => {
    const root = mount(`
      <main>
        <label for="zip">Postal code</label>
        <input id="zip" pattern="[0-9]+">
      </main>`);
    const main = root.querySelector("main")!;
    const before = capture(main);

    root.querySelector<HTMLInputElement>("#zip")!.value = "abc";
    expect(a11yDiff(before, main).text).toContain(
      '~ textbox "Postal code": a11y.states.invalid (unset) → true',
    );
  });

  it("renders a focus transition when BOTH sides are captures", () => {
    const root = mount(
      `<main><button id="a">A</button><button id="b">B</button></main>`,
    );
    root.querySelector<HTMLButtonElement>("#a")!.focus();
    const before = capture(root);
    root.querySelector<HTMLButtonElement>("#b")!.focus();
    const after = capture(root);
    expect(a11yDiff(before, after).text).toContain(
      'focus: button "A" → button "B"',
    );
  });

  it("omits the focus line when a side is a plain ExtractionResult", () => {
    const root = mount(`<main><button id="a">A</button></main>`);
    // `before` is a bare tree — no focus context — so even though `after`
    // captures focus on the button, no focus line is rendered.
    const beforeTree = extract(root, "a11y");
    root.querySelector<HTMLButtonElement>("#a")!.focus();
    const after = capture(root);
    expect(a11yDiff(beforeTree, after).text).not.toContain("focus:");
  });

  it("produces a box the a11y snapshot serializer renders", () => {
    const root = mount(`<ul role="listbox"></ul>`);
    const before = capture(root);
    root
      .querySelector("ul")!
      .insertAdjacentHTML("beforeend", '<li role="option">X</li>');
    const box = a11yDiff(before, root);
    expect(a11ySnapshotSerializer.test(box)).toBe(true);
    expect(a11ySnapshotSerializer.serialize(box)).toBe(box.text);
  });

  it("honors redact", () => {
    const root = mount(`<ul role="listbox"></ul>`);
    const before = capture(root);
    root
      .querySelector("ul")!
      .insertAdjacentHTML(
        "beforeend",
        '<li role="option">john@example.com</li>',
      );
    const box = a11yDiff(before, root, { redact: [/\S+@\S+/] });
    expect(box.text).toContain("[REDACTED]");
    expect(box.text).not.toContain("@example.com");
  });
});

describe("flow().expectChanges", () => {
  /** A button whose click mutates the DOM via `handler`. */
  function withClick(html: string, handler: (root: HTMLElement) => void) {
    const root = mount(html);
    root.querySelector("#act")!.addEventListener("click", () => handler(root));
    return root;
  }

  it("ChangeSpec: subset-matches what the interaction added and changed", async () => {
    const root = withClick(
      `<main><button id="act">Open</button><ul role="listbox" id="lb"></ul></main>`,
      (r) =>
        r
          .querySelector("#lb")!
          .insertAdjacentHTML(
            "beforeend",
            '<li role="option">Spain</li><li role="option">France</li>',
          ),
    );
    await flow(root)
      .findByRole("button", { name: "Open" })
      .click()
      .expectChanges({
        added: [
          { role: "option", name: "Spain" },
          { role: "option", name: "France" },
        ],
      });
  });

  it("ChangeSpec name matches across smart-quote typography (string and RegExp)", async () => {
    // The rendered option uses a curly apostrophe + ellipsis; the spec is typed
    // with plain ASCII. Both the string and the RegExp form should still match.
    const root = withClick(
      `<main><button id="act">Open</button><ul role="listbox" id="lb"></ul></main>`,
      (r) =>
        r
          .querySelector("#lb")!
          .insertAdjacentHTML(
            "beforeend",
            '<li role="option">Spain — don’t wait…</li>',
          ),
    );
    await flow(root)
      .findByRole("button", { name: "Open" })
      .click()
      .expectChanges({
        added: [{ role: "option", name: "Spain - don't wait..." }],
      });

    const root2 = withClick(
      `<main><button id="act">Open</button><ul role="listbox" id="lb2"></ul></main>`,
      (r) =>
        r
          .querySelector("#lb2")!
          .insertAdjacentHTML("beforeend", '<li role="option">Don’t save</li>'),
    );
    await flow(root2)
      .findByRole("button", { name: "Open" })
      .click()
      .expectChanges({ added: [{ role: "option", name: /don't save/i }] });
  });

  it("string form is the trim-compared serializeTreeDiff output", async () => {
    const root = withClick(
      `<main><button id="act">Add</button><ul role="listbox" id="lb"></ul></main>`,
      (r) =>
        r
          .querySelector("#lb")!
          .insertAdjacentHTML("beforeend", '<li role="option">Spain</li>'),
    );
    await flow(root)
      .findByRole("button", { name: "Add" })
      .click()
      .expectChanges(
        // The click focuses the button first, as a real click does.
        [
          '+ option "Spain"',
          "~ listbox: childIds 0 children → 1 child",
          'focus: (none) → button "Add"',
        ].join("\n"),
      );
  });

  it("predicate form receives the TreeDiff", async () => {
    const root = withClick(
      `<main><button id="act">Add</button><ul role="listbox" id="lb"></ul></main>`,
      (r) =>
        r
          .querySelector("#lb")!
          .insertAdjacentHTML("beforeend", '<li role="option">Spain</li>'),
    );
    let seen = -1;
    await flow(root)
      .findByRole("button", { name: "Add" })
      .click()
      .expectChanges((diff) => {
        seen = diff.added.length;
      });
    expect(seen).toBe(1);
  });

  it("exact:true fails on an unexpected extra, with the diff in the message", async () => {
    const root = withClick(
      `<main><button id="act">Open</button><ul role="listbox" id="lb"></ul></main>`,
      (r) =>
        r
          .querySelector("#lb")!
          .insertAdjacentHTML(
            "beforeend",
            '<li role="option">Spain</li><li role="option">France</li>',
          ),
    );
    await expect(
      flow(root)
        .findByRole("button", { name: "Open" })
        .click()
        .expectChanges({
          added: [{ role: "option", name: "Spain" }],
          exact: true,
        }),
    ).rejects.toThrow(/unexpected ADDED option "France"/);
  });

  it("throws when no action has run yet", async () => {
    const root = mount(`<main><button>Go</button></main>`);
    await expect(
      flow(root).findByRole("button", { name: "Go" }).expectChanges({}),
    ).rejects.toThrow(/no action has run/);
  });

  it("resets the window — a second expectChanges covers only the next action", async () => {
    const root = mount(
      `<main><button id="one">One</button><button id="two">Two</button><ul role="listbox" id="lb"></ul></main>`,
    );
    root
      .querySelector("#one")!
      .addEventListener("click", () =>
        root
          .querySelector("#lb")!
          .insertAdjacentHTML("beforeend", '<li role="option">A</li>'),
      );
    root
      .querySelector("#two")!
      .addEventListener("click", () =>
        root
          .querySelector("#lb")!
          .insertAdjacentHTML("beforeend", '<li role="option">B</li>'),
      );
    await flow(root)
      .findByRole("button", { name: "One" })
      .click()
      .expectChanges({ added: [{ role: "option", name: "A" }], exact: true })
      // The second window sees ONLY B — if the baseline hadn't reset, A would
      // still be here and exact:true would fail.
      .findByRole("button", { name: "Two" })
      .click()
      .expectChanges({ added: [{ role: "option", name: "B" }], exact: true });
  });
});
