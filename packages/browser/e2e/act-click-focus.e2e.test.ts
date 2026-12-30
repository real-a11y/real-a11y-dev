/**
 * End-to-end: a `click` act moves keyboard focus the way a real pointer
 * press does, so the page and the tree see focus where a user's click would
 * leave it. A dispatched `mousedown` has no default action, so before this
 * the click never moved focus at all.
 *
 * Each case runs the same page twice: once through `BrowserSession.act`
 * (the CDP action path CLI, MCP and the Playwright adapter's native handle
 * use), once with Chromium's own trusted input (Playwright's mouse), and
 * requires the two to agree.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e act-click-focus`
 */

import { BrowserSession } from "@real-a11y-dev/browser";
import type { ExtractionResult } from "@real-a11y-dev/core";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function dataUrl(html: string): string {
  return "data:text/html," + encodeURIComponent(html);
}

function find(
  tree: ExtractionResult,
  role: string,
  name: string,
): string | undefined {
  for (const node of tree.nodes.values()) {
    if (node.a11y.role === role && node.a11y.name === name) return node.id;
  }
  return undefined;
}

/** The text the page wrote into `#out`, read from the native tree. */
function out(tree: ExtractionResult): string | undefined {
  for (const node of tree.nodes.values()) {
    if (node.a11y.role === "heading" && node.a11y.name?.startsWith("active:")) {
      return node.a11y.name;
    }
  }
  return undefined;
}

// The issue's page: the button's click handler reports what had focus.
const page = (extra = "") =>
  dataUrl(`<!doctype html><html><head><title>click focus</title></head><body>
  <main>
    <h1 id="title">Order</h1>
    <label>Name <input id="name"></label>
    <button type="button" id="save"><span id="label">Save</span></button>
    <button type="button" id="keep" onmousedown="event.preventDefault()">Keep</button>
    <button type="button" id="hold" onpointerdown="event.preventDefault()">Hold</button>
    <div id="scroller" style="overflow:auto;height:60px">
      <h3 id="inside">Inside a scroller</h3><p style="height:400px">long</p>
    </div>
    <h2 id="out">idle</h2>
  </main>
  <script>
    const report = () => {
      const a = document.activeElement;
      document.getElementById("out").textContent =
        "active: " + (a.id || a.tagName);
    };
    for (const id of ["save", "keep", "hold"]) document.getElementById(id).onclick = report;
    document.getElementById("title").onclick = report;
    document.getElementById("inside").onclick = report;
    ${extra}
  </script>
</body></html>`);

type Step = { role: string; name: string; css: string };
const NAME: Step = { role: "textbox", name: "Name", css: "#name" };
const SAVE: Step = { role: "button", name: "Save", css: "#save" };
const KEEP: Step = { role: "button", name: "Keep", css: "#keep" };
const HOLD: Step = { role: "button", name: "Hold", css: "#hold" };
const TITLE: Step = { role: "heading", name: "Order", css: "#title" };
const INSIDE: Step = {
  role: "heading",
  name: "Inside a scroller",
  css: "#inside",
};

// `REAL_A11Y_CHROME_PATH` lets a machine without Playwright's own build run
// this against another Chromium; both drivers then use the same binary.
const executablePath = process.env.REAL_A11Y_CHROME_PATH;
const session = new BrowserSession({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});
let trusted: Browser;

beforeAll(async () => {
  trusted = await chromium.launch(executablePath ? { executablePath } : {});
});

afterAll(async () => {
  await session.close();
  await trusted.close();
});

async function viaAct(steps: Step[]): Promise<string | undefined> {
  await session.open(page());
  for (const step of steps) {
    const tree = await session.nativeTree();
    const id = find(tree, step.role, step.name);
    expect(id, `${step.role} "${step.name}"`).toBeDefined();
    expect(await session.act({ nodeId: id!, action: "click" })).toEqual({
      success: true,
    });
  }
  return out(await session.nativeTree());
}

async function viaTrustedInput(steps: Step[]): Promise<string | undefined> {
  const p = await trusted.newPage();
  try {
    await p.goto(page());
    for (const step of steps) await p.click(step.css);
    return "active: " + (await p.locator("#out").textContent())?.slice(8);
  } finally {
    await p.close();
  }
}

