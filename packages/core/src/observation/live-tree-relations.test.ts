import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DomObserver,
  LiveTreeExtractor,
  diffTrees,
  extractA11yTree,
  resetIdCounter,
} from "../index.js";
import type { SemanticNode, TreeChange } from "../types.js";

describe("LiveTreeExtractor: a11y.relations", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    resetIdCounter();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  /** Read `html`, apply `mutate`, and refresh the way the page's observer would. */
  const refreshAfter = async (
    html: string,
    mutate: () => void,
    live = new LiveTreeExtractor(document.body, { mode: "a11y" }),
  ) => {
    document.body.innerHTML = html;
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

  const byId = (nodes: Map<string, SemanticNode>, domId: string) =>
    [...nodes.values()].find((n) => n.dom?.attributes["id"] === domId);
  const rowOf = (result: { nodes: Map<string, SemanticNode> }, id: string) =>
    byId(result.nodes, id);
  const controlsOf = (
    result: { nodes: Map<string, SemanticNode> },
    id: string,
  ) => rowOf(result, id)?.a11y.relations?.controls;

  it("follows a target hidden, then shown", async () => {
    const html = `<main><button id="b" aria-controls="p">More</button><div id="p" role="region" aria-label="Panel">x</div></main>`;
    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    const hidden = await refreshAfter(
      html,
      () => document.getElementById("p")!.setAttribute("aria-hidden", "true"),
      live,
    );
    expect(controlsOf(hidden, "b")).toBeUndefined();
    const lastChange: { current?: TreeChange } = {};
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange.current = change;
      },
      50,
    );
    observer.start();
    document.getElementById("p")!.removeAttribute("aria-hidden");
    await vi.advanceTimersByTimeAsync(100);
    observer.stop();
    const shown = live.refresh(lastChange.current);
    const panel = rowOf(shown, "p")!;
    expect(controlsOf(shown, "b")).toEqual([panel.id]);
    expect(shown.nodes).toEqual(extractA11yTree(document.body).nodes);
  });

  it("shows a generic panel as a row once a source gains aria-controls", async () => {
    const result = await refreshAfter(
      `<main><button id="b" aria-expanded="true">More</button><div id="p"><span>Panel text</span></div></main>`,
      () => document.getElementById("b")!.setAttribute("aria-controls", "p"),
    );
    const panel = rowOf(result, "p");
    expect(panel?.a11y.role).toBe("generic");
    expect(controlsOf(result, "b")).toEqual([panel!.id]);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
  });

  it("follows aria-invalid flipping beside aria-errormessage", async () => {
    const result = await refreshAfter(
      `<main><input id="f" aria-label="Email" aria-errormessage="e"><span id="e">Bad</span></main>`,
      () => document.getElementById("f")!.setAttribute("aria-invalid", "true"),
    );
    const message = rowOf(result, "e");
    expect(rowOf(result, "f")?.a11y.relations?.errormessage).toEqual([
      message!.id,
    ]);
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
  });

  it("moves aria-activedescendant between options without a full re-extraction", async () => {
    document.body.innerHTML = `<main><input id="c" role="combobox" aria-label="Country" aria-expanded="true" aria-activedescendant="o1"><ul role="listbox" aria-label="Countries"><li id="o1" role="option">Spain</li><li id="o2" role="option">France</li></ul></main>`;
    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    const first = live.extract();
    const o1 = rowOf(first, "o1")!;
    const o2 = rowOf(first, "o2")!;
    expect(rowOf(first, "c")?.a11y.relations?.activedescendant).toEqual([
      o1.id,
    ]);
    const full = vi.spyOn(live, "extract");
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();
    document.getElementById("c")!.setAttribute("aria-activedescendant", "o2");
    await vi.advanceTimersByTimeAsync(100);
    observer.stop();
    const result = live.refresh(lastChange);
    expect(rowOf(result, "c")?.a11y.relations?.activedescendant).toEqual([
      o2.id,
    ]);
    expect(full).not.toHaveBeenCalled();
    expect(result.nodes).toEqual(extractA11yTree(document.body).nodes);
  });

  it("leaves a result already handed out as it was when a later refresh changes a relation", async () => {
    document.body.innerHTML = `<main><button id="b" aria-controls="p">More</button><div id="p" role="region" aria-label="Panel">x</div></main>`;
    const live = new LiveTreeExtractor(document.body, { mode: "a11y" });
    const before = live.extract();
    const button = rowOf(before, "b")!;
    const panel = rowOf(before, "p")!;
    expect(button.a11y.relations).toEqual({ controls: [panel.id] });
    let lastChange: TreeChange | undefined;
    const observer = new DomObserver(
      document.body,
      (change) => {
        lastChange = change;
      },
      50,
    );
    observer.start();
    document.getElementById("p")!.setAttribute("aria-hidden", "true");
    await vi.advanceTimersByTimeAsync(100);
    observer.stop();
    const after = live.refresh(lastChange);
    expect(rowOf(after, "b")?.a11y.relations).toBeUndefined();
    // The earlier result still says what it said, so a diff can see it go.
    expect(rowOf(before, "b")?.a11y.relations).toEqual({
      controls: [panel.id],
    });
    expect(
      diffTrees(before, after).changed.map((c) => c.changes),
    ).toContainEqual(expect.arrayContaining(["a11y.relations.controls"]));
  });
});
