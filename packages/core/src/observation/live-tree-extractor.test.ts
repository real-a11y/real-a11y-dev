import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type MockInstance,
} from "vitest";

import {
  LiveTreeExtractor,
  DomObserver,
  extractA11yTree,
  extractDomTree,
  resetIdCounter,
} from "../index.js";
import { clobber, shadow } from "../test-support/clobber.js";
import type { ExtractionResult, SemanticNode, TreeChange } from "../types.js";

describe("LiveTreeExtractor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    resetIdCounter();
  });

  it("produces the same initial tree as extractA11yTree", () => {
    document.body.innerHTML = `
      <main>
        <button>Click me</button>
        <ul>
          <li>One</li>
          <li>Two</li>
        </ul>
      </main>
    `;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    const expected = extractA11yTree(document.body);
    expect(live.extract()).toEqual(expected);
  });

  it("publishes a range input's new bound after its max changes", async () => {
    document.body.innerHTML = `<main><input type="range" max="10" aria-label="r"></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.querySelector("input")!.setAttribute("max", "20");
    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const input = [...result.nodes.values()].find(
      (n) => n.a11y.role === "slider",
    )!;
    expect(input.a11y.properties["valuemax"]).toBe("20");
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);

    observer.stop();
  });

  it("updates a button name when its text node changes", async () => {
    document.body.innerHTML = `<main><button>Old</button></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    const button = document.querySelector("button")!;
    button.textContent = "New";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);
    expect(result.nodes.get(result.rootId!)?.childIds).toHaveLength(1);
    const buttonId = result.nodes.get(result.rootId!)?.childIds[0];
    expect(result.nodes.get(buttonId!)?.a11y.name).toBe("New");

    observer.stop();
  });

  it("updates the tree when a list item is added", async () => {
    document.body.innerHTML = `<main><ul><li>One</li></ul></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    const ul = document.querySelector("ul")!;
    const li = document.createElement("li");
    li.textContent = "Two";
    ul.appendChild(li);

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    const ulId = result.nodes.get(result.rootId!)?.childIds[0];
    expect(result.nodes.get(ulId!)?.childIds).toHaveLength(2);

    observer.stop();
  });

  it("updates an aria-labelledby referrer when the target text changes", async () => {
    document.body.innerHTML = `
      <main>
        <span id="target">Old</span>
        <button aria-labelledby="target"></button>
      </main>
    `;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.getElementById("target")!.textContent = "New";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    const buttonId = result.nodes.get(result.rootId!)?.childIds[1];
    expect(result.nodes.get(buttonId!)?.a11y.name).toBe("New");

    observer.stop();
  });

  it("updates a wrapping label's input name when the label text changes", async () => {
    document.body.innerHTML = `
      <main>
        <label>Old <input type="text" /></label>
      </main>
    `;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    const label = document.querySelector("label")!;
    label.childNodes[0]!.textContent = "New ";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    // The label is suppressed; the input is promoted under the main region.
    const inputId = result.nodes.get(result.rootId!)?.childIds[0];
    expect(result.nodes.get(inputId!)?.a11y.name).toBe("New");

    observer.stop();
  });

  it("renames the heading around a file input when its external label changes", async () => {
    document.body.innerHTML = `
      <main>
        <label for="f">Resume</label>
        <h2>Upload <input id="f" type="file" /></h2>
      </main>
    `;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.querySelector("label")!.textContent = "Cover letter";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);
    const names = [...result.nodes.values()].map((n) => n.a11y.name);
    expect(names).toContain("Upload Cover letter");

    observer.stop();
  });

  it("renames the heading around a button when its external label changes", async () => {
    document.body.innerHTML = `
      <main>
        <label for="b">Resume</label>
        <h2>Upload <button id="b">Warm</button></h2>
      </main>
    `;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.querySelector("label")!.textContent = "Cover letter";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);
    const names = [...result.nodes.values()].map((n) => n.a11y.name);
    expect(names).toContain("Upload Cover letter");

    observer.stop();
  });

  describe.each([
    ["a button", `<button id="c">File</button>`],
    ["a file input", `<input id="c" type="file" />`],
  ])(
    "renames the heading around %s when its separate label",
    (_kind, control) => {
      const headingNames = (result: ExtractionResult): string[] =>
        [...result.nodes.values()]
          .filter((n) => n.a11y.role === "heading")
          .map((n) => n.a11y.name);

      async function refreshAfter(
        html: string,
        mutate: () => void,
      ): Promise<{ live: string[]; fresh: string[] }> {
        document.body.innerHTML = html;
        const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
        let lastChange: TreeChange | undefined;
        const observer = new DomObserver(
          document.body,
          (change) => {
            lastChange = change;
          },
          50,
        );
        observer.start();
        mutate();
        await vi.advanceTimersByTimeAsync(100);
        const result = live.refresh(lastChange);
        observer.stop();
        return {
          live: headingNames(result),
          fresh: headingNames(extractA11yTree(document.body)),
        };
      }

      it("is removed", async () => {
        const { live, fresh } = await refreshAfter(
          `<main><div id="box"><label for="c">Resume</label></div><h2>Upload ${control}</h2></main>`,
          () => document.querySelector("label")!.remove(),
        );
        expect(live).toEqual(fresh);
        expect(live[0]).not.toContain("Resume");
      });

      it("is inserted", async () => {
        const { live, fresh } = await refreshAfter(
          `<main><div id="box"></div><h2>Upload ${control}</h2></main>`,
          () => {
            const label = document.createElement("label");
            label.htmlFor = "c";
            label.textContent = "Resume";
            document.getElementById("box")!.append(label);
          },
        );
        expect(live).toEqual(fresh);
        expect(live[0]).toContain("Resume");
      });

      it("is inserted inside a wrapper", async () => {
        const { live, fresh } = await refreshAfter(
          `<main><div id="box"></div><h2>Upload ${control}</h2></main>`,
          () => {
            document.getElementById("box")!.innerHTML =
              `<p><label for="c">Resume</label></p>`;
          },
        );
        expect(live).toEqual(fresh);
        expect(live[0]).toContain("Resume");
      });
    },
  );

  it("updates an input's value attribute after an input event", async () => {
    document.body.innerHTML = `<main><input type="text" /></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    const input = document.querySelector("input") as HTMLInputElement;
    input.value = "hello";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    const inputId = result.nodes.get(result.rootId!)?.childIds[0];
    expect(result.nodes.get(inputId!)?.dom?.attributes.value).toBe("hello");
    // The announced value follows the typing too (ADR-0001).
    expect(result.nodes.get(inputId!)?.a11y.value).toBe("hello");

    observer.stop();
  });

  describe("a field's value, when what changed is beneath or beside it (ADR-0001)", () => {
    /** Refresh after `mutate` (no input event) and return the live and a
     *  freshly extracted tree, which must agree. */
    async function refreshAfter(html: string, mutate: () => void) {
      document.body.innerHTML = html;
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      const result = live.refresh(lastChange);
      observer.stop();
      return { result, expected: extractA11yTree(document.body), lastChange };
    }
    const valueOf = (tree: ExtractionResult, role: string) =>
      [...tree.nodes.values()].find((n) => n.a11y.role === role)?.a11y.value;

    it("re-reads an editor's value when text inside it changes with no input event", async () => {
      // A remote collaborator's edit: the paragraph's text node changes, and
      // nothing fires on the editor itself.
      const { result, expected } = await refreshAfter(
        `<main><div contenteditable="true" role="textbox" aria-label="Doc"><p>Old</p></div></main>`,
        () => {
          document.querySelector("p")!.firstChild!.textContent = "New";
        },
      );
      expect(valueOf(result, "textbox")).toBe("New");
      expect(result.nodes).toEqual(expected.nodes);
    });

    it("re-reads a <select>'s value when its selected option is relabelled", async () => {
      const { result, expected } = await refreshAfter(
        `<main><select aria-label="Country"><option selected>Spain</option></select></main>`,
        () => {
          document.querySelector("option")!.textContent = "España";
        },
      );
      expect(valueOf(result, "combobox")).toBe("España");
      expect(result.nodes).toEqual(expected.nodes);
    });

    it("re-reads a slider when only its aria-valuetext changes", async () => {
      const { result, expected, lastChange } = await refreshAfter(
        `<main><div role="slider" aria-label="Rating" tabindex="0" aria-valuenow="4" aria-valuetext="four stars"></div></main>`,
        () => {
          document
            .querySelector("[role=slider]")!
            .setAttribute("aria-valuetext", "five stars");
        },
      );
      expect(lastChange).toBeDefined(); // the observer saw it at all
      expect(valueOf(result, "slider")).toBe("five stars");
      expect(result.nodes).toEqual(expected.nodes);
    });
  });

  it("falls back to a full extract when a reference attribute changes", async () => {
    document.body.innerHTML = `
      <main>
        <span id="target">Old</span>
        <button aria-labelledby="target"></button>
      </main>
    `;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    const button = document.querySelector("button")!;
    button.setAttribute("aria-labelledby", "other");

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    observer.stop();
  });

  it("stays correct through multiple incremental updates", async () => {
    document.body.innerHTML = `<main><button>One</button></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    // `DomObserver`'s callback is `(change?: TreeChange)`, and `refresh` accepts
    // the same optional — a debounced batch can coalesce to "something moved,
    // no usable delta". Recording that faithfully is the point: typing this
    // `TreeChange[]` would have the test assert a guarantee the observer never
    // made.
    const changes: (TreeChange | undefined)[] = [];
    const observer = new DomObserver(
      document.body,
      (change) => {
        changes.push(change);
      },
      50,
    );
    observer.start();

    const button = document.querySelector("button")!;

    button.textContent = "Two";
    await vi.advanceTimersByTimeAsync(100);
    let result = live.refresh(changes[0]);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);

    button.setAttribute("aria-expanded", "true");
    await vi.advanceTimersByTimeAsync(100);
    result = live.refresh(changes[1]);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);

    observer.stop();
  });

  // An editor toggled read-only (ProseMirror's `editable: false` flips the
  // host to contenteditable="false") gives every link inside it back its
  // focusability, and turns the host itself back into a plain container.
  it("refreshes an editor's links when its contenteditable toggles", async () => {
    document.body.innerHTML = `<main><div id="ed" contenteditable="true" role="textbox" aria-label="Message"><p>See <a href="/x">docs</a></p></div></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    // Optional, as the observer's callback is — see the test above.
    const changes: (TreeChange | undefined)[] = [];
    const observer = new DomObserver(
      document.body,
      (change) => {
        changes.push(change);
      },
      50,
    );
    observer.start();

    const focusable = (result: ExtractionResult) =>
      [...result.nodes.values()]
        .filter((n) => n.interaction?.isFocusable)
        .map((n) => n.a11y.role);
    expect(focusable(live.extract())).toEqual(["textbox"]);

    document.getElementById("ed")!.setAttribute("contenteditable", "false");
    await vi.advanceTimersByTimeAsync(100);
    let result = live.refresh(changes[0]);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    expect(focusable(result)).toEqual(["link"]);

    document.getElementById("ed")!.setAttribute("contenteditable", "true");
    await vi.advanceTimersByTimeAsync(100);
    result = live.refresh(changes[1]);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    expect(focusable(result)).toEqual(["textbox"]);

    observer.stop();
  });

  // An editable button has no name of its own, but its text still names the
  // heading around it. Named widgets aren't name barriers, so the refresh
  // climbs past the button to the heading.
  it("refreshes a heading's name when an editable button inside it is edited", async () => {
    document.body.innerHTML = `<main><h2>Before <button contenteditable="true">Save</button> after</h2></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.querySelector("button")!.firstChild!.textContent = "Send";
    await vi.advanceTimersByTimeAsync(100);
    const result = live.refresh(lastChange);

    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    const heading = [...result.nodes.values()].find(
      (n) => n.a11y.role === "heading",
    );
    expect(heading?.a11y.name).toBe("Before Send after");

    observer.stop();
  });

  it("supports dom mode", async () => {
    document.body.innerHTML = `<main><div>Old</div></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "dom" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    const div = document.querySelector("div")!;
    div.textContent = "New";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);

    const divId = result.nodes.get(result.rootId!)?.childIds[0];
    expect(result.nodes.get(divId!)?.dom?.textContent).toBe("New");

    observer.stop();
  });

  it("includes a portal overlay mounted outside a scoped root", async () => {
    document.body.innerHTML = `<div id="app"><main><button>Open</button></main></div>`;
    const root = document.getElementById("app")!;

    const live = new LiveTreeExtractor(root, { mode: "dom" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      root,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    // A dropdown menu portals into <body>, outside the observed root. The
    // primary observer never sees it — only the top-level portal observer does.
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.innerHTML = `<div role="menuitem">Copy</div>`;
    document.body.appendChild(menu);

    await vi.advanceTimersByTimeAsync(100);

    // The portal observer can't map an out-of-root mount to a MutationRecord,
    // so it must flag a full re-extraction rather than a silent no-op.
    expect(lastChange?.full).toBe(true);

    const result = live.refresh(lastChange);
    const expected = extractDomTree(root);

    expect(result.nodes).toEqual(expected.nodes);
    // The extractor pivots to <body> and the portal content joins the tree.
    const roles = [...result.nodes.values()].map((n) => n.a11y.role);
    expect(roles).toContain("menu");
    expect(roles).toContain("menuitem");

    observer.stop();
  });

  it("drops a dangling child reference when an element is hidden (dom mode)", async () => {
    document.body.innerHTML = `<main><button>Btn</button><div id="panel"><p>Content</p></div></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "dom" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    const panel = document.getElementById("panel")!;
    panel.style.display = "none";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractDomTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    // Every child id must resolve to a node — no dangling references.
    for (const node of result.nodes.values()) {
      for (const childId of node.childIds) {
        expect(result.nodes.has(childId)).toBe(true);
      }
    }

    observer.stop();
  });

  it("leaves the nodes of a result it handed out before as they were (dom mode)", async () => {
    // The panel's change marks compare a refresh with the one before it, so a
    // splice replaces a node it changes rather than writing to it.
    document.body.innerHTML = `<main><button>Btn</button><div id="panel"><p><span>Old</span></p></div></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "dom" });
    const before = live.extract();
    const main = [...before.nodes.values()].find(
      (n) => n.dom?.tagName === "main",
    )!;
    const children = [...main.childIds];
    const text = main.dom!.descendantText;
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.querySelector("span")!.textContent = "New";
    await vi.advanceTimersByTimeAsync(100);
    live.refresh(lastChange);
    document.getElementById("panel")!.style.display = "none";
    await vi.advanceTimersByTimeAsync(100);
    const after = live.refresh(lastChange);

    // The new result has both changes; the old one has neither.
    expect(after.nodes.get(main.id)!.childIds).toHaveLength(
      children.length - 1,
    );
    expect(after.nodes.get(main.id)!.dom!.descendantText).toBe("BtnNew");
    expect(main.childIds).toEqual(children);
    expect(main.dom!.descendantText).toBe(text);
    expect(text).toBe("BtnOld");

    observer.stop();
  });

  it("updates a name-host's name when nested text changes via childList", async () => {
    document.body.innerHTML = `<main><button><span class="label"><em>Old</em></span></button></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    // Replacing the span's content swaps its <em> child for a text node,
    // producing a childList mutation on the span (not characterData).
    const span = document.querySelector("span.label")!;
    span.textContent = "New";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    const buttonId = result.nodes.get(result.rootId!)?.childIds[0];
    expect(result.nodes.get(buttonId!)?.a11y.name).toBe("New");

    observer.stop();
  });

  it("updates an enclosing name-host when a descendant widget's attribute changes", async () => {
    // A named widget contributes its COMPUTED name to a name-from-content
    // host, so the heading is named "API docs" (the link's aria-label).
    document.body.innerHTML = `<main><h3><a href="#" aria-label="API docs">config.ts</a></h3></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    // Only the inner link's aria-label changes; the enclosing heading's name
    // is derived from that link, so the heading must be re-extracted too.
    const link = document.querySelector("a")!;
    link.setAttribute("aria-label", "README");

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    const heading = [...result.nodes.values()].find(
      (n) => n.a11y.role === "heading",
    );
    expect(heading?.a11y.name).toBe("README");

    observer.stop();
  });

  it("updates a table name when its caption text changes", async () => {
    document.body.innerHTML = `<main><table><caption>Q3 results</caption><tbody><tr><td>x</td></tr></tbody></table></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.querySelector("caption")!.textContent = "Q4 results";
    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);
    expect(result.nodes).toEqual(expected.nodes);
    const table = [...result.nodes.values()].find(
      (n) => n.a11y.role === "table",
    );
    expect(table?.a11y.name).toBe("Q4 results");

    observer.stop();
  });

  it("updates a fieldset name when its legend text changes", async () => {
    document.body.innerHTML = `<main><fieldset><legend>Old</legend><input aria-label="x" /></fieldset></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.querySelector("legend")!.textContent = "New";
    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    const group = [...result.nodes.values()].find(
      (n) => n.a11y.role === "group",
    );
    expect(group?.a11y.name).toBe("New");

    observer.stop();
  });

  it("refreshes an aria-labelledby referrer when text changes inside a name host", async () => {
    document.body.innerHTML = `<main><h3><span id="lbl">Old</span></h3><button aria-labelledby="lbl">x</button></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    // Edit the text node directly so this arrives as a characterData mutation.
    // The label text lives in a <span id="lbl"> nested inside a name-host <h3>,
    // and a <button aria-labelledby="lbl"> outside the host borrows its name.
    const span = document.getElementById("lbl")!;
    span.firstChild!.nodeValue = "New";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    const button = [...result.nodes.values()].find(
      (n) => n.a11y.role === "button",
    );
    expect(button?.a11y.name).toBe("New");

    observer.stop();
  });

  // Strict mode holds for the partial re-extractions a refresh splices in, not
  // only for the first full one: a refresh must equal a clean strict read.
  it("keeps strict mode across a refresh, typing included", async () => {
    document.body.innerHTML = `<main><h2>Draft: <span contenteditable>hi</span></h2><input aria-label="City"></main>`;
    const live = new LiveTreeExtractor(document.body, {
      mode: "a11y",
      redactInput: true,
    });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.querySelector("span")!.firstChild!.nodeValue = "secret plan";
    const input = document.querySelector("input") as HTMLInputElement;
    input.value = "Quito";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    expect(result.nodes).toEqual(
      extractA11yTree(document.body, { redactInput: true }).nodes,
    );
    expect(result.source).toEqual({ producer: "dom", redactInput: true });
    const nodes = [...result.nodes.values()];
    expect(nodes.find((n) => n.a11y.role === "heading")?.a11y.name).toBe(
      "[redacted]",
    );
    const city = nodes.find((n) => n.a11y.name === "City");
    expect(city?.a11y.value).toBeUndefined();
    expect(city?.dom?.attributes.value).toBeUndefined();
    // No node carries either, the `dom` text previews included.
    expect(JSON.stringify(nodes)).not.toMatch(/secret plan|Quito/);

    // The DOM view is strict too, its ancestors' previews after the splice
    // included.
    const dom = live.setMode("dom");
    expect(dom.source).toEqual({ producer: "dom", redactInput: true });
    expect(JSON.stringify([...dom.nodes.values()])).not.toMatch(
      /secret plan|Quito/,
    );

    observer.stop();
  });

  // A region that becomes an editor withholds its text from every name that
  // reads it, a referrer to an id inside it included, which no splice of the
  // region reaches. A refresh must still equal a clean strict read.
  it("refreshes a referrer's name when a region becomes an editor in strict mode", async () => {
    document.body.innerHTML = `<main><div id="box"><h2 id="t">Quarterly plan</h2></div><button aria-labelledby="t">Open</button></main>`;
    const live = new LiveTreeExtractor(document.body, {
      mode: "a11y",
      redactInput: true,
    });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document.getElementById("box")!.setAttribute("contenteditable", "true");
    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    expect(result.nodes).toEqual(
      extractA11yTree(document.body, { redactInput: true }).nodes,
    );
    const button = [...result.nodes.values()].find(
      (n) => n.a11y.role === "button",
    );
    expect(button?.a11y.name).toBe("[redacted]");

    observer.stop();
  });

  it("re-reads a name when tabindex makes a combobox focusable", async () => {
    document.body.innerHTML = `<main><h2 id="h">Sort by <div id="c" role="combobox">Date</div></h2></main>`;
    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    const changes: (TreeChange | undefined)[] = [];
    const observer = new DomObserver(
      document.body,
      (change) => {
        changes.push(change);
      },
      50,
    );
    observer.start();
    const heading = (result: ExtractionResult) =>
      [...result.nodes.values()].find((n) => n.a11y.role === "heading")?.a11y
        .name;
    expect(heading(live.extract())).toBe("Sort by");

    document.getElementById("c")!.setAttribute("tabindex", "0");
    await vi.advanceTimersByTimeAsync(100);
    let result = live.refresh(changes[0]);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    expect(heading(result)).toBe("Sort by Date");

    document.getElementById("c")!.removeAttribute("tabindex");
    await vi.advanceTimersByTimeAsync(100);
    result = live.refresh(changes[1]);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    expect(heading(result)).toBe("Sort by");

    observer.stop();
  });

  it("reads any truthy redactInput as strict mode", () => {
    document.body.innerHTML = `<main><h2>Draft: <span contenteditable>secret plan</span></h2></main>`;
    const live = new LiveTreeExtractor(document.body, {
      mode: "a11y",
      // A plain-JS caller passing an environment variable through.
      redactInput: "1" as unknown as boolean,
    });
    const result = live.refresh();
    expect(result.source).toEqual({ producer: "dom", redactInput: true });
    expect(JSON.stringify([...result.nodes.values()])).not.toMatch(
      /secret plan/,
    );
  });

  // Strict mode keeps a chosen option's `selected` off its node, so the check
  // for native states that moved must not read that gap as a change.
  it("leaves a selected option alone in strict mode when something else changes", async () => {
    document.body.innerHTML = `<main><select aria-label="Size"><option>S</option><option selected>L</option></select><p id="p">Before</p></main>`;
    const live = new LiveTreeExtractor(document.body, {
      mode: "dom",
      redactInput: true,
    });
    const optionL = () =>
      [...live.extract().nodes.values()].find((n) => n.a11y.name === "L")!;
    const before = optionL();
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();
    document.getElementById("p")!.textContent = "After";
    await vi.advanceTimersByTimeAsync(100);
    observer.stop();

    const result = live.refresh(lastChange);
    const after = [...result.nodes.values()].find((n) => n.a11y.name === "L");
    // Not re-extracted: the very node the full extraction built.
    expect(after).toBe(before);
    expect(after?.a11y.states.selected).toBeUndefined();
    expect(result.nodes).toEqual(
      extractDomTree(document.body, { redactInput: true }).nodes,
    );
  });

  // A sensitive combobox's popup listbox is not its descendant, but the option
  // it marks selected is the field's value. An aria-selected flip there is a
  // mutation the refresh re-extracts, and the rule holds there too.
  it("keeps a sensitive combobox's popup choice off its options after a change", async () => {
    document.body.innerHTML =
      `<main><input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="lb" aria-expanded="true">` +
      `<ul role="listbox" id="lb" aria-label="Months"><li role="option" id="a" aria-selected="true">01</li>` +
      `<li role="option" id="b" aria-selected="false">03</li></ul></main>`;
    const live = new LiveTreeExtractor(document.body, { mode: "dom" });
    live.extract();
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();
    document.getElementById("a")!.setAttribute("aria-selected", "false");
    document.getElementById("b")!.setAttribute("aria-selected", "true");
    await vi.advanceTimersByTimeAsync(100);
    observer.stop();

    const result = live.refresh(lastChange);
    const options = [...result.nodes.values()].filter(
      (n) => n.a11y.role === "option",
    );
    expect(options.map((n) => n.a11y.states.selected)).toEqual([
      undefined,
      undefined,
    ]);
    expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
  });

  // Many comboboxes set aria-controls only while their popup is open. The
  // options there were read before the relation existed, and the change is on
  // the field, so re-extracting it alone would leave their choice showing.
  it("withholds a popup's choice once a sensitive field starts controlling it", async () => {
    document.body.innerHTML =
      `<main><input id="m" role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-expanded="false">` +
      `<ul role="listbox" id="lb" aria-label="Months"><li role="option" aria-selected="true">03</li></ul></main>`;
    const live = new LiveTreeExtractor(document.body, { mode: "dom" });
    const before = [...live.extract().nodes.values()].find(
      (n) => n.a11y.role === "option",
    );
    expect(before?.a11y.states.selected).toBe(true);
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();
    const field = document.getElementById("m")!;
    field.setAttribute("aria-controls", "lb");
    field.setAttribute("aria-expanded", "true");
    await vi.advanceTimersByTimeAsync(100);
    observer.stop();

    const result = live.refresh(lastChange);
    const after = [...result.nodes.values()].find(
      (n) => n.a11y.role === "option",
    );
    expect(after?.a11y.states.selected).toBeUndefined();
    expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
  });

  describe("a sensitive field inserted after the popup was read", () => {
    const listbox =
      `<ul role="listbox" id="lb" aria-label="Months">` +
      `<li role="option" aria-selected="true">03</li></ul>`;

    /** The option's `selected` after `insert` runs on a page read as `html`. */
    const refreshAfter = async (html: string, insert: () => void) => {
      document.body.innerHTML = `<main>${html}${listbox}</main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      const before = [...live.extract().nodes.values()].find(
        (n) => n.a11y.role === "option",
      );
      expect(before?.a11y.states.selected).toBe(true);
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      insert();
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      const result = live.refresh(lastChange);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
      return [...result.nodes.values()].find((n) => n.a11y.role === "option")
        ?.a11y.states.selected;
    };
    // Into a slot beside the popup, so the subtree a refresh re-reads never
    // holds the listbox: only the trigger under test can reach it.
    const slot = `<div id="slot"></div>`;
    const prepend = (html: string) => () =>
      document.getElementById("slot")!.insertAdjacentHTML("afterbegin", html);

    it("withholds the choice once a sensitive combobox controlling it arrives", async () => {
      expect(
        await refreshAfter(
          slot,
          prepend(
            `<div><input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="lb"></div>`,
          ),
        ),
      ).toBeUndefined();
    });

    it("withholds the choice once an ARIA 1.1 wrapper around one arrives", async () => {
      expect(
        await refreshAfter(
          slot,
          prepend(
            `<div role="combobox" aria-owns="lb"><input aria-label="Month" autocomplete="cc-exp-month"></div>`,
          ),
        ),
      ).toBeUndefined();
    });

    it("withholds the choice once a sensitive field enters a wrapper that owns it", async () => {
      expect(
        await refreshAfter(
          `<div role="combobox" aria-owns="lb" id="w"><span></span></div>`,
          () =>
            document
              .getElementById("w")!
              .firstElementChild!.insertAdjacentHTML(
                "afterbegin",
                `<input aria-label="Month" autocomplete="cc-exp-month">`,
              ),
        ),
      ).toBeUndefined();
    });

    it("withholds the choice once a field in a wrapper holding the listbox turns sensitive", async () => {
      // No relation: the wrapper holds its listbox as a child, beside the
      // field. The wrapper is re-read with the field, as its value owner, but
      // the button outside it, named after the listbox's choice, is not.
      document.body.innerHTML =
        `<main><div role="combobox" aria-expanded="true">` +
        `<input id="m" aria-label="Month" autocomplete="off">${listbox}</div>` +
        `<section><button aria-labelledby="lb"></button></section></main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      live.extract();
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      document
        .getElementById("m")!
        .setAttribute("autocomplete", "cc-exp-month");
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      const result = live.refresh(lastChange);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
      const option = [...result.nodes.values()].find(
        (n) => n.a11y.role === "option",
      );
      expect(option?.a11y.states.selected).toBeUndefined();
      expect(
        [...result.nodes.values()].find((n) => n.a11y.role === "button")?.a11y
          .name,
      ).toBe("[redacted]");
    });

    it("withholds the choice once an element around a sensitive field becomes a combobox", async () => {
      document.body.innerHTML =
        // A level down, so the parent re-read for a role change (its name
        // host) holds the wrapper but not the listbox.
        `<main><div><div id="w" aria-controls="lb">` +
        `<input aria-label="Month" autocomplete="cc-exp-month"></div></div>${listbox}</main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      expect(
        [...live.extract().nodes.values()].find((n) => n.a11y.role === "option")
          ?.a11y.states.selected,
      ).toBe(true);
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      document.getElementById("w")!.setAttribute("role", "combobox");
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      const result = live.refresh(lastChange);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
      const option = [...result.nodes.values()].find(
        (n) => n.a11y.role === "option",
      );
      expect(option?.a11y.states.selected).toBeUndefined();
    });

    it("keeps the choice when an ordinary combobox arrives", async () => {
      expect(
        await refreshAfter(
          slot,
          prepend(
            `<input role="combobox" aria-label="Color" aria-controls="lb">`,
          ),
        ),
      ).toBe(true);
    });
  });

  describe("a sensitive popup's choice after a live change", () => {
    /**
     * The live tree after `change` runs on a page read as `html`, which must
     * be the tree a full read gives.
     */
    const refreshed = async (html: string, change: () => void) => {
      document.body.innerHTML = html;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      live.extract();
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (c) => {
          lastChange = c;
        },
        50,
      );
      observer.start();
      change();
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      // Observed, so the refresh below is the live path, not a full read.
      expect(lastChange).toBeDefined();
      const result = live.refresh(lastChange);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
      return [...result.nodes.values()];
    };
    const byId = (id: string) => document.getElementById(id)!;
    const read = (nodes: SemanticNode[], role: string) =>
      nodes
        .filter((n) => n.a11y.role === role)
        .map((n) => [n.a11y.name, n.a11y.description || undefined]);
    const field = `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="lb" aria-expanded="true">`;
    /** Three options each described by a span of their own, and a caption. */
    const popup = (chosen: string) =>
      `<ul role="listbox" id="lb" aria-label="Months">` +
      ["1", "2", "3"]
        .map(
          (n) =>
            `<li role="option" id="o${n}" aria-selected="${n === chosen}" aria-describedby="d${n}">0${n}` +
            `<span id="d${n}" hidden>month ${n}</span></li>`,
        )
        .join("") +
      `<li role="option" aria-selected="false"><span id="cap">March</span></li></ul>`;
    const outside = `<section><button aria-labelledby="cap"></button></section>`;

    it("reads the whole popup, and what references it, once a choice is made", async () => {
      const nodes = await refreshed(
        `<main>${field}${popup("")}</main>${outside}`,
        () => byId("o3").setAttribute("aria-selected", "true"),
      );
      expect(read(nodes, "option")).toEqual([
        ["01", undefined],
        ["02", undefined],
        ["03", undefined],
        ["March", undefined],
      ]);
      expect(read(nodes, "button")).toEqual([["[redacted]", undefined]]);
    });

    it("gives every description back once the choice clears", async () => {
      const nodes = await refreshed(
        `<main>${field}${popup("3")}</main>${outside}`,
        () => byId("o3").setAttribute("aria-selected", "false"),
      );
      expect(read(nodes, "option")).toEqual([
        ["01", "month 1"],
        ["02", "month 2"],
        ["03", "month 3"],
        ["March", undefined],
      ]);
      expect(read(nodes, "button")).toEqual([["March", undefined]]);
    });

    it("reads the whole popup, and what references it, once a choice is marked by another state", async () => {
      // A menu's radio item checked, an option pressed or marked current.
      const marked: Array<[string, string, string]> = [
        ["menuitemradio", "aria-checked", "true"],
        ["option", "aria-pressed", "true"],
        ["option", "aria-current", "true"],
      ];
      for (const [role, attr, value] of marked) {
        const container = role === "option" ? "listbox" : "menu";
        const nodes = await refreshed(
          `<main>${field}<div role="${container}" id="lb" aria-label="Months">` +
            `<div role="${role}" id="o3" aria-checked="false">03</div>` +
            `<div role="${role}" aria-checked="false"><span id="cap">March</span></div></div></main>${outside}`,
          () => byId("o3").setAttribute(attr, value),
        );
        expect(read(nodes, "button"), attr).toEqual([
          ["[redacted]", undefined],
        ]);
        expect(
          nodes
            .filter((n) => n.a11y.role === role)
            .map((n) => Object.keys(n.a11y.states)),
          attr,
        ).toEqual([[], []]);
      }
    });

    it("reads the whole popup once a radio in it is checked, which no mutation says", async () => {
      // A click checks a native radio and fires `change`; its `checked`
      // property moves with no attribute. The popup then holds a choice, so
      // no radio keeps its description and the name that reads one is
      // withheld.
      const nodes = await refreshed(
        `<main><input role="combobox" aria-label="Year" autocomplete="cc-exp-year" aria-controls="d" aria-expanded="true">` +
          `<div role="dialog" id="d" aria-label="Pick"><div role="radiogroup" aria-label="Years">` +
          `<label><input type="radio" name="y" id="r1" aria-description="one"> 2041</label>` +
          `<label><input type="radio" name="y" id="r2" aria-description="two"> 2042</label>` +
          `<p id="cap">Pick a year</p></div></div></main>` +
          `<section><button aria-labelledby="r2"></button><button aria-labelledby="cap"></button></section>`,
        () => {
          const radio = byId("r1") as HTMLInputElement;
          radio.checked = true;
          radio.dispatchEvent(new Event("change", { bubbles: true }));
        },
      );
      expect(read(nodes, "radio")).toEqual([
        ["2041", undefined],
        ["2042", undefined],
      ]);
      expect(read(nodes, "button")).toEqual([
        ["[redacted]", undefined],
        ["[redacted]", undefined],
      ]);
    });

    it("reads no more than it needs while nothing in a sensitive radio popup moves", async () => {
      // Each radio withholds a `checked` and an unset `pressed`: kept apart,
      // neither reads as moved, so an unrelated change splices.
      document.body.innerHTML =
        `<main><input role="combobox" aria-label="Year" autocomplete="cc-exp-year" aria-controls="d" aria-expanded="true">` +
        `<div role="dialog" id="d" aria-label="Pick"><div role="radiogroup" aria-label="Years">` +
        `<label><input type="radio" name="y" checked> 2041</label>` +
        `<label><input type="radio" name="y"> 2042</label></div></div>` +
        `<p id="note">one</p></main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      live.extract();
      const full = vi.spyOn(live, "extract");
      for (const text of ["two", "three"]) {
        let lastChange: TreeChange | undefined;
        const observer = new DomObserver(
          document.body,
          (c) => {
            lastChange = c;
          },
          50,
        );
        observer.start();
        byId("note").textContent = text;
        await vi.advanceTimersByTimeAsync(100);
        observer.stop();
        expect(lastChange).toBeDefined();
        live.refresh(lastChange);
      }
      expect(full).not.toHaveBeenCalled();
    });

    it("reads the whole popup once the item a sensitive field's active descendant names arrives", async () => {
      // The radio group the active item lands in sits in a grid: the grid is
      // the field's popup only from now, and its chosen row must go.
      const nodes = await refreshed(
        `<main><input role="combobox" aria-label="Year" autocomplete="cc-exp-year" aria-expanded="true" aria-activedescendant="r1">` +
          `<div role="grid" aria-label="Pick"><div role="row" aria-selected="true"><div role="gridcell">2041</div></div>` +
          `<div role="row"><div role="gridcell"><div role="radiogroup" id="g" aria-label="Mode"></div></div></div></div></main>`,
        () =>
          byId("g").insertAdjacentHTML(
            "beforeend",
            `<div role="radio" id="r1" aria-checked="false">Exact</div>`,
          ),
      );
      expect(
        nodes
          .filter((n) => n.a11y.role === "row")
          .map((n) => n.a11y.states["selected"]),
      ).toEqual([undefined, undefined]);
    });

    describe("the items singled out as tab stops", () => {
      const marked = (nodes: SemanticNode[]) =>
        nodes
          .filter((n) => n.a11y.choiceWithheld)
          .map((n) => [n.a11y.role, n.a11y.name]);
      const months =
        `<ul role="listbox" id="lb" aria-label="Months">` +
        `<li role="option" tabindex="0" id="m3">03</li></ul>`;

      it("marks a popup's items once its field turns sensitive", async () => {
        const nodes = await refreshed(
          `<main><input id="f" role="combobox" aria-label="Month" aria-controls="lb" aria-expanded="true">${months}</main>`,
          () => byId("f").setAttribute("autocomplete", "cc-exp-month"),
        );
        expect(marked(nodes)).toEqual([["option", "03"]]);
      });

      it("marks an item arriving in a sensitive popup", async () => {
        const nodes = await refreshed(`<main>${field}${months}</main>`, () =>
          byId("lb").insertAdjacentHTML(
            "beforeend",
            `<li role="option" tabindex="-1">04</li>`,
          ),
        );
        expect(marked(nodes)).toEqual([
          ["option", "03"],
          ["option", "04"],
        ]);
      });

      it("marks a dialog popup's buttons once what holds them turns into a grid", async () => {
        const nodes = await refreshed(
          `<main><input autocomplete="cc-exp" aria-label="Expiry" aria-controls="dlg">` +
            `<div role="dialog" id="dlg" aria-label="Pick a day"><div id="days">` +
            `<button tabindex="0">31</button></div><button>Cancel</button></div></main>`,
          () => byId("days").setAttribute("role", "grid"),
        );
        expect(marked(nodes)).toEqual([["button", "31"]]);
      });

      it("unmarks an item that leaves the popup", async () => {
        const nodes = await refreshed(
          `<main>${field}${months}<section id="out"></section></main>`,
          () => byId("out").appendChild(byId("m3")),
        );
        expect(marked(nodes)).toEqual([]);
      });
    });

    it("reads it once a checked item arrives", async () => {
      const nodes = await refreshed(
        `<main>${field}<div role="menu" id="lb" aria-label="Months">` +
          `<div role="menuitemradio" aria-checked="false"><span id="cap">March</span></div></div></main>${outside}`,
        () =>
          byId("lb").insertAdjacentHTML(
            "beforeend",
            `<div role="menuitemradio" aria-checked="true">04</div>`,
          ),
      );
      expect(read(nodes, "button")).toEqual([["[redacted]", undefined]]);
    });

    it("reads it once a chosen option arrives", async () => {
      const nodes = await refreshed(
        `<main>${field}<ul role="listbox" id="lb" aria-label="Months">` +
          `<li role="option" aria-selected="false"><span id="cap">March</span></li></ul></main>${outside}` +
          `<section><button aria-labelledby="lb"></button></section>`,
        () =>
          byId("lb").insertAdjacentHTML(
            "beforeend",
            `<li role="option" aria-selected="true">04</li>`,
          ),
      );
      expect(read(nodes, "button")).toEqual([
        ["[redacted]", undefined],
        ["[redacted]", undefined],
      ]);
    });

    it("reads it once an element around a sensitive field becomes a combobox, with no relation", async () => {
      // The listbox is the wrapper's child: its popup, with no relation. A
      // level down, so the parent re-read for a role change holds the wrapper
      // but not the buttons.
      const nodes = await refreshed(
        `<main><div><div id="w"><input aria-label="Month" autocomplete="cc-exp-month">` +
          `<ul role="listbox" id="lb"><li role="option" id="o3" aria-selected="true">03</li></ul></div></div></main>` +
          `<section><button aria-labelledby="lb"></button><button aria-labelledby="o3"></button></section>`,
        () => byId("w").setAttribute("role", "combobox"),
      );
      expect(read(nodes, "button")).toEqual([
        ["[redacted]", undefined],
        ["[redacted]", undefined],
      ]);
    });

    it("reads it once an element around a sensitive field stops being a combobox", async () => {
      // Plain, and behind an unnamed region token the role skips.
      for (const role of ["combobox", "region combobox"]) {
        const nodes = await refreshed(
          `<main><div><div id="w" role="${role}"><input aria-label="Month" autocomplete="cc-exp-month">` +
            `<ul role="listbox" id="lb"><li role="option" aria-selected="true">03</li></ul></div></div></main>` +
            `<section><button aria-labelledby="lb"></button></section>`,
          () => byId("w").setAttribute("role", "group"),
        );
        expect(read(nodes, "button"), role).toEqual([["03", undefined]]);
      }
    });

    it("reads it once a name goes from a region combobox around a sensitive field", async () => {
      // The unnamed region token is skipped, so the element becomes a
      // combobox without a role change.
      for (const name of ["aria-label", "title"]) {
        const nodes = await refreshed(
          `<main><div><div id="w" role="region combobox" ${name}="Card"><input aria-label="Month" autocomplete="cc-exp-month">` +
            `<ul role="listbox" id="lb"><li role="option" aria-selected="true">03</li></ul></div></div></main>` +
            `<section><button aria-labelledby="lb"></button></section>`,
          () => byId("w").removeAttribute(name),
        );
        expect(read(nodes, "button"), name).toEqual([
          ["[redacted]", undefined],
        ]);
      }
    });

    it("keeps the splice when a role changes around a sensitive field with no combobox in it", async () => {
      document.body.innerHTML =
        // A level down, so the parent re-read for a role change is not the
        // root, which would cost a full read of its own.
        `<main><section><div><form id="f"><input aria-label="Card" autocomplete="cc-number"></form></div></section>` +
        `<ul role="listbox" aria-label="Colors"><li role="option" aria-selected="true">Red</li></ul></main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      live.extract();
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (c) => {
          lastChange = c;
        },
        50,
      );
      observer.start();
      byId("f").setAttribute("role", "search");
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      const full = vi.spyOn(live, "extract");
      const result = live.refresh(lastChange);
      expect(full).not.toHaveBeenCalled();
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("reads it once a chosen option arrives elsewhere and the popup owns it", async () => {
      const nodes = await refreshed(
        `<main>${field}<div role="listbox" id="lb" aria-label="Months" aria-owns="o1 o3"></div>` +
          `<div id="elsewhere"><div role="option" id="o1" aria-selected="false">01</div></div></main>` +
          `<section><button aria-labelledby="lb"></button></section>`,
        () =>
          byId("elsewhere").insertAdjacentHTML(
            "beforeend",
            `<div role="option" id="o3" aria-selected="true">03</div>`,
          ),
      );
      expect(read(nodes, "button")).toEqual([["[redacted]", undefined]]);
    });

    it("reads it once a text field in a combobox becomes a password field", async () => {
      const nodes = await refreshed(
        `<main><div role="combobox" aria-expanded="true">` +
          `<input id="m" type="text" aria-label="PIN">` +
          `<ul role="listbox" id="lb"><li role="option" aria-selected="true">1234</li></ul></div>` +
          `<section><button aria-labelledby="lb"></button></section></main>`,
        () => byId("m").setAttribute("type", "password"),
      );
      expect(read(nodes, "button")).toEqual([["[redacted]", undefined]]);
    });

    it("reads it once a sensitive field points aria-activedescendant into it", async () => {
      // Nothing re-read for the field holds the listbox or the button.
      const nodes = await refreshed(
        `<main><div><div><input id="m" role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-expanded="true"></div></div></main>` +
          `<aside><ul role="listbox" id="lb" aria-label="Months">` +
          `<li role="option" id="o3" aria-selected="true">03</li></ul></aside>` +
          `<section><button aria-labelledby="lb"></button></section>`,
        () => byId("m").setAttribute("aria-activedescendant", "o3"),
      );
      expect(
        nodes
          .filter((n) => n.a11y.role === "option")
          .map((n) => n.a11y.states.selected),
      ).toEqual([undefined]);
      expect(read(nodes, "button")).toEqual([["[redacted]", undefined]]);
    });

    it("reads it once an element a sensitive field is slotted into becomes a combobox", () => {
      // The field is the host's light child, rendered in the wrapper by the
      // slot; the button beside the wrapper is not re-read with it. The DOM
      // observer doesn't watch inside shadow roots, so the record is handed
      // over as one that does would.
      document.body.innerHTML = `<main><x-field id="x"><input aria-label="Month" autocomplete="cc-exp-month"></x-field></main>`;
      const root = byId("x").attachShadow({ mode: "open" });
      root.innerHTML =
        `<div><div><div id="w"><slot></slot>` +
        `<ul role="listbox" id="lb"><li role="option" aria-selected="true">03</li></ul></div></div></div>` +
        `<section><button aria-labelledby="lb"></button></section>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      live.extract();
      const wrapper = root.getElementById("w")!;
      wrapper.setAttribute("role", "combobox");
      const record = {
        type: "attributes",
        target: wrapper,
        attributeName: "role",
      } as unknown as MutationRecord;
      const result = live.refresh({ mutations: [record] });
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
      expect(read([...result.nodes.values()], "button")).toEqual([
        ["[redacted]", undefined],
      ]);
    });
  });

  // A role-less inline wrapper's text is the paragraph's own (see `isTextRun`
  // in extraction/dom-extractor), so a change inside it, or one that gives it a
  // node of its own, renames the paragraph — which no other climb reaches.
  describe("a paragraph named through an inline wrapper", () => {
    const paragraphName = (result: ExtractionResult) =>
      [...result.nodes.values()].find((n) => n.a11y.role === "paragraph")?.a11y
        .name;

    const refreshAfter = async (mutate: () => void) => {
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      live.extract();
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      return live.refresh(lastChange);
    };

    beforeEach(() => {
      document.body.innerHTML = `<main><p>Drop in <b>the panel</b> now.</p></main>`;
    });

    it("follows an edit to the wrapper's text", async () => {
      const result = await refreshAfter(() => {
        document.querySelector("b")!.firstChild!.nodeValue = "the tree";
      });
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
      expect(paragraphName(result)).toBe("Drop in the tree now.");
    });

    it("drops the wrapper's text once an attribute gives it a node", async () => {
      const result = await refreshAfter(() => {
        document.querySelector("b")!.setAttribute("aria-label", "Panel");
      });
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
      expect(paragraphName(result)).toBe("Drop in now.");
    });

    it("drops the wrapper's text once it is hidden", async () => {
      const result = await refreshAfter(() => {
        document.querySelector("b")!.setAttribute("hidden", "");
      });
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
      expect(paragraphName(result)).toBe("Drop in now.");
    });
  });

  // Beside a link, a paragraph's own text is `text` rows (`splitTextRuns` in
  // extraction/a11y-extractor). They come from the projection, which every
  // refresh rebuilds from the patched DOM map, so they follow the page.
  describe("text rows beside a kept child", () => {
    const rows = (result: ExtractionResult) =>
      [...result.nodes.values()]
        .filter((n) => n.a11y.role === "text")
        .map((n) => n.a11y.name);

    const refreshAfter = async (mutate: () => void) => {
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      expect(rows(live.extract())).toEqual(["Read the", "now."]);
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      return live.refresh(lastChange);
    };

    beforeEach(() => {
      document.body.innerHTML = `<main><p>Read <b>the</b> <a href="/g">guide</a> now.</p></main>`;
    });

    it("follow an edit to the paragraph's text", async () => {
      const result = await refreshAfter(() => {
        document.querySelector("p")!.lastChild!.nodeValue = " today.";
      });
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
      expect(rows(result)).toEqual(["Read the", "today."]);
    });

    it("follow an edit inside an inline wrapper", async () => {
      const result = await refreshAfter(() => {
        document.querySelector("b")!.firstChild!.nodeValue = "our";
      });
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
      expect(rows(result)).toEqual(["Read our", "now."]);
    });

    it("fold back into the name once the link is gone", async () => {
      const result = await refreshAfter(() => {
        document.querySelector("a")!.remove();
      });
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
      expect(rows(result)).toEqual([]);
      expect(
        [...result.nodes.values()].find((n) => n.a11y.role === "paragraph")
          ?.a11y.name,
      ).toBe("Read the now.");
    });
  });

  it("updates a name host when a descendant gains a name-barrier role", async () => {
    document.body.innerHTML = `<main><button><span>Save</span></button></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    // Making the span a name-barrier role removes its text from the button's
    // computed name. The post-mutation role would stop the ancestor climb at
    // the span, so the enclosing button must still be re-extracted.
    const span = document.querySelector("span")!;
    span.setAttribute("role", "group");

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    const button = [...result.nodes.values()].find(
      (n) => n.a11y.role === "button",
    );
    // A barrier-role descendant no longer contributes to the button's name.
    expect(button?.a11y.name).not.toBe("Save");

    observer.stop();
  });

  describe("a name read through a list, a tooltip or a grid row", () => {
    // Each case mutates once, refreshes, and demands what a full extraction
    // gives, then checks the name that should have followed the change.
    const refreshAfter = async (html: string, mutate: () => void) => {
      document.body.innerHTML = html;
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      live.extract();
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      const result = live.refresh(lastChange);
      observer.stop();
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
      return result;
    };
    const nameOfRole = (
      result: ReturnType<LiveTreeExtractor["refresh"]>,
      role: string,
    ) =>
      [...result.nodes.values()].find((n) => n.a11y.role === role)?.a11y.name;

    it("follows a list item's text inside a button", async () => {
      const result = await refreshAfter(
        `<main><button><ul><li>One</li></ul></button></main>`,
        () => {
          document.querySelector("li")!.textContent = "Two";
        },
      );
      expect(nameOfRole(result, "button")).toBe("Two");
    });

    it("follows a tooltip gaining text inside a button", async () => {
      const result = await refreshAfter(
        `<main><button>Save<span role="tooltip"></span></button></main>`,
        () => {
          document.querySelector('[role="tooltip"]')!.textContent = "Tip";
        },
      );
      expect(nameOfRole(result, "button")).toBe("SaveTip");
    });

    it("follows a cell's text when the inspector is scoped to the grid row", async () => {
      document.body.innerHTML = `<main><div role="grid"><div role="row" id="r"><div role="gridcell">Old</div></div></div></main>`;
      const root = document.getElementById("r")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      live.extract();
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        root,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      root.querySelector("div")!.textContent = "New";
      await vi.advanceTimersByTimeAsync(100);
      // Without a delivered change, refresh() re-extracts everything and the
      // assertions below would pass for the wrong reason.
      expect(lastChange).toBeDefined();
      const result = live.refresh(lastChange);
      observer.stop();
      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      expect(nameOfRole(result, "row")).toBe("New");
    });

    it("names a row when its table gains role=grid, and drops it when it loses it", async () => {
      const result = await refreshAfter(
        `<main><table><tbody><tr><td>A</td><td>B</td></tr></tbody></table></main>`,
        () => {
          document.querySelector("table")!.setAttribute("role", "grid");
        },
      );
      expect(nameOfRole(result, "row")).toBe("A B");

      const removed = await refreshAfter(
        `<main><table role="grid"><tbody><tr><td>A</td><td>B</td></tr></tbody></table></main>`,
        () => {
          document.querySelector("table")!.removeAttribute("role");
        },
      );
      expect(nameOfRole(removed, "row")).toBe("");
    });
  });

  it("updates a name host when a name-barrier child stops rendering a box", async () => {
    // The group lends the heading no text, but its box separates "Save" from
    // "now", so the heading is "Save now". Hiding the group takes that box
    // away and the heading becomes "Savenow". The ancestor climb stops at the
    // barrier itself, so the heading is only re-extracted if the refresh
    // climbs from the barrier's parent as well.
    document.body.innerHTML = `<main><h1>Save<div role="group" style="display: block"></div>now</h1></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    const before = [...live.extract().nodes.values()].find(
      (n) => n.a11y.role === "heading",
    );
    expect(before?.a11y.name).toBe("Save now");

    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    document
      .querySelector('[role="group"]')!
      .setAttribute("style", "display: none");

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    const heading = [...result.nodes.values()].find(
      (n) => n.a11y.role === "heading",
    );
    expect(heading?.a11y.name).toBe("Savenow");

    observer.stop();
  });

  it("invalidates an aria-labelledby referrer when its nested target is removed", async () => {
    // The referrer button sits in a different container than the removed
    // wrapper, so re-extracting only the mutation target's subtree would miss
    // it — the fix must find the referrer via the wrapper's nested id.
    document.body.innerHTML = `<main><section id="host"><div id="wrap"><span id="lbl">Old</span></div></section><button aria-labelledby="lbl">x</button></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    // The removed node is the wrapper; the referenced id lives on a descendant,
    // so the button's name still has to be recomputed against a full extract.
    document.getElementById("wrap")!.remove();

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    observer.stop();
  });

  // An input's role follows the <datalist> its `list` names, which can sit
  // anywhere in the tree and come or go after the input does.
  it.each([
    [
      "its datalist is added",
      `<input aria-label="Fruit" list="fruits"><section id="host"></section>`,
      () =>
        document.getElementById("host")!.append(
          Object.assign(document.createElement("datalist"), {
            id: "fruits",
          }),
        ),
      "combobox",
    ],
    [
      "its datalist is removed",
      `<input aria-label="Fruit" list="fruits"><section><div id="wrap"><datalist id="fruits"></datalist></div></section>`,
      () => document.getElementById("wrap")!.remove(),
      "textbox",
    ],
    [
      "its list starts naming a datalist",
      `<input aria-label="Fruit"><datalist id="fruits"></datalist>`,
      () => document.querySelector("input")!.setAttribute("list", "fruits"),
      "combobox",
    ],
  ])("re-reads an input's role when %s", async (_label, html, mutate, role) => {
    document.body.innerHTML = `<main>${html}</main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    mutate();

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);
    const input = [...result.nodes.values()].find(
      (n) => n.a11y.name === "Fruit",
    );
    expect(input?.a11y.role).toBe(role);

    observer.stop();
  });

  it("keeps parity when a node is reparented between siblings", async () => {
    document.body.innerHTML = `<main><ul id="a"><li>One</li></ul><ul id="b"></ul></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    const li = document.querySelector("#a li")!;
    document.getElementById("b")!.appendChild(li);

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    // Every child id resolves to a node — no dangling reference after the move.
    for (const node of result.nodes.values()) {
      for (const childId of node.childIds) {
        expect(result.nodes.has(childId)).toBe(true);
      }
    }

    observer.stop();
  });

  it("updates the outermost host when a nested host's text changes", async () => {
    document.body.innerHTML = `<main><a href="#"><h3>Old</h3></a></main>`;

    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();

    // Both the heading and the enclosing link derive their name from this
    // text, so re-extracting only the innermost host would leave the link
    // name stale.
    const heading = document.querySelector("h3")!;
    heading.textContent = "New";

    await vi.advanceTimersByTimeAsync(100);

    const result = live.refresh(lastChange);
    const expected = extractA11yTree(document.body);

    expect(result.nodes).toEqual(expected.nodes);

    const names = [...result.nodes.values()].map((n) => n.a11y.name);
    expect(names).toContain("New");
    expect(names).not.toContain("Old");

    observer.stop();
  });

  // A heading names itself through a `<details>` it contains (its summary, or
  // all of it once open), so an edit inside the disclosure must re-extract the
  // heading. The climb used to stop at `<details>` as a group barrier.
  // The a11y projection is rebuilt from the root on every refresh, and it
  // drops a non-exposed node's whole subtree, so an incremental update can't
  // bring an aria-hidden descendant back.
  describe("aria-hidden subtrees across a refresh", () => {
    async function refreshAfter(html: string, mutate: () => void) {
      document.body.innerHTML = html;
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      const result = live.refresh(lastChange);
      observer.stop();
      return result;
    }

    it("drops the descendants when a container becomes aria-hidden", async () => {
      const result = await refreshAfter(
        `<main><div id="c"><h2>Behind a modal</h2><button>Act</button></div></main>`,
        () => document.getElementById("c")!.setAttribute("aria-hidden", "true"),
      );
      const names = [...result.nodes.values()].map((n) => n.a11y.name);
      expect(names).not.toContain("Behind a modal");
      expect(names).not.toContain("Act");
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("does not add a heading inserted inside an aria-hidden container", async () => {
      const result = await refreshAfter(
        `<main><div id="c" aria-hidden="true"><p>Old</p></div><h2>Shown</h2></main>`,
        () => {
          const h = document.createElement("h2");
          h.textContent = "Inserted";
          document.getElementById("c")!.appendChild(h);
        },
      );
      const names = [...result.nodes.values()].map((n) => n.a11y.name);
      expect(names).toContain("Shown");
      expect(names).not.toContain("Inserted");
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });
  });

  it("follows the readonly attribute of a field across a refresh", async () => {
    document.body.innerHTML = `<main><input id="f" aria-label="Name"></main>`;
    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();
    document.getElementById("f")!.toggleAttribute("readonly", true);
    await vi.advanceTimersByTimeAsync(100);
    const result = live.refresh(lastChange);
    observer.stop();
    const field = [...result.nodes.values()].find(
      (n) => n.a11y.name === "Name",
    );
    expect(field?.a11y.states["readonly"]).toBe(true);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
  });

  it("follows aria-invalid on a field across a refresh", async () => {
    document.body.innerHTML = `<main><input id="f" aria-label="Postal code"></main>`;
    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();
    document.getElementById("f")!.setAttribute("aria-invalid", "true");
    await vi.advanceTimersByTimeAsync(100);
    const result = live.refresh(lastChange);
    observer.stop();
    const field = [...result.nodes.values()].find(
      (n) => n.a11y.name === "Postal code",
    );
    expect(field?.a11y.states["invalid"]).toBe(true);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
  });

  // A field's validity moves with attributes the observer watches, and with
  // script that no mutation reports.
  describe("a field's validity across a refresh", () => {
    async function refreshAfter(html: string, mutate: () => void) {
      document.body.innerHTML = html;
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      const result = live.refresh(lastChange);
      observer.stop();
      const field = [...result.nodes.values()].find(
        (n) => n.a11y.name === "Postal code",
      );
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
      return field?.a11y.states["invalid"];
    }

    it("follows a pattern the value stops matching", async () => {
      expect(
        await refreshAfter(
          `<main><input id="f" value="abc" aria-label="Postal code"></main>`,
          () => document.getElementById("f")!.setAttribute("pattern", "[0-9]+"),
        ),
      ).toBe(true);
    });

    it("follows a custom error set by script, on the next refresh", async () => {
      expect(
        await refreshAfter(
          `<main><input id="f" aria-label="Postal code"><p id="p">a</p></main>`,
          () => {
            // Fires nothing. An unrelated change elsewhere is what refreshes.
            (
              document.getElementById("f") as HTMLInputElement
            ).setCustomValidity("Not a postal code");
            document.getElementById("p")!.textContent = "b";
          },
        ),
      ).toBe(true);
    });

    it("follows a value script fixes, on the next refresh", async () => {
      expect(
        await refreshAfter(
          `<main>
            <input id="f" pattern="[0-9]+" value="abc" aria-label="Postal code">
            <p id="p">a</p>
          </main>`,
          () => {
            // The property, which fires nothing, unlike the user typing.
            (document.getElementById("f") as HTMLInputElement).value = "123";
            document.getElementById("p")!.textContent = "b";
          },
        ),
      ).toBeUndefined();
    });
  });

  // A node can inherit `disabled` from an ancestor. The refresh re-extracts
  // only the mutated subtree, which holds every node whose state moved.
  describe("an inherited disabled state across a refresh", () => {
    async function refreshAfter(html: string, mutate: () => void) {
      document.body.innerHTML = html;
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      const result = live.refresh(lastChange);
      observer.stop();
      return result;
    }

    function disabledOf(result: ExtractionResult, name: string): unknown {
      const node = [...result.nodes.values()].find((n) => n.a11y.name === name);
      expect(node).toBeDefined();
      return node!.a11y.states["disabled"];
    }

    it("follows an ancestor's aria-disabled on and off", async () => {
      const html = `<main><div id="g" role="group" aria-label="Pay"><div><button>Send</button></div></div></main>`;
      const on = await refreshAfter(html, () =>
        document.getElementById("g")!.setAttribute("aria-disabled", "true"),
      );
      expect(disabledOf(on, "Send")).toBe(true);
      expect(on.nodes).toEqual(extractA11yTree(document.body).nodes);

      const off = await refreshAfter(
        html.replace('id="g"', 'id="g" aria-disabled="true"'),
        () => document.getElementById("g")!.removeAttribute("aria-disabled"),
      );
      expect(disabledOf(off, "Send")).toBeUndefined();
      expect(off.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("disables a button moved into an aria-disabled group", async () => {
      const result = await refreshAfter(
        `<main><div id="g" role="group" aria-label="Pay" aria-disabled="true"></div><button>Send</button></main>`,
        () =>
          document
            .getElementById("g")!
            .appendChild(document.querySelector("button")!),
      );
      expect(disabledOf(result, "Send")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("follows a select's disabled onto its options", async () => {
      const result = await refreshAfter(
        `<main><select id="s" aria-label="Size"><option>Small</option></select></main>`,
        () => document.getElementById("s")!.setAttribute("disabled", ""),
      );
      expect(disabledOf(result, "Small")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });
  });

  describe("context from above a partial re-extraction", () => {
    it("keeps a <header> inside <main> a sectionheader when only it is re-extracted", async () => {
      document.body.innerHTML = `<main><header id="h"><p>Intro</p></header><p>Body</p></main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      document
        .getElementById("h")!
        .appendChild(document.createElement("span")).textContent = "More";
      await vi.advanceTimersByTimeAsync(100);
      const result = live.refresh(lastChange);
      observer.stop();

      const header = [...result.nodes.values()].find(
        (n) => n.dom?.tagName === "header",
      );
      expect(header?.a11y.role).toBe("sectionheader");
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("refreshes every ancestor's descendantText after a deep change", async () => {
      document.body.innerHTML = `<main><div id="a"><div id="b"><div id="c"><button>Old</button></div></div></div></main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      document.querySelector("button")!.textContent = "New";
      await vi.advanceTimersByTimeAsync(100);
      const result = live.refresh(lastChange);
      observer.stop();

      for (const id of ["a", "b", "c"]) {
        const node = [...result.nodes.values()].find(
          (n) => n.dom?.attributes["id"] === id,
        );
        expect(node?.dom?.descendantText).toBe("New");
      }
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });
  });

  // A click on one checkbox or radio fires its events on that one alone, yet
  // can move other controls' checkedness, which no attribute reflects.
  describe("checkedness a change moves elsewhere", () => {
    async function refreshAfter(html: string, mutate: () => void) {
      document.body.innerHTML = html;
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      const result = live.refresh(lastChange);
      observer.stop();
      return result;
    }

    function checkedOf(result: ExtractionResult, name: string): unknown {
      const node = [...result.nodes.values()].find((n) => n.a11y.name === name);
      expect(node).toBeDefined();
      return node!.a11y.states["checked"];
    }

    it("unchecks the radio its sibling replaced", async () => {
      const result = await refreshAfter(
        `<main><input type="radio" name="size" aria-label="Small" checked><input id="large" type="radio" name="size" aria-label="Large"></main>`,
        () => document.getElementById("large")!.click(),
      );
      expect(checkedOf(result, "Small")).toBe(false);
      expect(checkedOf(result, "Large")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("unchecks the radio a sibling's checked attribute replaced", async () => {
      const result = await refreshAfter(
        `<main><input type="radio" name="size" aria-label="Small" checked><input id="large" type="radio" name="size" aria-label="Large"></main>`,
        () => document.getElementById("large")!.setAttribute("checked", ""),
      );
      expect(checkedOf(result, "Small")).toBe(false);
      expect(checkedOf(result, "Large")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("moves selected between the options a scripted selection touched", async () => {
      const result = await refreshAfter(
        `<main><select aria-label="Size"><option>Small</option><option id="large">Large</option></select></main>`,
        () => {
          (document.getElementById("large") as HTMLOptionElement).selected =
            true;
        },
      );
      const selectedOf = (name: string) =>
        [...result.nodes.values()].find((n) => n.a11y.name === name)!.a11y
          .states["selected"];
      expect(selectedOf("Small")).toBe(false);
      expect(selectedOf("Large")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("marks mixed the box a handler made indeterminate", async () => {
      const result = await refreshAfter(
        `<main><input id="all" type="checkbox" aria-label="All"><ul><li><input id="one" type="checkbox" aria-label="One"></li><li><input type="checkbox" aria-label="Two"></li></ul></main>`,
        () => {
          const all = document.getElementById("all") as HTMLInputElement;
          const one = document.getElementById("one")!;
          one.addEventListener("change", () => {
            all.indeterminate = true;
          });
          one.click();
        },
      );
      expect(checkedOf(result, "All")).toBe("mixed");
      expect(checkedOf(result, "One")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it.each([
      ["1", "3", undefined],
      ["3", "1", false],
    ])("follows a select's size from %s to %s", async (from, to, expanded) => {
      document.body.innerHTML = `<main><select id="s" size="${from}" aria-label="Items"><option>A</option><option>B</option></select></main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      document.getElementById("s")!.setAttribute("size", to);
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      // The size change alone has to wake the tree.
      expect(lastChange).toBeDefined();
      const result = live.refresh(lastChange);
      const select = [...result.nodes.values()].find(
        (n) => n.a11y.name === "Items",
      );
      expect(select?.a11y.states["expanded"]).toBe(expanded);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    // Opening a picker changes no attribute and fires no event, so it shows
    // only when something else refreshes the tree. jsdom has no picker: stand
    // one in through `:open`.
    it("re-reads a drop-down's picker when something else refreshes", async () => {
      const matches = Element.prototype.matches;
      const spy = vi
        .spyOn(Element.prototype, "matches")
        .mockImplementation(function (this: Element, selector: string) {
          if (selector === ":open")
            return this.id === "size" && document.body.dataset.open === "1";
          return matches.call(this, selector);
        });
      try {
        const result = await refreshAfter(
          `<main><select id="size" aria-label="Size"><option>S</option></select><p id="p">Old</p></main>`,
          () => {
            document.body.dataset.open = "1";
            document.getElementById("p")!.textContent = "New";
          },
        );
        const select = [...result.nodes.values()].find(
          (n) => n.a11y.name === "Size",
        );
        expect(select?.a11y.states["expanded"]).toBe(true);
        expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
      } finally {
        spy.mockRestore();
        delete document.body.dataset.open;
      }
    });
  });

  // A popover shows and hides with no attribute, on it or on the controls
  // that invoke it. Its non-bubbling `toggle` event is the one signal.
  describe("a popover showing or hiding", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    /**
     * jsdom has no `showPopover()`, and `:popover-open` never matches there,
     * so show `popover` by answering `:popover-open` for it, or hide it again
     * by answering as jsdom does. Either way, fire the `toggle` event a
     * browser would.
     */
    let showingSpy: { mockRestore(): void } | undefined;
    function setShowing(popover: Element, showing: boolean): void {
      showingSpy?.mockRestore();
      showingSpy = undefined;
      if (showing) {
        const matches = Element.prototype.matches;
        showingSpy = vi
          .spyOn(Element.prototype, "matches")
          .mockImplementation(function (this: Element, selector: string) {
            return selector === ":popover-open"
              ? this === popover
              : matches.call(this, selector);
          });
      }
      popover.dispatchEvent(new Event("toggle"));
    }

    /** Observe `root`, run `mutate`, and refresh from what was observed. */
    async function refreshAfter(root: Element, mutate: () => void) {
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        root,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      // Refreshing with no change re-extracts everything, which would pass
      // whether or not the observer noticed.
      expect(lastChange).toBeDefined();
      return live.refresh(lastChange);
    }

    function expandedOf(result: ExtractionResult, name: string): unknown {
      const node = [...result.nodes.values()].find((n) => n.a11y.name === name);
      expect(node).toBeDefined();
      return node!.a11y.states["expanded"];
    }

    it("expands the invoker when its popover opens", async () => {
      document.body.innerHTML = `<main><button popovertarget="menu" aria-expanded="false">Menu</button><div id="menu" popover>x</div></main>`;
      const result = await refreshAfter(document.body, () =>
        setShowing(document.getElementById("menu")!, true),
      );
      expect(expandedOf(result, "Menu")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    // jsdom styles every popover `display: none`, showing or not. These two
    // render theirs as a browser would while it shows, so it is in the tree
    // and re-extracts on its own, leaving the invoker to be found.
    it("collapses the invoker when its popover closes", async () => {
      document.body.innerHTML = `<main><button commandfor="menu" command="toggle-popover" aria-expanded="true">Menu</button><div id="menu" popover style="display: block">x</div></main>`;
      const menu = document.getElementById("menu")!;
      setShowing(menu, true);
      const result = await refreshAfter(document.body, () =>
        setShowing(menu, false),
      );
      expect(expandedOf(result, "Menu")).toBe(false);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("expands an invoker inside the root for a popover outside it", async () => {
      document.body.innerHTML = `<main><button popovertarget="menu">Menu</button></main><div id="menu" popover>x</div>`;
      const main = document.querySelector("main")!;
      const result = await refreshAfter(main, () =>
        setShowing(document.getElementById("menu")!, true),
      );
      expect(expandedOf(result, "Menu")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(main).nodes);
    });

    it("re-extracts the popover's parent and its invokers, not the page", async () => {
      document.body.innerHTML = `<main><button popovertarget="menu">Menu</button><section><div id="menu" popover>x</div></section></main>`;
      const extract = vi.spyOn(LiveTreeExtractor.prototype, "extract");
      const result = await refreshAfter(document.body, () =>
        setShowing(document.getElementById("menu")!, true),
      );
      // Once, from the constructor.
      expect(extract).toHaveBeenCalledTimes(1);
      expect(expandedOf(result, "Menu")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("re-extracts only the invoker for a popover outside the tree", async () => {
      document.body.innerHTML = `<main><button popovertarget="menu">Menu</button></main><div id="menu" popover>x</div>`;
      const main = document.querySelector("main")!;
      const extract = vi.spyOn(LiveTreeExtractor.prototype, "extract");
      await refreshAfter(main, () =>
        setShowing(document.getElementById("menu")!, true),
      );
      expect(extract).toHaveBeenCalledTimes(1);
    });

    it("falls back to aria-expanded when a popover outside the tree stops being one", async () => {
      document.body.innerHTML = `<main><button popovertarget="menu" aria-expanded="false">Menu</button></main><div id="menu" popover>x</div>`;
      const menu = document.getElementById("menu")!;
      setShowing(menu, true);
      const main = document.querySelector("main")!;
      const result = await refreshAfter(main, () =>
        menu.removeAttribute("popover"),
      );
      expect(expandedOf(result, "Menu")).toBe(false);
      expect(result.nodes).toEqual(extractA11yTree(main).nodes);
    });

    it("follows an invoker re-pointed at a showing popover", async () => {
      document.body.innerHTML = `<main><button popovertarget="a">Menu</button><div id="a" popover>x</div><div id="b" popover>y</div></main>`;
      const b = document.getElementById("b")!;
      setShowing(b, true);
      const result = await refreshAfter(document.body, () =>
        document.querySelector("button")!.setAttribute("popovertarget", "b"),
      );
      expect(expandedOf(result, "Menu")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("falls back to aria-expanded when the target stops being a popover", async () => {
      document.body.innerHTML = `<main><button popovertarget="menu" aria-expanded="false">Menu</button><div id="menu" popover style="display: block">x</div></main>`;
      const menu = document.getElementById("menu")!;
      setShowing(menu, true);
      const result = await refreshAfter(document.body, () =>
        menu.removeAttribute("popover"),
      );
      expect(expandedOf(result, "Menu")).toBe(false);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("stops invoking from a form that takes the button over", async () => {
      document.body.innerHTML = `<main><form id="f"></form><button popovertarget="menu" aria-expanded="true">Menu</button><div id="menu" popover>x</div></main>`;
      const result = await refreshAfter(document.body, () =>
        document.querySelector("button")!.setAttribute("form", "f"),
      );
      expect(expandedOf(result, "Menu")).toBe(true);
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });
  });

  describe("a heading named through a <details>", () => {
    async function refreshAfter(mutate: () => void) {
      document.body.innerHTML = `<main><h3>A <details><summary>Old</summary>Body</details></h3></main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      const result = live.refresh(lastChange);
      observer.stop();
      const heading = [...result.nodes.values()].find(
        (n) => n.a11y.role === "heading",
      )!;
      return { result, heading };
    }

    it("follows an edit to the summary text", async () => {
      const { result, heading } = await refreshAfter(() => {
        document.querySelector("summary")!.textContent = "New";
      });
      expect(heading.a11y.name).toBe("A New");
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });

    it("follows the disclosure opening", async () => {
      const { result, heading } = await refreshAfter(() => {
        document.querySelector("details")!.setAttribute("open", "");
      });
      expect(heading.a11y.name).toBe("A Old Body");
      expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
    });
  });

  // A listitem, option or treeitem keeps its role only in its required
  // context, which an ancestor's `role` or another element's `aria-owns`
  // decides — and an <li>'s role hangs on its parent list's `role`. A refresh
  // must follow every one of them the way a fresh extraction would.
  describe("a role that depends on another element", () => {
    async function refreshAfter(html: string, mutate: () => void) {
      document.body.innerHTML = `<main>${html}</main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      expect(lastChange).toBeDefined();
      const result = live.refresh(lastChange);
      observer.stop();
      return result;
    }

    const roleOf = (result: ExtractionResult, id: string) =>
      [...result.nodes.values()].find((n) => n.dom?.attributes["id"] === id)
        ?.a11y.role;

    it("follows an aria-owns that adopts an orphan", async () => {
      const result = await refreshAfter(
        `<div id="list" role="list"></div><div><div id="t" role="listitem">x</div></div>`,
        () => document.getElementById("list")!.setAttribute("aria-owns", "t"),
      );
      expect(roleOf(result, "t")).toBe("listitem");
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    // The owned item sits outside the owner's subtree, so re-extracting the
    // owner alone would leave the item on its old role, both ways round.
    it("follows an aria-owns owner that changes role", async () => {
      const lost = await refreshAfter(
        `<section><div><div id="owner" role="list" aria-owns="t"></div></div></section><div><div id="t" role="listitem">x</div></div>`,
        () =>
          document.getElementById("owner")!.setAttribute("role", "navigation"),
      );
      expect(roleOf(lost, "t")).toBe("generic");
      expect(lost.nodes).toEqual(extractDomTree(document.body).nodes);

      const gained = await refreshAfter(
        `<section><div><div id="owner" role="navigation" aria-owns="t"></div></div></section><div><div id="t" role="listitem">x</div></div>`,
        () => document.getElementById("owner")!.setAttribute("role", "list"),
      );
      expect(roleOf(gained, "t")).toBe("listitem");
      expect(gained.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    // An unnamed `region group` owner is a `group`, a context for list items;
    // naming it makes it a `region`, which is not.
    it("follows an aria-owns owner that is named or unnamed", async () => {
      const named = await refreshAfter(
        `<div id="owner" role="region group" aria-owns="t"></div><div id="t" role="listitem">x</div>`,
        () =>
          document.getElementById("owner")!.setAttribute("aria-label", "Rs"),
      );
      expect(roleOf(named, "t")).toBe("generic");
      expect(named.nodes).toEqual(extractDomTree(document.body).nodes);

      const unnamed = await refreshAfter(
        `<div id="owner" role="region group" aria-label="Rs" aria-owns="t"></div><div id="t" role="listitem">x</div>`,
        () => document.getElementById("owner")!.removeAttribute("aria-label"),
      );
      expect(roleOf(unnamed, "t")).toBe("listitem");
      expect(unnamed.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("follows an ancestor that stops being a list", async () => {
      const result = await refreshAfter(
        `<div id="list" role="list"><div><div id="t" role="listitem">x</div></div></div>`,
        () =>
          document.getElementById("list")!.setAttribute("role", "navigation"),
      );
      expect(roleOf(result, "t")).toBe("generic");
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("follows a list's role stripping its items", async () => {
      const result = await refreshAfter(
        `<ul id="list"><li id="t">x</li></ul>`,
        () => document.getElementById("list")!.setAttribute("role", "none"),
      );
      expect(roleOf(result, "t")).toBe("presentation");
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });
  });

  // Focusability can hang on an element outside the node's own subtree: an
  // <area> is a stop only while an <img usemap> names its map and is rendered,
  // and a control is disabled by an ancestor <fieldset>. Each case must come
  // out of a refresh the way a fresh extraction would.
  describe("focusability that depends on another element", () => {
    // Chromium's UA sheet gives every <area> `display: none` since 153, as
    // jsdom's does. Say so here rather than lean on jsdom: the walk has to
    // reach the areas through their image all the same.
    beforeEach(() => {
      const style = document.createElement("style");
      style.id = "render-areas";
      style.textContent = "area { display: none }";
      document.head.append(style);
    });
    afterEach(() => {
      document.getElementById("render-areas")?.remove();
    });

    async function refreshAfter(html: string, mutate: () => void) {
      // Inside <main>, so a mutation isn't at the root, where the extractor
      // always re-extracts the whole tree whatever changed.
      document.body.innerHTML = `<main>${html}</main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate();
      await vi.advanceTimersByTimeAsync(100);
      // No change at all would leave an open panel on the old tree, while
      // `refresh(undefined)` re-extracts everything and would hide that.
      expect(lastChange).toBeDefined();
      const result = live.refresh(lastChange);
      observer.stop();
      return result;
    }

    function focusableIds(result: ExtractionResult): string[] {
      return [...result.nodes.values()]
        .filter((n) => n.interaction?.isFocusable)
        .map((n) => n.dom?.attributes["id"] ?? "");
    }

    const MAPS = `
      <div id="figure"><img src="x.gif" alt="Plan" usemap="#a"></div>
      <div>
        <map name="a"><area id="in-a" href="/a" alt="A"></map>
        <map name="b"><area id="in-b" href="/b" alt="B"></map>
      </div>
    `;

    it("moves the stop when an image points at another map", async () => {
      const result = await refreshAfter(MAPS, () =>
        document.querySelector("img")!.setAttribute("usemap", "#b"),
      );
      expect(focusableIds(result)).toEqual(["in-b"]);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("drops the stop when the map is renamed away from the image", async () => {
      const result = await refreshAfter(MAPS, () =>
        document.querySelector('map[name="a"]')!.setAttribute("name", "c"),
      );
      expect(focusableIds(result)).toEqual([]);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("adds the stop when an image using the map is inserted", async () => {
      const result = await refreshAfter(MAPS, () => {
        const img = document.createElement("img");
        img.setAttribute("usemap", "#b");
        img.setAttribute("alt", "Second plan");
        document.getElementById("figure")!.append(img);
      });
      expect(focusableIds(result)).toEqual(["in-a", "in-b"]);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("drops the stop when the image using the map is removed", async () => {
      const result = await refreshAfter(MAPS, () =>
        document.querySelector("img")!.remove(),
      );
      expect(focusableIds(result)).toEqual([]);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    // A map's areas are rendered only while the image using it is, and the
    // image can be hidden from anywhere above it. The map sits elsewhere, so
    // re-extracting what changed would leave its areas as they were.
    it.each([
      ["the image", "img", "hidden", ""],
      ["the image", "img", "style", "visibility: hidden"],
      ["its container", "#figure", "style", "display: none"],
      ["its container", "#figure", "inert", ""],
      ["its container", "#figure", "class", "gone"],
    ])(
      "drops the areas when %s is hidden (%s[%s])",
      async (_what, selector, attr, value) => {
        const html = `<style>.gone { display: none }</style>${MAPS}`;
        const result = await refreshAfter(html, () =>
          document.querySelector(selector)!.setAttribute(attr, value),
        );
        expect(
          [...result.nodes.values()].filter((n) => n.dom?.tagName === "area"),
        ).toEqual([]);
        expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
      },
    );

    it("brings the areas back when the image shows again, splicing in the map", () => {
      // `visibility` keeps the figure's node, so the refresh can splice: the
      // figure's subtree, and the map, which is nowhere inside it.
      document.body.innerHTML = `<main>${MAPS}</main>`;
      const figure = document.getElementById("figure")!;
      figure.setAttribute("style", "visibility: hidden");
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      expect(focusableIds(live.extract())).toEqual([]);

      figure.removeAttribute("style");
      const full = vi.spyOn(live, "extract");
      const result = live.refresh({
        mutations: [
          {
            type: "attributes",
            target: figure,
            attributeName: "style",
          } as unknown as MutationRecord,
        ],
      });

      expect(full).not.toHaveBeenCalled();
      expect(focusableIds(result)).toEqual(["in-a"]);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("hides the areas from AT when the image turns aria-hidden", async () => {
      const result = await refreshAfter(MAPS, () =>
        document.querySelector("img")!.setAttribute("aria-hidden", "true"),
      );
      const area = [...result.nodes.values()].find(
        (n) => n.dom?.attributes["id"] === "in-a",
      )!;
      expect(area.a11y.isExposedToAT).toBe(false);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("follows a fieldset being disabled, slotted controls included", () => {
      document.body.innerHTML = `<main><fieldset id="fs">
        <button id="direct">Save</button>
        <x-host id="host"><button id="slotted">Send</button></x-host>
      </fieldset></main>`;
      document
        .getElementById("host")!
        .attachShadow({ mode: "open" }).innerHTML = "<slot></slot>";
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      live.extract();

      const fieldset = document.getElementById("fs")!;
      fieldset.setAttribute("disabled", "");
      // Spy after the first extract: the refresh must splice the fieldset's
      // subtree, and the slotted button is in it, since every DOM descendant
      // of the fieldset is also one in the flat tree the walk descends.
      const full = vi.spyOn(live, "extract");
      const result = live.refresh({
        mutations: [
          {
            type: "attributes",
            target: fieldset,
            attributeName: "disabled",
          } as unknown as MutationRecord,
        ],
      });

      expect(full).not.toHaveBeenCalled();
      expect(focusableIds(result)).not.toContain("direct");
      expect(focusableIds(result)).not.toContain("slotted");
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    // Only a details' first summary child is a stop, so inserting or
    // removing a sibling summary moves the stop between two nodes.
    const SUMMARIES = `<details id="d" open>
      <summary id="first">First</summary><summary id="second">Second</summary>
    </details>`;

    it("moves the stop when a summary is inserted ahead of the first", async () => {
      const result = await refreshAfter(SUMMARIES, () => {
        const summary = document.createElement("summary");
        summary.id = "new";
        summary.textContent = "New";
        document.getElementById("d")!.prepend(summary);
      });
      expect(focusableIds(result)).toEqual(["new"]);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("moves the stop when the first summary is removed", async () => {
      const result = await refreshAfter(SUMMARIES, () =>
        document.getElementById("first")!.remove(),
      );
      expect(focusableIds(result)).toEqual(["second"]);
      expect(result.nodes).toEqual(extractDomTree(document.body).nodes);
    });
  });

  // A closed <details> renders only its summary, so the body has to come and
  // go with `open` — which find-in-page also sets, like it clears
  // `hidden="until-found"` on the match it reveals.
  describe("a <details> body across a refresh", () => {
    function track(html: string, mode: "a11y" | "dom") {
      document.body.innerHTML = html;
      const live = new LiveTreeExtractor(document.body, { mode });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      const clean = () =>
        mode === "a11y"
          ? extractA11yTree(document.body)
          : extractDomTree(document.body);
      return {
        async step(mutate: () => void) {
          mutate();
          await vi.advanceTimersByTimeAsync(100);
          const result = live.refresh(lastChange);
          expect(result.nodes).toEqual(clean().nodes);
          return [...result.nodes.values()].map((n) => n.a11y.name);
        },
        stop: () => observer.stop(),
      };
    }

    it.each(["a11y", "dom"] as const)(
      "adds the body when it opens and drops it when it closes (%s)",
      async (mode) => {
        const t = track(
          `<main><details><summary>S</summary><a href="/x">Body link</a></details></main>`,
          mode,
        );
        const details = document.querySelector("details")!;
        expect(await t.step(() => details.setAttribute("open", ""))).toContain(
          "Body link",
        );
        expect(
          await t.step(() => details.removeAttribute("open")),
        ).not.toContain("Body link");
        t.stop();
      },
    );

    it("splices around a change inside a closed body, not re-extracting the page", async () => {
      document.body.innerHTML = `<main><p>Background</p><details><summary>S</summary><div id="body"></div></details></main>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      const paragraph = (result: ExtractionResult) =>
        [...result.nodes.values()].find((n) => n.dom!.tagName === "p");
      const before = paragraph(live.extract());
      document.getElementById("body")!.append("Streamed log line");
      await vi.advanceTimersByTimeAsync(100);
      const after = live.refresh(lastChange);
      observer.stop();
      // A full extraction rebuilds every node object; a splice leaves the
      // untouched ones referentially identical.
      expect(before).toBeDefined();
      expect(paragraph(after)).toBe(before);
      expect(after.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("splices around a change inside a light child no slot takes", async () => {
      document.body.innerHTML = `<main><p>Background</p><x-box><div id="unslotted"></div></x-box></main>`;
      document
        .querySelector("x-box")!
        .attachShadow({ mode: "open" }).innerHTML = `<span>Box</span>`;
      const live = new LiveTreeExtractor(document.body, { mode: "dom" });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      const paragraph = (result: ExtractionResult) =>
        [...result.nodes.values()].find((n) => n.dom!.tagName === "p");
      const before = paragraph(live.extract());
      document.getElementById("unslotted")!.append("Not rendered");
      await vi.advanceTimersByTimeAsync(100);
      const after = live.refresh(lastChange);
      observer.stop();
      expect(paragraph(after)).toBe(before);
      expect(after.nodes).toEqual(extractDomTree(document.body).nodes);
    });

    it("keeps a control added to a closed body out", async () => {
      const t = track(
        `<main><details><summary>S</summary><div id="body"></div></details><h2>Shown</h2></main>`,
        "a11y",
      );
      const names = await t.step(() => {
        const b = document.createElement("button");
        b.textContent = "Added";
        document.getElementById("body")!.appendChild(b);
      });
      expect(names).toContain("Shown");
      expect(names).not.toContain("Added");
      t.stop();
    });

    it("brings back content find-in-page reveals from hidden=until-found", async () => {
      const t = track(
        `<main><div id="uf" hidden="until-found"><a href="/u">Found link</a></div><h2>Shown</h2></main>`,
        "a11y",
      );
      expect(
        [...extractA11yTree(document.body).nodes.values()].map(
          (n) => n.a11y.name,
        ),
      ).not.toContain("Found link");
      expect(
        await t.step(() =>
          document.getElementById("uf")!.removeAttribute("hidden"),
        ),
      ).toContain("Found link");
      t.stop();
    });
  });

  it("keeps a reparented node when its destination was dirtied first", () => {
    document.body.innerHTML = `
      <main id="app">
        <div id="a"><span id="y">Moved</span></div>
        <div id="b"></div>
      </main>
    `;
    const root = document.getElementById("app")!;
    const live = new LiveTreeExtractor(root, { mode: "dom" });

    const a = document.getElementById("a")!;
    const b = document.getElementById("b")!;
    const y = document.getElementById("y")!;

    // One batch: an attribute change on the DESTINATION lands before the move,
    // so `b` enters the dirty set ahead of the move's source `a`. Re-extracting
    // `b` re-adds `y`; a later deleteSubtree(`a`) must not then follow `a`'s
    // stale childIds and delete the node that now lives under `b`.
    b.setAttribute("class", "highlight");
    b.appendChild(y);

    const result = live.refresh({
      mutations: [
        { type: "attributes", target: b, attributeName: "class" },
        { type: "childList", target: a, addedNodes: [], removedNodes: [y] },
        { type: "childList", target: b, addedNodes: [y], removedNodes: [] },
      ] as unknown as MutationRecord[],
    });
    const expected = extractDomTree(root);

    expect(result.nodes).toEqual(expected.nodes);
    // No parent may reference a node that is not in the map.
    for (const node of result.nodes.values()) {
      for (const childId of node.childIds) {
        expect(result.nodes.has(childId)).toBe(true);
      }
    }
  });

  // A child's text alternative is part of its host's name (accname §2F.iii),
  // so whatever that alternative is read from has to re-name the host.
  describe("a name host whose child lends it an alternative", () => {
    it("re-names the host when its child's aria-labelledby target changes", () => {
      document.body.innerHTML = `
        <main id="app">
          <button><span aria-labelledby="lbl">x</span></button>
          <b id="lbl">Old</b>
        </main>`;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      const text = document.getElementById("lbl")!.firstChild!;
      text.textContent = "New";

      const result = live.refresh({
        mutations: [
          { type: "characterData", target: text },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      const button = [...result.nodes.values()].find(
        (n) => n.a11y.role === "button",
      );
      expect(button?.a11y.name).toBe("New");
    });

    it("re-names the host when its child's aria-labelledby target is added", () => {
      document.body.innerHTML = `
        <main id="app">
          <button><span aria-labelledby="lbl">x</span></button>
          <div id="slot"></div>
        </main>`;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      const slot = document.getElementById("slot")!;
      const label = document.createElement("b");
      label.id = "lbl";
      label.textContent = "Added";
      slot.appendChild(label);

      const result = live.refresh({
        mutations: [
          {
            type: "childList",
            target: slot,
            addedNodes: [label],
            removedNodes: [],
          },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      const button = [...result.nodes.values()].find(
        (n) => n.a11y.role === "button",
      );
      expect(button?.a11y.name).toBe("Added");
    });

    it("re-names the host when its child's aria-labelledby target is removed", () => {
      document.body.innerHTML = `
        <main id="app">
          <button><span aria-labelledby="lbl">x</span></button>
          <div id="slot"><b id="lbl">Gone</b></div>
        </main>`;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      const slot = document.getElementById("slot")!;
      const label = document.getElementById("lbl")!;
      label.remove();

      const result = live.refresh({
        mutations: [
          {
            type: "childList",
            target: slot,
            addedNodes: [],
            removedNodes: [label],
          },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      const button = [...result.nodes.values()].find(
        (n) => n.a11y.role === "button",
      );
      expect(button?.a11y.name).toBe("x");
    });

    it("re-names an <svg> when its <title> text changes", () => {
      document.body.innerHTML = `
        <main id="app"><div><svg><title>Old</title></svg></div></main>`;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      const text = root.querySelector("title")!.firstChild!;
      text.textContent = "New";

      const result = live.refresh({
        mutations: [
          { type: "characterData", target: text },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      const svg = [...result.nodes.values()].find((n) => n.a11y.role === "img");
      expect(svg?.a11y.name).toBe("New");
    });

    it("re-names a field when the image in its <label for> changes", () => {
      document.body.innerHTML = `
        <main id="app"><label for="q"><img alt="Old"></label><input id="q"></main>`;
      const root = document.getElementById("app")!;
      const img = root.querySelector("img")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      img.alt = "New";

      const result = live.refresh({
        mutations: [
          { type: "attributes", target: img, attributeName: "alt" },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      const field = [...result.nodes.values()].find(
        (n) => n.a11y.role === "textbox",
      );
      expect(field?.a11y.name).toBe("New");
    });

    it("re-names a link when its image's alt changes", () => {
      document.body.innerHTML = `
        <main id="app"><a href="/"><img alt="Old"></a></main>`;
      const root = document.getElementById("app")!;
      const img = root.querySelector("img")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      img.alt = "New";

      const result = live.refresh({
        mutations: [
          { type: "attributes", target: img, attributeName: "alt" },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      const link = [...result.nodes.values()].find(
        (n) => n.a11y.role === "link",
      );
      expect(link?.a11y.name).toBe("New");
    });
  });

  // The id a referrer points at often sits on a plain wrapper several levels
  // above the text that actually changed. That wrapper is neither the text's
  // direct parent nor a name-from-content host, so nothing seeds it into the
  // dirty set — the referrer has to be found by walking up from the change.
  it("refreshes an aria-labelledby referrer when nested wrapper text changes", () => {
    document.body.innerHTML = `
      <main id="app">
        <div id="lbl"><span id="s">Old</span></div>
        <button aria-labelledby="lbl"></button>
      </main>
    `;
    const root = document.getElementById("app")!;
    const live = new LiveTreeExtractor(root, { mode: "a11y" });

    const text = document.getElementById("s")!.firstChild!;
    text.textContent = "New";

    const result = live.refresh({
      mutations: [
        { type: "characterData", target: text },
      ] as unknown as MutationRecord[],
    });
    const expected = extractA11yTree(root);

    expect(result.nodes).toEqual(expected.nodes);
    const names = [...result.nodes.values()].map((n) => n.a11y.name);
    expect(names).toContain("New");
    expect(names).not.toContain("Old");
  });

  it("refreshes an aria-labelledby referrer when nested wrapper text is replaced", () => {
    document.body.innerHTML = `
      <main id="app">
        <div id="lbl"><span id="s">Old</span></div>
        <button aria-labelledby="lbl"></button>
      </main>
    `;
    const root = document.getElementById("app")!;
    const live = new LiveTreeExtractor(root, { mode: "a11y" });

    // textContent= is a childList mutation, not characterData.
    const s = document.getElementById("s")!;
    s.textContent = "New";

    const result = live.refresh({
      mutations: [
        { type: "childList", target: s, addedNodes: [], removedNodes: [] },
      ] as unknown as MutationRecord[],
    });
    const expected = extractA11yTree(root);

    expect(result.nodes).toEqual(expected.nodes);
    const names = [...result.nodes.values()].map((n) => n.a11y.name);
    expect(names).toContain("New");
    expect(names).not.toContain("Old");
  });

  it("does not resurrect a node removed later in the same batch", () => {
    document.body.innerHTML = `
      <main id="app">
        <div id="p"><span id="e">Gone</span></div>
      </main>
    `;
    const root = document.getElementById("app")!;
    const live = new LiveTreeExtractor(root, { mode: "dom" });

    const p = document.getElementById("p")!;
    const e = document.getElementById("e")!;

    // One batch: `e` is mutated (entering the dirty set), then detached. Its
    // subtree must stay deleted — re-extracting a detached element succeeds,
    // because getComputedStyle reports nothing hidden for it.
    e.setAttribute("class", "x");
    p.removeChild(e);

    const result = live.refresh({
      mutations: [
        { type: "attributes", target: e, attributeName: "class" },
        { type: "childList", target: p, addedNodes: [], removedNodes: [e] },
      ] as unknown as MutationRecord[],
    });
    const expected = extractDomTree(root);

    expect(result.nodes.size).toBe(expected.nodes.size);
    expect(result.nodes).toEqual(expected.nodes);
    expect(
      [...result.nodes.values()].some((n) => n.dom?.textContent === "Gone"),
    ).toBe(false);
  });

  describe("extraction scope", () => {
    /**
     * A synthetic attribute change. The scope logic under test lives in
     * `refresh`, so drive it directly rather than through DomObserver's
     * debounce — and for an out-of-root overlay the primary observer would
     * never deliver the record anyway.
     */
    const attrChange = (
      target: Element,
      attributeName: string,
    ): TreeChange => ({
      mutations: [
        {
          type: "attributes",
          target,
          attributeName,
        } as unknown as MutationRecord,
      ],
    });

    const firstNodeWithTag = (result: ExtractionResult, tag: string) =>
      [...result.nodes.values()].find((n) => n.dom?.tagName === tag);

    /**
     * jsdom has no `showModal()` and never matches `:modal`, so open `dialog`
     * as a browser modal by answering `:modal` for it alone.
     */
    const fakeShowModal = (dialog: Element) => {
      const matches = Element.prototype.matches;
      vi.spyOn(Element.prototype, "matches").mockImplementation(function (
        this: Element,
        selector: string,
      ) {
        return selector === ":modal"
          ? this === dialog
          : matches.call(this, selector);
      });
      dialog.setAttribute("open", "");
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("re-scopes to a modal when a <dialog> is opened with showModal() in place", () => {
      document.body.innerHTML = `
        <main id="app">
          <p>Background</p>
          <dialog id="dlg"><button>Confirm</button></dialog>
        </main>
      `;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      const dlg = document.getElementById("dlg")!;
      fakeShowModal(dlg);

      const result = live.refresh(attrChange(dlg, "open"));
      const expected = extractA11yTree(root);

      // Scoping is EXCLUSIVE to the modal: content behind it is inert to AT.
      expect(result.rootId).toBe(expected.rootId);
      expect(result.nodes).toEqual(expected.nodes);
      const names = [...result.nodes.values()].map((n) => n.a11y.name);
      expect(names).not.toContain("Background");
    });

    it("restores the surrounding tree when the modal <dialog> closes in place", () => {
      document.body.innerHTML = `
        <main id="app">
          <p>Background</p>
          <dialog id="dlg"><button>Confirm</button></dialog>
        </main>
      `;
      const dlg = document.getElementById("dlg")!;
      fakeShowModal(dlg);
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      vi.restoreAllMocks();
      dlg.removeAttribute("open");

      const result = live.refresh(attrChange(dlg, "open"));
      const expected = extractA11yTree(root);

      // Without a scope re-check the tree stays rooted at the closed dialog
      // and the rest of the page never comes back.
      expect(result.rootId).toBe(expected.rootId);
      expect(result.nodes).toEqual(expected.nodes);
      expect(
        [...result.nodes.values()].some(
          (n) => n.dom?.textContent === "Background",
        ),
      ).toBe(true);
    });

    // Through DomObserver this time: the dialog is outside the root, so the
    // question is whether anything delivers its opening and closing at all.
    it("re-scopes when a <dialog> mounted beside the root opens, and back when it closes", async () => {
      document.body.innerHTML = `
        <main id="app"><p>Background</p></main>
        <dialog id="dlg"><button>Confirm</button></dialog>
      `;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      let result = live.extract();
      const observer = new DomObserver(
        root,
        (change) => {
          result = live.refresh(change);
        },
        50,
      );
      observer.start();

      try {
        const dlg = document.getElementById("dlg")!;
        fakeShowModal(dlg);
        await vi.advanceTimersByTimeAsync(100);

        let expected = extractA11yTree(root);
        expect(result.rootId).toBe(expected.rootId);
        expect(result.nodes).toEqual(expected.nodes);
        expect(
          [...result.nodes.values()].map((n) => n.a11y.name),
        ).not.toContain("Background");

        vi.restoreAllMocks();
        dlg.removeAttribute("open");
        await vi.advanceTimersByTimeAsync(100);

        expected = extractA11yTree(root);
        expect(result.rootId).toBe(expected.rootId);
        expect(result.nodes).toEqual(expected.nodes);
        expect(
          [...result.nodes.values()].some(
            (n) => n.dom?.textContent === "Background",
          ),
        ).toBe(true);
      } finally {
        observer.stop();
      }
    });

    it("un-pivots when an out-of-root overlay loses its overlay role", () => {
      // The overlay sits inside a portal wrapper rather than directly under
      // <body>: a direct child would make the `role` name-host climb add <body>
      // (the effective root) to the dirty set, tripping the existing
      // "effective root dirty alongside others" guard and masking the scope bug.
      document.body.innerHTML = `
        <main id="app"><p>Background</p></main>
        <div id="portal">
          <div id="menu" role="menu"><button>Item</button></div>
        </div>
      `;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      // The portal overlay pivots extraction to <body> so it joins the tree.
      const menu = document.getElementById("menu")!;
      menu.removeAttribute("role");

      const result = live.refresh(attrChange(menu, "role"));
      const expected = extractA11yTree(root);

      expect(result.rootId).toBe(expected.rootId);
      expect(result.nodes).toEqual(expected.nodes);
    });

    it("un-pivots when an out-of-root overlay becomes aria-hidden", () => {
      // An overlay AT cannot reach is no reason to widen, so a portal that
      // gains aria-hidden (a drawer closing without unmounting) must hand the
      // scope back to the root rather than leave the whole page in the view.
      document.body.innerHTML = `
        <main id="app"><p>Background</p></main>
        <div id="portal">
          <div id="menu" role="menu"><button>Item</button></div>
        </div>
      `;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      const menu = document.getElementById("menu")!;
      menu.setAttribute("aria-hidden", "true");

      const result = live.refresh(attrChange(menu, "aria-hidden"));
      const expected = extractA11yTree(root);

      expect(result.rootId).toBe(expected.rootId);
      expect(result.nodes).toEqual(expected.nodes);
    });

    it("keeps repositioning an open overlay incremental", () => {
      document.body.innerHTML = `
        <main id="app"><p>Background</p></main>
        <div id="menu" role="menu"><button>Item</button></div>
      `;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "dom" });

      const before = live.extract();
      const backgroundBefore = firstNodeWithTag(before, "p");
      expect(backgroundBefore).toBeDefined();

      // Floating-UI-style reposition: inline style churn on the open menu.
      // The scope is unchanged, so this must NOT trigger a full re-extract.
      const menu = document.getElementById("menu")!;
      menu.setAttribute("style", "transform: translate(10px, 0)");
      const after = live.refresh(attrChange(menu, "style"));

      // A full extraction rebuilds every node object; an incremental splice
      // leaves untouched nodes referentially identical.
      expect(firstNodeWithTag(after, "p")).toBe(backgroundBefore);
    });
  });

  describe("aria-describedby targets stay in sync", () => {
    // A description target is an ordinary node, so a change inside it splices
    // like any other, and its referrer's description is re-read. After each
    // refresh the live tree must equal a full extraction.
    const helpNode = (result: ExtractionResult) =>
      [...result.nodes.values()].find((n) => n.dom?.attributes?.id === "help");
    const descriptionOf = (result: ExtractionResult) =>
      [...result.nodes.values()].find((n) => n.a11y.role === "textbox")?.a11y
        .description;

    const childListOn = (target: Element): TreeChange => ({
      mutations: [
        {
          type: "childList",
          target,
          addedNodes: [],
          removedNodes: [],
        } as unknown as MutationRecord,
      ],
    });
    const attributeOn = (target: Element, name: string): TreeChange => ({
      mutations: [
        {
          type: "attributes",
          target,
          attributeName: name,
        } as unknown as MutationRecord,
      ],
    });
    const mount = () => {
      document.body.innerHTML = `
        <main id="app">
          <input id="f" aria-label="Password" aria-describedby="help" />
          <div id="help"><span>Must be 8+ chars.</span></div>
        </main>
      `;
      const root = document.getElementById("app")!;
      return { root, live: new LiveTreeExtractor(root, { mode: "dom" }) };
    };

    it("keeps the target, and its referrer's description, as its text changes", () => {
      const { root, live } = mount();
      expect(helpNode(live.extract())).toBeDefined();

      const span = document.querySelector("#help span")!;
      span.textContent = "Must be 12+ chars.";
      const after = live.refresh(childListOn(span));

      expect(helpNode(after)).toBeDefined();
      expect(descriptionOf(after)).toBe("Must be 12+ chars.");
      expect(after.nodes).toEqual(extractDomTree(root).nodes);
    });

    it("keeps the target as a control appears in it and goes away again", () => {
      const { root, live } = mount();
      live.extract();

      const span = document.querySelector("#help span")!;
      const link = document.createElement("a");
      link.setAttribute("href", "/x");
      link.textContent = "Full rules";
      span.append(link);
      const added = live.refresh(childListOn(span));
      expect(helpNode(added)).toBeDefined();
      expect(added.nodes).toEqual(extractDomTree(root).nodes);

      link.remove();
      const removed = live.refresh(childListOn(span));
      expect(helpNode(removed)).toBeDefined();
      expect(removed.nodes).toEqual(extractDomTree(root).nodes);
    });

    it("keeps the target when a reference to it is added and removed", () => {
      document.body.innerHTML = `
        <main id="app">
          <input id="f" aria-label="Password" />
          <div id="help"><span>Must be 8+ chars.</span></div>
        </main>
      `;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "dom" });
      expect(helpNode(live.extract())).toBeDefined();

      const input = document.getElementById("f")!;
      input.setAttribute("aria-describedby", "help");
      const added = live.refresh(attributeOn(input, "aria-describedby"));
      expect(helpNode(added)).toBeDefined();
      expect(descriptionOf(added)).toBe("Must be 8+ chars.");
      expect(added.nodes).toEqual(extractDomTree(root).nodes);

      input.removeAttribute("aria-describedby");
      const removed = live.refresh(attributeOn(input, "aria-describedby"));
      expect(helpNode(removed)).toBeDefined();
      expect(removed.nodes).toEqual(extractDomTree(root).nodes);
    });

    it("drops the target once it is hidden, and keeps describing from it", () => {
      const { root, live } = mount();
      live.extract();

      const help = document.getElementById("help")!;
      help.setAttribute("hidden", "");
      const hidden = live.refresh(attributeOn(help, "hidden"));
      expect(helpNode(hidden)).toBeUndefined();
      expect(descriptionOf(hidden)).toBe("Must be 8+ chars.");
      expect(hidden.nodes).toEqual(extractDomTree(root).nodes);

      help.removeAttribute("hidden");
      const shown = live.refresh(attributeOn(help, "hidden"));
      expect(helpNode(shown)).toBeDefined();
      expect(shown.nodes).toEqual(extractDomTree(root).nodes);
    });
  });

  describe("a <form> whose control shadows a method the splice calls", () => {
    // `<form>` has [LegacyOverrideBuiltIns]: `<input name="getAttribute">` makes
    // `form.getAttribute` that input, so calling it throws. The splice calls a
    // dozen such members on every dirty element and ancestor it reaches, and a
    // throw escaped `refresh()` — the caller kept a stale tree, and every later
    // refresh touching the form threw again. A full extraction survives the
    // same form (its per-element boundary skips it), and a splice exists only
    // to reach that same tree faster.
    afterEach(() => {
      vi.restoreAllMocks();
    });

    /** The records a MutationObserver on `root` gets for `mutate`. */
    const observe = (root: Element, mutate: () => void): TreeChange => {
      const observer = new MutationObserver(() => {});
      observer.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      mutate();
      const mutations = observer.takeRecords();
      observer.disconnect();
      return { mutations };
    };

    const buttonName = (result: ExtractionResult) =>
      [...result.nodes.values()].find((n) => n.a11y.role === "button")?.a11y
        .name;

    it.each([
      [
        "getAttribute",
        "expandDependencies reads each dirty ancestor's id",
        clobber,
      ],
    ])(
      "keeps the tree right when the form's %s is shadowed (%s)",
      (prop, _how, shadowProp) => {
        document.body.innerHTML = `
          <main id="app">
            <h1 id="title">Title</h1>
            <form aria-label="Signup">
              <input name="${prop}" aria-label="Field" />
              <span id="lbl">Old</span>
            </form>
            <button aria-labelledby="lbl">x</button>
          </main>
        `;
        const root = document.getElementById("app")!;
        const form = root.querySelector("form")!;
        shadowProp(form, prop);
        const live = new LiveTreeExtractor(root, { mode: "a11y" });

        const change = observe(root, () => {
          form.setAttribute("class", "touched");
          document.getElementById("lbl")!.firstChild!.nodeValue = "New";
          document.getElementById("title")!.setAttribute("class", "touched");
        });
        const result = live.refresh(change);

        expect(buttonName(result)).toBe("New");
        expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      },
    );

    it.each([
      ["querySelectorAll", "scans the added form for references", clobber],
      ["getAttribute", "indexes the references the added form makes", clobber],
      ["ownerDocument", "resolves the added form's aria-labelledby", shadow],
    ])(
      "keeps the tree right when an added form's %s is shadowed (the splice %s)",
      (prop, _how, shadowProp) => {
        document.body.innerHTML = `
          <main id="app"><h1 id="title">Title</h1><div id="slot"></div></main>
        `;
        const root = document.getElementById("app")!;
        const live = new LiveTreeExtractor(root, { mode: "a11y" });

        const form = document.createElement("form");
        form.setAttribute("aria-labelledby", "title");
        form.innerHTML = `<input name="${prop}" aria-label="Field" />`;
        shadowProp(form, prop);
        const change = observe(root, () => {
          document.getElementById("slot")!.append(form);
        });
        const result = live.refresh(change);

        expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      },
    );

    it("refreshes a field described from inside an added form whose nodeType is shadowed", () => {
      // `form.nodeType` reads as the control, not 1, so the splice took the
      // added form for no element at all and never collected the ids inside
      // it: the field it describes kept the description it had before.
      // (jsdom's own selector engine cannot read such a form either, so here
      // the splice then falls back to a full extraction; Chromium splices it.)
      document.body.innerHTML = `
        <main id="app">
          <input aria-label="Email" aria-describedby="hint" />
          <div id="slot"></div>
        </main>
      `;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      const form = document.createElement("form");
      form.innerHTML = `<input type="hidden" name="nodeType" /><span id="hint">Use a work email</span>`;
      shadow(form, "nodeType");
      const result = live.refresh(
        observe(root, () => {
          document.getElementById("slot")!.append(form);
        }),
      );

      const email = [...result.nodes.values()].find(
        (n) => n.a11y.name === "Email",
      );
      expect(email?.a11y.description).toBe("Use a work email");
    });

    // These two the splice reads through the prototype, so a form that
    // shadows them costs it nothing: the tree comes out right, incrementally.
    it("splices without falling back when a dirty form's contains is shadowed", () => {
      // collapseToOutermost asks each dirty element whether it holds another.
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      document.body.innerHTML = `
        <main id="app">
          <h1 id="title">Title</h1>
          <form aria-label="Signup">
            <input name="contains" aria-label="Field" />
            <span id="lbl">Old</span>
          </form>
          <button aria-labelledby="lbl">x</button>
        </main>
      `;
      const root = document.getElementById("app")!;
      const form = root.querySelector("form")!;
      clobber(form, "contains");
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      const change = observe(root, () => {
        form.setAttribute("class", "touched");
        document.getElementById("lbl")!.firstChild!.nodeValue = "New";
        document.getElementById("title")!.setAttribute("class", "touched");
      });
      const result = live.refresh(change);

      expect(buttonName(result)).toBe("New");
      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      expect(warn).not.toHaveBeenCalled();
    });

    it("splices without falling back when a form whose hasAttribute is shadowed changes role", () => {
      // A role change asks the element whether it owns items elsewhere
      // through aria-owns, which would need a full extraction.
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      document.body.innerHTML = `
        <main id="app">
          <form aria-label="Find">
            <input name="hasAttribute" aria-label="Query" />
          </form>
        </main>
      `;
      const root = document.getElementById("app")!;
      const form = root.querySelector("form")!;
      clobber(form, "hasAttribute");
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      const change = observe(root, () => {
        form.setAttribute("role", "search");
      });
      const result = live.refresh(change);

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      expect(warn).not.toHaveBeenCalled();
    });

    it("splices without falling back when a restyled form's matches is shadowed", () => {
      // A class change can hide or show an image map's image, so the splice
      // asks the restyled element whether it is such an image.
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      document.body.innerHTML = `
        <main id="app">
          <form aria-label="Signup">
            <input name="matches" aria-label="Field" />
          </form>
        </main>
      `;
      const root = document.getElementById("app")!;
      const form = root.querySelector("form")!;
      clobber(form, "matches");
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      const change = observe(root, () => {
        form.setAttribute("class", "touched");
      });
      const result = live.refresh(change);

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      expect(warn).not.toHaveBeenCalled();
    });

    it("splices without falling back when an added form's matches is shadowed", () => {
      // Each added element is asked whether it is an overlay, then whether it
      // is an image map's image.
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      document.body.innerHTML = `
        <main id="app"><h1 id="title">Title</h1><div id="slot"></div></main>
      `;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      const form = document.createElement("form");
      form.setAttribute("aria-labelledby", "title");
      form.innerHTML = `<input name="matches" aria-label="Field" />`;
      clobber(form, "matches");
      const change = observe(root, () => {
        document.getElementById("slot")!.append(form);
      });
      const result = live.refresh(change);

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      expect(warn).not.toHaveBeenCalled();
    });

    it("warns outside production that it fell back to a full extraction", () => {
      // The fallback is silent in its output by design, so a bug that made the
      // splice throw on ordinary pages would pass every equality test here and
      // only cost speed. The warning is what keeps that visible.
      // jsdom's own selector engine cannot read a form whose `nodeType` is
      // shadowed, so adding one makes the splice throw.
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      document.body.innerHTML = `<main id="app"><div id="slot"></div></main>`;
      const root = document.getElementById("app")!;
      const live = new LiveTreeExtractor(root, { mode: "a11y" });
      const form = document.createElement("form");
      form.innerHTML = `<input type="hidden" name="nodeType" /><span>New</span>`;
      shadow(form, "nodeType");
      warn.mockClear();

      live.refresh(
        observe(root, () => {
          document.getElementById("slot")!.append(form);
        }),
      );

      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("fell back to a full extraction"),
        expect.anything(),
      );
    });
  });

  describe("a <form> whose control shadows parentElement", () => {
    // `<form>` is the one HTML element with [LegacyOverrideBuiltIns]: in a real
    // browser `form.parentElement` is the `<input name="parentElement">` inside
    // it, whose own parent is the form again. A climb that reads it plainly
    // cycles between the two forever, freezing the page. Forced, because
    // jsdom's named-property override is not guaranteed.
    function clobberParentElement(): HTMLFormElement {
      const form = document.querySelector("form")!;
      Object.defineProperty(form, "parentElement", {
        configurable: true,
        get: () => form.querySelector('[name="parentElement"]'),
      });
      return form;
    }

    async function refreshAfter(
      html: string,
      mutate: (form: HTMLFormElement) => void,
      mode: "a11y" | "dom" = "a11y",
    ) {
      document.body.innerHTML = html;
      const form = clobberParentElement();
      const live = new LiveTreeExtractor(document.body, { mode });
      let lastChange: TreeChange | undefined;
      const observer = new DomObserver(
        document.body,
        (change) => {
          lastChange = change;
        },
        50,
      );
      observer.start();
      mutate(form);
      await vi.advanceTimersByTimeAsync(100);
      observer.stop();
      expect(lastChange?.full).toBeFalsy(); // the incremental path, not a rebuild
      const result = live.refresh(lastChange);
      const clean =
        mode === "a11y"
          ? extractA11yTree(document.body)
          : extractDomTree(document.body);
      return { result, clean };
    }
    const names = (tree: ExtractionResult) =>
      [...tree.nodes.values()].map((n) => n.a11y.name);

    it.each(["a11y", "dom"] as const)(
      "refreshes when text inside the form changes (%s)",
      async (mode) => {
        const { result, clean } = await refreshAfter(
          `<main><form aria-label="Search"><input name="parentElement" aria-label="Query"><button>Old</button></form></main>`,
          () => {
            document.querySelector("button")!.firstChild!.textContent = "New";
          },
          mode,
        );
        expect(names(result)).toContain("New");
        expect(result.nodes).toEqual(clean.nodes);
      },
    );

    it("refreshes when the form's own role changes", async () => {
      const { result, clean } = await refreshAfter(
        `<main><form aria-label="Search"><input name="parentElement" aria-label="Query"></form></main>`,
        (form) => form.setAttribute("role", "search"),
      );
      expect([...result.nodes.values()].map((n) => n.a11y.role)).toContain(
        "search",
      );
      expect(result.nodes).toEqual(clean.nodes);
    });

    it("refreshes an editor's value, and keeps a link live, inside the form", async () => {
      const { result, clean } = await refreshAfter(
        `<main><form aria-label="Compose">
          <input name="parentElement" aria-label="Subject">
          <div contenteditable="true" role="textbox" aria-label="Body"><p>Old</p></div>
          <a href="/help">Help</a>
        </form></main>`,
        () => {
          document.querySelector("p")!.firstChild!.textContent = "New";
        },
      );
      const node = (name: string) =>
        [...result.nodes.values()].find((n) => n.a11y.name === name);
      expect(node("Body")?.a11y.value).toBe("New");
      expect(node("Help")?.interaction?.actions).toContain("click");
      expect(result.nodes).toEqual(clean.nodes);
    });
  });

  // `<input name="tagName">` makes `form.tagName` that input, and
  // `.toLowerCase()` on it throws. Every change inside or on the form climbs
  // through it reading tags, so the splice threw. The splice fallback (see "a
  // method the splice calls" above) keeps the tree right when that happens,
  // but at a full extraction's cost on every change near the form — and the
  // tag is a read the splice can make safely, so these must splice without
  // falling back. (Forced: jsdom doesn't shadow a form's own members.)
  describe("a <form> whose control shadows tagName", () => {
    let warn: MockInstance<typeof console.warn>;

    beforeEach(() => {
      // The full walk warns about the form it skips; the fallback would too.
      warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    /**
     * The refresh spliced: it never had to fall back to a full extraction.
     * Checked by hand rather than with `not.toHaveBeenCalledWith`, whose
     * failure message prints every call — and the walk's own warning passes
     * the shadowed form, which the printer then reads `tagName` on and throws.
     */
    const expectSpliced = (): void => {
      const fellBack = warn.mock.calls.some(([message]) =>
        String(message).includes("fell back to a full extraction"),
      );
      expect(fellBack, "the refresh fell back to a full extraction").toBe(
        false,
      );
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    function page(control = `<input name="tagName" aria-label="Tag" />`) {
      document.body.innerHTML = `
        <main id="app">
          <h1 id="title">Orders</h1>
          <form aria-label="Search">
            ${control}
            <span id="hint">Old hint</span>
          </form>
        </main>
      `;
      return {
        root: document.getElementById("app")!,
        form: document.querySelector("form")!,
        hint: document.getElementById("hint")!,
        title: document.getElementById("title")!,
      };
    }

    it("keeps updating when text inside the form changes", () => {
      const { root, form, hint, title } = page();
      shadow(form, "tagName");
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      // One batch, as the observer delivers it: the form's text, and the
      // heading's beside it. Losing the batch loses the heading's change too.
      const hintText = hint.firstChild!;
      const titleText = title.firstChild!;
      hintText.textContent = "New hint";
      titleText.textContent = "Open orders";
      const result = live.refresh({
        mutations: [
          { type: "characterData", target: hintText },
          { type: "characterData", target: titleText },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      expectSpliced();
      const names = [...result.nodes.values()].map((n) => n.a11y.name);
      expect(names).toContain("Open orders");
    });

    it("keeps updating when an attribute inside the form changes", () => {
      const { root, form, hint } = page();
      shadow(form, "tagName");
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      hint.setAttribute("title", "More");
      const result = live.refresh({
        mutations: [
          { type: "attributes", target: hint, attributeName: "title" },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      expectSpliced();
    });

    it("keeps updating when an attribute on the form itself changes", () => {
      const { root, form } = page();
      shadow(form, "tagName");
      const live = new LiveTreeExtractor(root, { mode: "dom" });

      form.setAttribute("class", "busy");
      const result = live.refresh({
        mutations: [
          { type: "attributes", target: form, attributeName: "class" },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractDomTree(root).nodes);
      expectSpliced();
    });

    it("keeps updating when content inside the form is replaced", () => {
      const { root, form, hint } = page();
      shadow(form, "tagName");
      const live = new LiveTreeExtractor(root, { mode: "a11y" });

      // `textContent =` swaps the text node: a childList change, not text.
      hint.textContent = "New hint";
      const result = live.refresh({
        mutations: [
          { type: "childList", target: hint, addedNodes: [], removedNodes: [] },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractA11yTree(root).nodes);
      expectSpliced();
    });

    it("keeps the form, as a fresh extraction does, when the control arrives later", () => {
      const { root, form } = page("");
      const live = new LiveTreeExtractor(root, { mode: "dom" });
      const before = [...live.extract().nodes.values()].map((n) => n.a11y.name);
      expect(before).toContain("Search");

      const control = document.createElement("input");
      control.name = "tagName";
      form.prepend(control);
      shadow(form, "tagName");
      const result = live.refresh({
        mutations: [
          {
            type: "childList",
            target: form,
            addedNodes: [control],
            removedNodes: [],
          },
        ] as unknown as MutationRecord[],
      });

      expect(result.nodes).toEqual(extractDomTree(root).nodes);
      expectSpliced();
      const after = [...result.nodes.values()].map((n) => n.a11y.name);
      expect(after).toContain("Search");
      expect(after).toContain("Orders");
    });
  });
});

// A control the user adjusts lends its value to the name around it (AccName
// 2C), so a change to that value renames an element the change never
// touched: the checkbox its label labels, the heading it sits in, a button
// labelled by it. A refresh must equal a clean read.
describe("LiveTreeExtractor: a value read into another name", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    resetIdCounter();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Refresh after `act`, checking the result against a clean read. */
  async function refreshAfter(
    html: string,
    act: () => void,
    redactInput = false,
  ): Promise<(role: string) => string | undefined> {
    document.body.innerHTML = html;
    const live = new LiveTreeExtractor(document.body, {
      mode: "a11y",
      redactInput,
    });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();
    act();
    await vi.advanceTimersByTimeAsync(100);
    const result = live.refresh(lastChange);
    observer.stop();
    expect(lastChange).toBeDefined();
    expect(result.nodes).toEqual(
      extractA11yTree(document.body, { redactInput }).nodes,
    );
    return (role) =>
      [...result.nodes.values()].find((n) => n.a11y.role === role)?.a11y.name;
  }

  const type = (selector: string, value: string) => () => {
    const field = document.querySelector(selector) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };

  it("renames the control a label labels when a field in it is typed into", async () => {
    const nameOf = await refreshAfter(
      `<main><label><input type="checkbox"> Flash the screen <input id="n" value="3" aria-label="times"> times</label></main>`,
      type("#n", "7"),
    );
    expect(nameOf("checkbox")).toBe("Flash the screen 7 times");
  });

  it("renames the heading a typed field sits in", async () => {
    const nameOf = await refreshAfter(
      `<main><h2>Items: <input id="n" value="12"></h2></main>`,
      type("#n", "13"),
    );
    expect(nameOf("heading")).toBe("Items: 13");
  });

  it("renames a button labelled by a typed field", async () => {
    const nameOf = await refreshAfter(
      `<main><input id="i" value="hi"><button aria-labelledby="i">b</button></main>`,
      type("#i", "hello"),
    );
    expect(nameOf("button")).toBe("hello");
  });

  it("renames a heading when script chooses another option, no event fired", async () => {
    // Nothing reports the choice: it shows once anything else refreshes.
    const nameOf = await refreshAfter(
      `<main><h2>Sort by <select><option value="n">Name</option><option value="d">Date</option></select></h2><p>x</p></main>`,
      () => {
        (document.querySelector("select") as HTMLSelectElement).value = "d";
        document.querySelector("p")!.textContent = "y";
      },
    );
    expect(nameOf("heading")).toBe("Sort by Date");
  });

  it("reads a spinbutton's implicit 0 once its aria-valuenow is removed", async () => {
    const nameOf = await refreshAfter(
      `<main><label><input type="checkbox"> Repeat <div id="sp" role="spinbutton" tabindex="0" aria-label="n" aria-valuenow="3"></div> times</label></main>`,
      () => document.querySelector("#sp")!.removeAttribute("aria-valuenow"),
    );
    expect(nameOf("checkbox")).toBe("Repeat 0 times");
  });

  it("renames a heading when its chosen option is relabelled", async () => {
    const nameOf = await refreshAfter(
      `<main><h2>Sort by <select><option>Name</option><option selected>Date</option></select></h2></main>`,
      () => {
        document.querySelectorAll("option")[1]!.firstChild!.nodeValue =
          "Newest";
      },
    );
    expect(nameOf("heading")).toBe("Sort by Newest");
  });

  it("renames a heading when an ARIA listbox's choice moves", async () => {
    const nameOf = await refreshAfter(
      `<main><h2>Pick <ul role="listbox"><li role="option" aria-selected="true">One</li><li role="option">Two</li></ul></h2></main>`,
      () => {
        const [one, two] = document.querySelectorAll("li");
        one!.setAttribute("aria-selected", "false");
        two!.setAttribute("aria-selected", "true");
      },
    );
    expect(nameOf("heading")).toBe("Pick Two");
  });

  it("renames a heading when a choice moves among options its listbox owns", async () => {
    // The options sit outside the heading: only `aria-owns` ties them to it.
    const nameOf = await refreshAfter(
      `<main><h2>Pick <div role="listbox" tabindex="0" aria-owns="a b"></div></h2><div role="option" id="a" aria-selected="true">One</div><div role="option" id="b">Two</div></main>`,
      () => {
        document.getElementById("a")!.setAttribute("aria-selected", "false");
        document.getElementById("b")!.setAttribute("aria-selected", "true");
      },
    );
    expect(nameOf("heading")).toBe("Pick Two");
  });

  it("withholds a name in strict mode once script gives its select a choice, no event fired", async () => {
    // Strict mode never records a chosen option's `selected`, so the refresh
    // has to remember it: the heading reads `[redacted]` only once the select
    // holds a choice.
    document.body.innerHTML = `<main><h2>Sort by <select><option>Name</option><option>Date</option></select></h2><p>x</p></main>`;
    const select = document.querySelector("select") as HTMLSelectElement;
    select.selectedIndex = -1;
    const live = new LiveTreeExtractor(document.body, {
      mode: "a11y",
      redactInput: true,
    });
    const heading = (result: ExtractionResult) =>
      [...result.nodes.values()].find((n) => n.a11y.role === "heading")?.a11y
        .name;
    expect(heading(live.refresh())).toBe("Sort by");
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();
    select.selectedIndex = 1;
    document.querySelector("p")!.textContent = "y";
    await vi.advanceTimersByTimeAsync(100);
    const result = live.refresh(lastChange);
    observer.stop();
    expect(result.nodes).toEqual(
      extractA11yTree(document.body, { redactInput: true }).nodes,
    );
    expect(heading(result)).toBe("[redacted]");
  });

  it("withholds the renamed control's name in strict mode", async () => {
    const nameOf = await refreshAfter(
      `<main><label><input type="checkbox"> Flash the screen <input id="n" aria-label="times"> times</label></main>`,
      type("#n", "7"),
      true,
    );
    expect(nameOf("checkbox")).toBe("[redacted]");
  });

  // A reference reads its control target's label, title and placeholder, and
  // an empty field lends its name to the name it sits in: each is markup
  // outside the element whose name it reaches.
  const relabel = (selector: string) => () => {
    const text = document.querySelector(selector)!.firstChild!;
    text.nodeValue = "New";
  };
  const reattribute = (selector: string, attr: string) => () => {
    document.querySelector(selector)!.setAttribute(attr, "New");
  };

  it("renames a button labelled by a control whose <label for> changes", async () => {
    const nameOf = await refreshAfter(
      `<main><label for="c" id="l">Old</label><input type="checkbox" id="c"><button aria-labelledby="c">x</button></main>`,
      relabel("#l"),
    );
    expect(nameOf("button")).toBe("New");
  });

  it("renames it when the change is inside the <label for>", async () => {
    const nameOf = await refreshAfter(
      `<main><label for="c"><span id="s">Old</span></label><input type="checkbox" id="c"><button aria-labelledby="c">x</button></main>`,
      relabel("#s"),
    );
    expect(nameOf("button")).toBe("New");
  });

  it("renames it when the label wraps the control", async () => {
    const nameOf = await refreshAfter(
      `<main><label id="l">Old <input type="checkbox" id="c"></label><button aria-labelledby="c">x</button></main>`,
      relabel("#l"),
    );
    expect(nameOf("button")).toBe("New");
  });

  it("renames a button labelled by a field whose placeholder changes", async () => {
    const nameOf = await refreshAfter(
      `<main><input id="c" placeholder="Old"><button aria-labelledby="c">x</button></main>`,
      reattribute("#c", "placeholder"),
    );
    expect(nameOf("button")).toBe("New");
  });

  it("renames a button labelled by an element whose title changes", async () => {
    const nameOf = await refreshAfter(
      `<main><span id="c" title="Old"></span><button aria-labelledby="c">x</button></main>`,
      reattribute("#c", "title"),
    );
    expect(nameOf("button")).toBe("New");
  });

  it("renames the heading an empty field sits in when its placeholder changes", async () => {
    const nameOf = await refreshAfter(
      `<main><h2>Save <input id="c" placeholder="Old"> now</h2></main>`,
      reattribute("#c", "placeholder"),
    );
    expect(nameOf("heading")).toBe("Save New now");
  });

  it("renames the heading an empty field sits in when the field's label changes", async () => {
    const nameOf = await refreshAfter(
      `<main><label for="c"><span id="s">Old</span></label><h2>Save <textarea id="c"></textarea> now</h2></main>`,
      relabel("#s"),
    );
    expect(nameOf("heading")).toBe("Save New now");
  });

  it("renames the heading when an empty field is typed into", async () => {
    const nameOf = await refreshAfter(
      `<main><h2>Save <input id="c" placeholder="Draft"> now</h2></main>`,
      type("#c", "typed"),
    );
    expect(nameOf("heading")).toBe("Save typed now");
  });
});
