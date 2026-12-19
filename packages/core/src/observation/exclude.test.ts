/**
 * `exclude` on a live tree: `LiveTreeExtractor` leaves the same things out of
 * every refresh that a whole read does, and `DomObserver` stays quiet about
 * what changes inside them.
 */

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import {
  DomObserver,
  extractA11yTree,
  extractDomTree,
  LiveTreeExtractor,
} from "../index.js";
import type { ExtractionResult, TreeChange } from "../types.js";

const EXCLUDE = ["#dev-overlay"];

/** A page wrapper, with a dev overlay beside it that announces things. */
const PAGE = `
  <div id="app">
    <main><h1>Orders</h1><button id="refresh">Refresh</button></main>
  </div>
  <aside id="dev-overlay">
    <div role="status" id="status">3 queries</div>
    <button id="toggle">Toggle panel</button>
  </aside>
`;

const app = (): Element => document.getElementById("app")!;
const overlay = (): Element => document.getElementById("dev-overlay")!;

/** Every row's role and name, in the map's order. */
const rows = (tree: ExtractionResult): string[] =>
  [...tree.nodes.values()].map((node) =>
    `${node.a11y.role} ${node.a11y.name}`.trim(),
  );

/** jsdom has no `:modal`: answer it for one element. */
function makeModal(selector: string): void {
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (
    this: Element,
    query: string,
  ) {
    return query === ":modal"
      ? matches.call(this, selector)
      : matches.call(this, query);
  });
}