describe("a click act moves focus as a real click does", () => {
  const cases: [string, Step[], string][] = [
    ["field, then button", [NAME, SAVE], "active: save"],
    ["button alone", [SAVE], "active: save"],
    [
      "field, then a button that cancels mousedown",
      [NAME, KEEP],
      "active: name",
    ],
    [
      "field, then a button that cancels pointerdown",
      [NAME, HOLD],
      "active: name",
    ],
    ["field, then a heading", [NAME, TITLE], "active: BODY"],
    // Tab stops on a scroll container with no tabindex, and focus() takes,
    // but a press doesn't focus it.
    [
      "field, then a heading in a scroll container",
      [NAME, INSIDE],
      "active: BODY",
    ],
  ];

  for (const [label, steps, expected] of cases) {
    it(label, async () => {
      expect(await viaTrustedInput(steps)).toBe(expected);
      expect(await viaAct(steps)).toBe(expected);
    });
  }

  it("leaves focus in an open modal dialog when the target is behind it", async () => {
    // A node read before the dialog opened: no pointer can reach it now, so
    // the click moves no focus, as a press on the backdrop wouldn't.
    await session.open(
      dataUrl(`<!doctype html><html><head><title>modal</title></head><body>
        <main>
          <button id="behind">Behind</button>
          <button id="open" onclick="document.getElementById('d').showModal()">Open</button>
          <dialog id="d"><button id="ok">OK</button></dialog>
        </main>
      </body></html>`),
    );
    const first = await session.nativeTree();
    const behind = find(first, "button", "Behind")!;
    await session.act({
      nodeId: find(first, "button", "Open")!,
      action: "click",
    });
    await session.act({ nodeId: behind, action: "click" });
    const after = await session.nativeTree();
    expect(
      after.nodes.get(find(after, "button", "OK")!)?.a11y.states?.focused,
    ).toBe(true);
  });

  it("focuses a control in the top one of two stacked modal dialogs", async () => {
    // Both dialogs are `:modal`; the second, later in the document, is on
    // top. A click on its control focuses it, as a press would.
    await session.open(
      dataUrl(`<!doctype html><html><head><title>stacked</title></head><body>
        <main>
          <button id="open" onclick="document.getElementById('edit').showModal()">Edit</button>
          <dialog id="edit"><button onclick="document.getElementById('confirm').showModal()">Confirm</button></dialog>
          <dialog id="confirm"><button>Cancel</button><button>Apply</button></dialog>
        </main>
      </body></html>`),
    );
    const click = async (name: string) => {
      const tree = await session.nativeTree();
      expect(
        await session.act({
          nodeId: find(tree, "button", name)!,
          action: "click",
        }),
      ).toEqual({ success: true });
    };
    await click("Edit");
    await click("Confirm");
    await click("Apply");
    const after = await session.nativeTree();
    expect(
      after.nodes.get(find(after, "button", "Apply")!)?.a11y.states?.focused,
    ).toBe(true);
  });

  it("keeps the front dialog's focus when the target is in a covered one", async () => {
    // Confirm comes first in the markup but opens last, so it is on top and
    // Edit's controls are inert. A click on one moves no focus from Confirm.
    await session.open(
      dataUrl(`<!doctype html><html><head><title>covered</title></head><body>
        <main>
          <dialog id="confirm"><input aria-label="Reason"><button>Apply</button></dialog>
          <button onclick="document.getElementById('edit').showModal()">Edit</button>
          <dialog id="edit"><button onclick="document.getElementById('confirm').showModal()">Confirm</button><button>Rename</button></dialog>
        </main>
      </body></html>`),
    );
    const click = async (name: string) => {
      const tree = await session.nativeTree();
      await session.act({
        nodeId: find(tree, "button", name)!,
        action: "click",
      });
    };
    await click("Edit");
    const editTree = await session.nativeTree();
    const rename = find(editTree, "button", "Rename")!;
    await click("Confirm");
    await session.act({ nodeId: rename, action: "click" });
    const after = await session.nativeTree();
    expect(
      after.nodes.get(find(after, "textbox", "Reason")!)?.a11y.states?.focused,
    ).toBe(true);
  });

  it("follows a blur handler that sends focus out of a shadow root", async () => {
    // The field's blur handler moves focus to a second field; the clicked
    // button lives in a shadow root, so only the document hears that move.
    const html = `<!doctype html><html><head><title>redirect</title></head><body>
      <main>
        <input id="first" aria-label="First" onblur="document.getElementById('second').focus()">
        <input id="second" aria-label="Second">
        <x-bar id="bar"></x-bar>
        <h2 id="out">idle</h2>
      </main>
      <script>
        const root = document.getElementById("bar").attachShadow({ mode: "open" });
        root.innerHTML = '<button id="go">Go</button>';
        root.getElementById("go").onclick = () => {
          const a = document.activeElement;
          document.getElementById("out").textContent = "active: " + (a.id || a.tagName);
        };
      </script>
    </body></html>`;
    const p = await trusted.newPage();
    await p.goto(dataUrl(html));
    await p.focus("#first");
    await p.click("#bar >> #go");
    const real = await p.locator("#out").textContent();
    await p.close();

    await session.open(dataUrl(html));
    let tree = await session.nativeTree();
    await session.act({
      nodeId: find(tree, "textbox", "First")!,
      action: "focus",
    });
    tree = await session.nativeTree();
    await session.act({ nodeId: find(tree, "button", "Go")!, action: "click" });
    const after = await session.nativeTree();
    expect(out(after)).toBe(real);
    expect(real).not.toBe("active: BODY");
  });

  it("clicks a shadow button on a page whose forms shadow the document's methods", async () => {
    // A named form replaces `document.addEventListener` and friends on an
    // HTML document; the click must still reach the button and focus it.
    await session.open(
      dataUrl(`<!doctype html><html><head><title>named forms</title></head><body>
        <form name="addEventListener"></form><form name="removeEventListener"></form>
        <form name="querySelectorAll"></form><form name="body"></form>
        <main><x-bar id="bar"></x-bar><h2 id="out">idle</h2></main>
        <script>
          const root = document.getElementById("bar").attachShadow({ mode: "open" });
          root.innerHTML = '<button id="save">Save</button>';
          root.getElementById("save").onclick = () => {
            document.getElementById("out").textContent = "active: clicked";
          };
        </script>
      </body></html>`),
    );
    const tree = await session.nativeTree();
    expect(
      await session.act({
        nodeId: find(tree, "button", "Save")!,
        action: "click",
      }),
    ).toEqual({ success: true });
    const after = await session.nativeTree();
    expect(out(after)).toBe("active: clicked");
    expect(
      after.nodes.get(find(after, "button", "Save")!)?.a11y.states?.focused,
    ).toBe(true);
  });

  it("marks the clicked field focused in the next read", async () => {
    await session.open(page());
    const tree = await session.nativeTree();
    await session.act({
      nodeId: find(tree, "textbox", "Name")!,
      action: "click",
    });
    const after = await session.nativeTree();
    const node = after.nodes.get(find(after, "textbox", "Name")!);
    expect(node?.a11y.states?.focused).toBe(true);
  });
});