/** Let the mutation records arrive, then the debounce run out. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(100);
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = PAGE;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("LiveTreeExtractor({ exclude })", () => {
  /** A live tree and its observer, and each change the observer reported. */
  function watch(root: Element, exclude: readonly string[] = EXCLUDE) {
    const live = new LiveTreeExtractor(root, { exclude });
    const changes: (TreeChange | undefined)[] = [];
    const observer = new DomObserver(
      root,
      (change) => changes.push(change),
      50,
      undefined,
      undefined,
      live,
    );
    observer.start();
    return {
      live,
      changes,
      /** The tree after everything reported so far, read the live way. */
      refresh(): ExtractionResult {
        let tree = live.extract();
        for (const change of changes.splice(0)) tree = live.refresh(change);
        return tree;
      },
      stop: () => observer.stop(),
    };
  }

  it("does not widen to <body> for an overlay in the list", () => {
    // Read without the list, the status region beside the wrapper widens it.
    expect(rows(new LiveTreeExtractor(app()).extract())).toContain(
      "status 3 queries",
    );

    const tree = new LiveTreeExtractor(app(), { exclude: EXCLUDE }).extract();

    expect(rows(tree).sort()).toEqual([
      "button Refresh",
      "generic",
      "heading Orders",
      "main",
    ]);
    expect(tree.source?.exclude).toEqual([
      { selector: "#dev-overlay", elements: 1 },
    ]);
  });

  it("stays empty for a root in the list when a toast mounts beside it", async () => {
    overlay().remove();
    const watched = watch(app(), ["#app"]);
    expect(watched.live.extract().nodes.size).toBe(0);

    // An overlay that is none of the list's: it widens any root that is read.
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div role="status" id="toast">Saved</div><p>Beside the root</p>`,
    );
    await settle();
    const tree = watched.refresh();

    expect(rows(tree)).toEqual([]);
    expect(tree.source?.exclude).toEqual([{ selector: "#app", elements: 1 }]);
    expect(tree.nodes).toEqual(
      extractA11yTree(app(), { exclude: ["#app"] }).nodes,
    );
    watched.stop();
  });

  it("leaves a match inside the root out of the first read and of every refresh", async () => {
    const watched = watch(document.body);
    const live = watched.live;
    expect(rows(live.extract())).not.toContain("button Toggle panel");

    // A change on what holds the overlay: its region is read again whole.
    document.body.setAttribute("class", "theme-dark");
    await settle();
    const tree = live.refresh(watched.changes.at(-1));

    expect(rows(tree)).not.toContain("button Toggle panel");
    expect(tree.nodes).toEqual(
      extractA11yTree(document.body, { exclude: EXCLUDE }).nodes,
    );
    watched.stop();
  });

  it("splices a change beside what it leaves out", async () => {
    const watched = watch(document.body);
    const extract = vi.spyOn(watched.live, "extract");

    document.getElementById("refresh")!.textContent = "Reload";
    await settle();
    const tree = watched.live.refresh(watched.changes.at(-1));

    expect(extract).not.toHaveBeenCalled();
    expect(rows(tree)).toContain("button Reload");
    expect(tree.nodes).toEqual(
      extractA11yTree(document.body, { exclude: EXCLUDE }).nodes,
    );
    watched.stop();
  });

  it("cuts an overlay that mounts later, and counts it", async () => {
    overlay().remove();
    const watched = watch(document.body);
    expect(watched.live.extract().source?.exclude).toEqual([
      { selector: "#dev-overlay", elements: 0 },
    ]);

    document.body.insertAdjacentHTML(
      "beforeend",
      `<aside id="dev-overlay"><button>Toggle panel</button></aside>`,
    );
    await settle();
    const tree = watched.live.refresh(watched.changes.at(-1));

    expect(rows(tree)).not.toContain("button Toggle panel");
    expect(tree.source?.exclude).toEqual([
      { selector: "#dev-overlay", elements: 1 },
    ]);
    watched.stop();
  });

  it("cuts an element once it begins to match, and shows it once it stops", async () => {
    const watched = watch(document.body, [".devtools"]);
    expect(rows(watched.live.extract())).toContain("button Toggle panel");

    overlay().classList.add("devtools");
    await settle();
    let tree = watched.live.refresh(watched.changes.at(-1));
    expect(rows(tree)).not.toContain("button Toggle panel");
    expect(tree.source?.exclude).toEqual([
      { selector: ".devtools", elements: 1 },
    ]);

    overlay().classList.remove("devtools");
    await settle();
    tree = watched.live.refresh(watched.changes.at(-1));
    expect(rows(tree)).toContain("button Toggle panel");
    expect(tree.source?.exclude).toEqual([
      { selector: ".devtools", elements: 0 },
    ]);
    watched.stop();
  });

  it("cuts an element once a data attribute makes it match, and shows it once it goes", async () => {
    const watched = watch(document.body, ["[data-dev-overlay]"]);
    let tree = watched.live.extract();
    const follow = async (): Promise<ExtractionResult> => {
      await settle();
      for (const change of watched.changes.splice(0)) {
        tree = watched.live.refresh(change);
      }
      return tree;
    };
    expect(rows(tree)).toContain("button Toggle panel");

    overlay().setAttribute("data-dev-overlay", "");
    expect(rows(await follow())).not.toContain("button Toggle panel");
    expect(tree.source?.exclude).toEqual([
      { selector: "[data-dev-overlay]", elements: 1 },
    ]);

    overlay().removeAttribute("data-dev-overlay");
    expect(rows(await follow())).toContain("button Toggle panel");
    watched.stop();
  });

  it("reads the same tree as a whole read through a run of changes", async () => {
    const watched = watch(document.body);

    document.getElementById("status")!.textContent = "4 queries";
    document.querySelector("h1")!.textContent = "Invoices";
    await settle();
    document
      .querySelector("main")!
      .insertAdjacentHTML("beforeend", `<a href="/next">Next page</a>`);
    overlay().insertAdjacentHTML("beforeend", `<input aria-label="Filter">`);
    await settle();

    let tree = watched.live.extract();
    for (const change of watched.changes) tree = watched.live.refresh(change);
    expect(tree).toEqual(extractA11yTree(document.body, { exclude: EXCLUDE }));
    watched.stop();
  });

  it("refuses a string that is not a selector", () => {
    expect(
      () => new LiveTreeExtractor(document.body, { exclude: ["##"] }),
    ).toThrow('Invalid exclude: "##".');
  });

  describe("what the page reads from inside what is left out", () => {
    /** The name of the one node with `role`. */
    const nameOf = (tree: ExtractionResult, role: string): string =>
      [...tree.nodes.values()].find((node) => node.a11y.role === role)!.a11y
        .name;

    it("follows a name taken by reference, with a splice", async () => {
      document
        .getElementById("refresh")!
        .setAttribute("aria-labelledby", "status");
      const watched = watch(document.body);
      expect(nameOf(watched.live.extract(), "button")).toBe("3 queries");

      document.getElementById("status")!.textContent = "4 queries";
      await settle();

      // Reported, and not as a whole read: the button alone is read again.
      expect(watched.changes).toHaveLength(1);
      expect(watched.changes[0]!.full).toBeUndefined();
      const tree = watched.refresh();
      expect(nameOf(tree, "button")).toBe("4 queries");
      expect(tree).toEqual(
        extractA11yTree(document.body, { exclude: EXCLUDE }),
      );
      watched.stop();
    });

    it("follows the name of a heading around a left-out badge", async () => {
      document.querySelector("h1")!.innerHTML =
        `Orders <span class="dev-only">(mock)</span>`;
      const exclude = [".dev-only"];
      const watched = watch(document.body, exclude);
      expect(nameOf(watched.live.extract(), "heading")).toBe("Orders (mock)");

      document.querySelector(".dev-only")!.textContent = "(live)";
      await settle();

      const tree = watched.refresh();
      expect(nameOf(tree, "heading")).toBe("Orders (live)");
      expect(tree).toEqual(extractA11yTree(document.body, { exclude }));
      watched.stop();
    });

    it("follows a control that a label in there names", async () => {
      app().insertAdjacentHTML("beforeend", `<input id="filter">`);
      overlay().insertAdjacentHTML(
        "beforeend",
        `<label for="filter">Filter</label>`,
      );
      const watched = watch(document.body);
      expect(nameOf(watched.live.extract(), "textbox")).toBe("Filter");

      overlay().querySelector("label")!.textContent = "Search";
      await settle();

      const tree = watched.refresh();
      expect(nameOf(tree, "textbox")).toBe("Search");
      expect(tree).toEqual(
        extractA11yTree(document.body, { exclude: EXCLUDE }),
      );
      watched.stop();
    });

    it("says which left-out elements it reads from", () => {
      document.body.insertAdjacentHTML(
        "beforeend",
        `<aside class="chat"><p id="hint">Ask us</p></aside>`,
      );
      const exclude = ["#dev-overlay", ".chat"];
      const live = new LiveTreeExtractor(document.body, { exclude });
      const leftOut = new Set([overlay(), document.querySelector(".chat")!]);
      expect(live.readFrom(leftOut).size).toBe(0);

      document
        .getElementById("refresh")!
        .setAttribute("aria-describedby", "hint");
      expect([...live.readFrom(leftOut)]).toEqual([
        document.querySelector(".chat"),
      ]);
    });
  });

  describe("text previews", () => {
    const preview = (tree: ExtractionResult, id: string): string | undefined =>
      [...tree.nodes.values()].find((node) => node.dom?.attributes.id === id)
        ?.dom?.descendantText;

    beforeEach(() => {
      // A wrapper whose only content is left out: a leaf, once it is cut.
      const wrap = document.createElement("div");
      wrap.id = "wrap";
      const held = overlay();
      held.replaceWith(wrap);
      wrap.append(held);
    });

    it("leaves what is left out from the preview of what holds it", () => {
      const tree = extractDomTree(document.body, { exclude: EXCLUDE });
      expect(preview(tree, "wrap")).toBe("");
      expect(preview(tree, "app")).toBe("OrdersRefresh");
      expect(tree.nodes.get(tree.rootId)!.dom!.descendantText).toBe(
        "OrdersRefresh",
      );
      // Without the list it is the overlay's text.
      expect(preview(extractDomTree(document.body), "wrap")).toBe(
        "3 queries Toggle panel",
      );
    });

    it("keeps it out when a splice renews an ancestor's preview", async () => {
      const watched = watch(document.body);
      document.getElementById("refresh")!.textContent = "Reload";
      await settle();

      const tree = watched.refresh();
      expect(tree.nodes.get(tree.rootId)!.dom!.descendantText).toBe(
        "OrdersReload",
      );
      watched.stop();
    });
  });
});

describe("DomObserver, with exclude", () => {
  let onTreeChange: Mock<(change?: TreeChange) => void>;
  let observer: DomObserver;

  function observe(root: Element, exclude: readonly string[] = EXCLUDE): void {
    onTreeChange = vi.fn();
    observer = new DomObserver(
      root,
      onTreeChange,
      50,
      undefined,
      undefined,
      new LiveTreeExtractor(root, { exclude }),
    );
    observer.start();
  }

  afterEach(() => observer?.stop());

  it("reports nothing for a change inside what the tree leaves out", async () => {
    observe(document.body);

    // Text, an attribute and a new child, as an overlay updating itself.
    document.getElementById("status")!.textContent = "4 queries";
    document.getElementById("toggle")!.setAttribute("aria-expanded", "true");
    overlay().insertAdjacentHTML("beforeend", `<input aria-label="Filter">`);
    overlay().setAttribute("class", "open");
    await settle();

    // And typing into a field of it.
    overlay()
      .querySelector("input")!
      .dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    expect(onTreeChange).not.toHaveBeenCalled();
  });

  it("still reports the page's own changes, without the overlay's", async () => {
    observe(document.body);

    document.getElementById("status")!.textContent = "4 queries";
    document.getElementById("refresh")!.setAttribute("aria-busy", "true");
    await settle();

    expect(onTreeChange).toHaveBeenCalledTimes(1);
    const { mutations, full } = onTreeChange.mock.calls[0][0]!;
    expect(full).toBeUndefined();
    expect(mutations!.map((m) => (m.target as Element).id)).toEqual([
      "refresh",
    ]);
  });

  it("reports the overlay mounting and unmounting", async () => {
    const mounted = overlay();
    mounted.remove();
    observe(document.body);

    document.body.append(mounted);
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(1);

    mounted.remove();
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(2);
  });

  it("reports the change that makes an element match, and the one that ends it", async () => {
    observe(document.body, [".devtools"]);

    overlay().classList.add("devtools");
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(1);

    // Left out now: quiet.
    document.getElementById("status")!.textContent = "4 queries";
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(1);

    overlay().classList.remove("devtools");
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(2);

    // And in the tree again: heard.
    document.getElementById("status")!.textContent = "5 queries";
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(3);
  });

  it("hears an attribute it otherwise would not, when a selector matches by it", async () => {
    observe(document.body, ["[data-dev-overlay]"]);

    // Nothing else changes with it: no class, no child.
    overlay().setAttribute("data-dev-overlay", "");
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onTreeChange.mock.calls[0][0]).toEqual({ full: true });

    overlay().removeAttribute("data-dev-overlay");
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(2);
    expect(onTreeChange.mock.calls[1][0]).toEqual({ full: true });
  });

  it("reports nothing for such an attribute when no selector comes to match", async () => {
    observe(document.body, ["[data-dev-overlay]"]);

    app().setAttribute("data-theme", "dark");
    document.getElementById("refresh")!.setAttribute("data-pressed", "");
    await settle();

    expect(onTreeChange).not.toHaveBeenCalled();
  });

  it("does not hear such an attribute with no list", async () => {
    const records = vi.spyOn(MutationObserver.prototype, "observe");
    observe(document.body, []);

    expect(records.mock.calls[0][1]?.attributeFilter).toContain("class");
    overlay().setAttribute("data-dev-overlay", "");
    await settle();
    expect(onTreeChange).not.toHaveBeenCalled();
  });

  it("asks for a whole read when a modal dialog opens inside what is left out", async () => {
    overlay().insertAdjacentHTML(
      "beforeend",
      `<dialog id="settings"><button>Close</button></dialog>`,
    );
    observe(document.body);

    // showModal(), as far as a tree can tell: `open`, and `:modal`.
    makeModal("#settings");
    document.getElementById("settings")!.setAttribute("open", "");
    await settle();

    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onTreeChange.mock.calls[0][0]).toEqual({ full: true });
  });

  it("reports a change inside what is left out when the tree reads from it", async () => {
    document
      .getElementById("refresh")!
      .setAttribute("aria-labelledby", "status");
    observe(document.body);

    document.getElementById("status")!.textContent = "4 queries";
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onTreeChange.mock.calls[0][0]!.full).toBeUndefined();

    // And is quiet again once nothing reads from it.
    document.getElementById("refresh")!.removeAttribute("aria-labelledby");
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(2);
    document.getElementById("status")!.textContent = "5 queries";
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(2);
  });

  it("asks for a whole read when the page comes to read from a change it dropped", async () => {
    observe(document.body);

    // In one batch: the overlay's text, dropped as nothing reads it, then a
    // button that takes its name from there.
    document.getElementById("status")!.textContent = "4 queries";
    await Promise.resolve();
    document
      .getElementById("refresh")!
      .setAttribute("aria-labelledby", "status");
    await settle();

    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onTreeChange.mock.calls[0][0]!.full).toBe(true);
  });

  it("asks for a whole read when a selector's count moves inside what is left out", async () => {
    observe(document.body, ["#dev-overlay", ".dev-row"]);

    overlay().insertAdjacentHTML("beforeend", `<p class="dev-row">Row</p>`);
    await settle();

    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onTreeChange.mock.calls[0][0]).toEqual({ full: true });
  });

  it("stays quiet inside an overlay that mounted beside the root", async () => {
    const mounted = overlay();
    mounted.remove();
    observe(app());

    // Mounting is heard: the panel counts what it leaves out.
    document.body.append(mounted);
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(1);
    expect(onTreeChange.mock.calls[0][0]!.full).toBe(true);

    document.getElementById("status")!.textContent = "4 queries";
    await settle();
    expect(onTreeChange).toHaveBeenCalledTimes(1);
  });

  it("reports every change when nothing is left out", async () => {
    observe(document.body, []);

    document.getElementById("status")!.textContent = "4 queries";
    await settle();

    expect(onTreeChange).toHaveBeenCalledTimes(1);
  });
});
