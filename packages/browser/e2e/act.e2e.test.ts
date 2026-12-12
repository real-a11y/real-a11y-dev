/**
 * End-to-end: the write side of the native producer (RFC PR G).
 *
 * Reads Chromium's own accessibility tree (`nativeTree`), targets a node by its
 * native id, and dispatches a real action against it via `BrowserSession.act`
 * (the graduated CDP dispatch spike). Proves author-DOM click + type work
 * end-to-end, and that the typed value never comes back in the result.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e`
 * (needs a Chromium binary: `pnpm exec playwright install chromium`).
 */

import { BrowserSession, backendNodeIdFrom } from "@real-a11y-dev/browser";
import type { ExtractionResult } from "@real-a11y-dev/core";
import { afterAll, describe, expect, it } from "vitest";

function dataUrl(html: string): string {
  return "data:text/html," + encodeURIComponent(html);
}

/** First node id whose role (and, if given, accessible name) matches. */
function findId(
  tree: ExtractionResult,
  role: string,
  name?: string,
): string | undefined {
  for (const node of tree.nodes.values()) {
    if (node.a11y.role !== role) continue;
    if (name !== undefined && node.a11y.name !== name) continue;
    return node.id;
  }
  return undefined;
}

// A page wired so each action has a visible a11y-tree effect: the button writes
// to a heading, and the input echoes into another heading on `input`.
const PAGE = dataUrl(`<!doctype html><html><head><title>act</title></head><body>
  <main>
    <button onclick="document.getElementById('out').textContent='clicked'">Go</button>
    <h2 id="out">idle</h2>
    <input aria-label="Echo box"
           oninput="document.getElementById('echo').textContent=this.value" />
    <h3 id="echo">empty</h3>
    <video controls width="120" height="80" src="data:video/mp4;base64,AAAA"></video>
  </main>
</body></html>`);

// The three shapes the CDP backend used to no-op on, each reporting its
// outcome into a heading so a native-tree read can see it:
//   1. a control whose handler gates on the pointer sequence (jsaction shape),
//   2. a composite wrapper whose real handler is delegated via closest(),
//   3. an editor that consumes `beforeinput` and owns its own content.
const FIDELITY_PAGE =
  dataUrl(`<!doctype html><html><head><title>fidelity</title></head><body>
  <main>
    <button onpointerdown="document.getElementById('p-out').textContent='pointer fired'">Pointer gated</button>
    <h2 id="p-out">pointer idle</h2>

    <div onclick="if (event.target.closest('a[href]')) document.getElementById('m-out').textContent='menu chose'">
      <div role="menuitem"><a href="#pick">Pick me</a></div>
    </div>
    <h3 id="m-out">menu idle</h3>

    <div id="editor" role="textbox" aria-label="Editor" contenteditable="true"
         onbeforeinput="event.preventDefault(); document.getElementById('e-out').textContent='editor handled'"
         oninput="document.getElementById('e-clobber').textContent='clobbered'">model-owned</div>
    <h4 id="e-out">editor idle</h4>
    <h4 id="e-clobber">not clobbered</h4>
  </main>
</body></html>`);

const session = new BrowserSession({ headless: true });

afterAll(async () => {
  await session.close();
});

describe("BrowserSession.act (native producer, write side)", () => {
  it("clicks a button targeted by its native node id", async () => {
    await session.open(PAGE);
    const before = await session.nativeTree();
    expect(findId(before, "heading", "idle")).toBeDefined(); // pre-condition

    const buttonId = findId(before, "button", "Go");
    expect(buttonId).toBeDefined();
    expect(backendNodeIdFrom(buttonId!)).not.toBeNull(); // author-DOM node

    const result = await session.act({ nodeId: buttonId!, action: "click" });
    expect(result).toEqual({ success: true });

    // The click fired: the heading text changed, visible in a fresh read.
    const after = await session.nativeTree();
    expect(findId(after, "heading", "clicked")).toBeDefined();
    expect(findId(after, "heading", "idle")).toBeUndefined();
  });

  it("types into a field and never returns the typed value", async () => {
    await session.open(PAGE);
    const tree = await session.nativeTree();
    const boxId = findId(tree, "textbox", "Echo box");
    expect(boxId).toBeDefined();

    const secret = "hunter2 lives here";
    const result = await session.act({
      nodeId: boxId!,
      action: "type",
      payload: { value: secret },
    });
    expect(result).toEqual({ success: true });
    // R1: the typed text must not leak back through the result.
    expect(JSON.stringify(result)).not.toContain("hunter2");

    // The value DID reach the page — the `input` handler echoed it into the
    // heading, which the tree now shows.
    const after = await session.nativeTree();
    expect(findId(after, "heading", secret)).toBeDefined();
  });

  it("a typed value is the field's a11y.value; a password's is [redacted]; strict mode has none (ADR-0001)", async () => {
    await session.open(
      dataUrl(`<!doctype html><html><head><title>values</title></head><body><main>
        <label>Email <input id="email" type="email"></label>
        <label>Password <input id="pw" type="password"></label>
      </main></body></html>`),
    );
    const tree = await session.nativeTree();
    const valueOf = (t: ExtractionResult, name: string) =>
      t.nodes.get(findId(t, "textbox", name) ?? "")?.a11y.value;
    expect(valueOf(tree, "Email")).toBeUndefined(); // empty is no value

    for (const [name, text] of [
      ["Email", "hello@example.com"],
      ["Password", "PW-SECRET-typed"],
    ] as const) {
      const result = await session.act({
        nodeId: findId(tree, "textbox", name)!,
        action: "type",
        payload: { value: text },
      });
      expect(result).toEqual({ success: true });
    }

    const after = await session.nativeTree();
    expect(valueOf(after, "Email")).toBe("hello@example.com");
    expect(valueOf(after, "Password")).toBe("[redacted]");
    const blob = JSON.stringify([...after.nodes.values()]);
    expect(blob).not.toContain("PW-SECRET");
    expect(blob).not.toContain("•"); // not even its length

    const strict = await session.nativeTree({ redactInput: true });
    for (const node of strict.nodes.values()) {
      expect(node.a11y.value).toBeUndefined();
    }
    expect(JSON.stringify([...strict.nodes.values()])).not.toContain(
      "hello@example.com",
    );
  });

  it("refuses a node id with no backing DOM element", async () => {
    await session.open(PAGE);
    // `ax-<n>` form — the id scheme's marker for a node with no DOM element
    // (a synthesized root). Guarded before any CDP traffic.
    const result = await session.act({ nodeId: "ax-424242", action: "click" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/no backing DOM element/);
  });

  // Each of these fails against a bare `element.click()` / unconditional
  // `textContent` write — the shapes that silently no-op'd through CDP while
  // core's in-page dispatcher handled them.
  describe("dispatch fidelity", () => {
    it("fires the pointer sequence, not a bare click", async () => {
      await session.open(FIDELITY_PAGE);
      const before = await session.nativeTree();
      const buttonId = findId(before, "button", "Pointer gated");
      expect(buttonId).toBeDefined();

      const result = await session.act({
        nodeId: buttonId!,
        action: "click",
      });
      expect(result).toEqual({ success: true });

      const after = await session.nativeTree();
      expect(findId(after, "heading", "pointer fired")).toBeDefined();
    });

    it("retargets a composite wrapper to the descendant that owns the handler", async () => {
      await session.open(FIDELITY_PAGE);
      const before = await session.nativeTree();
      // Target the menuitem WRAPPER — the delegated handler only matches when
      // the click lands on the inner <a href>.
      const wrapperId = findId(before, "menuitem", "Pick me");
      expect(wrapperId).toBeDefined();

      const result = await session.act({
        nodeId: wrapperId!,
        action: "click",
      });
      expect(result).toEqual({ success: true });

      const after = await session.nativeTree();
      expect(findId(after, "heading", "menu chose")).toBeDefined();
    });

    it("lets an editor that consumes beforeinput keep its own content", async () => {
      await session.open(FIDELITY_PAGE);
      const before = await session.nativeTree();
      const editorId = findId(before, "textbox", "Editor");
      expect(editorId).toBeDefined();

      const result = await session.act({
        nodeId: editorId!,
        action: "type",
        payload: { value: "typed by the agent" },
      });
      expect(result).toEqual({ success: true });

      const after = await session.nativeTree();
      // The editor saw its beforeinput…
      expect(findId(after, "heading", "editor handled")).toBeDefined();
      // …and we did NOT write over its model-owned content (the write path
      // would have fired `input`, flipping this heading).
      expect(findId(after, "heading", "not clobbered")).toBeDefined();
      expect(findId(after, "heading", "clobbered")).toBeUndefined();
    });
  });

  it("reads the tree at a root, under the node ids the whole tree has", async () => {
    await session.open(PAGE);
    const whole = await session.nativeTree();
    const scoped = await session.nativeTree({ rootSelector: "main" });
    expect(whole.source.root).toBeUndefined();
    expect(scoped.source.root).toBe("main");
    expect(scoped.nodes.get(scoped.rootId)?.a11y.role).toBe("main");

    // Each node keeps the id the whole tree gives it, so a target found in a
    // scoped read is one `act` takes.
    const buttonId = findId(scoped, "button", "Go");
    expect(buttonId).toBeDefined();
    expect(buttonId).toBe(findId(whole, "button", "Go"));
    expect(await session.act({ nodeId: buttonId!, action: "click" })).toEqual({
      success: true,
    });
    const after = await session.nativeTree({ rootSelector: "#out" });
    expect(findId(after, "heading", "clicked")).toBeDefined();
    expect(findId(after, "button")).toBeUndefined();

    await expect(
      session.nativeTree({ rootSelector: "#nope" }),
    ).rejects.toMatchObject({ name: "NativeRootError", reason: "no-match" });
  });

  it("reports a stale id when a backend node no longer resolves", async () => {
    await session.open(PAGE);
    // A well-formed `ax-dom-<n>` id whose backend node doesn't exist — exercises
    // a real `DOM.resolveNode` miss over CDP.
    const result = await session.act({
      nodeId: "ax-dom-999999999",
      action: "click",
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/could not resolve/);
  });
});

describe("field values reach names — withheld where they must be (real Chromium)", () => {
  // Chromium builds names from what fields hold: a cell or a label named from
  // contents that embed a field, a name taken by aria-labelledby / <label for>.
  // Each page is filled at runtime from split literals, so no sentinel is in
  // the URL.
  const PAGE =
    dataUrl(`<!doctype html><html><head><title>names</title></head><body><main>
    <label>Password <input type="password" id="pw"></label>
    <table><tr><td><input id="cc" aria-label="Card" autocomplete="cc-number"></td></tr></table>
    <section aria-labelledby="t"><h1 id="t" contenteditable="true"></h1></section>
    <span id="s">Search for</span><input id="q" aria-label="Query">
    <button aria-labelledby="s q">Go</button>
    <table><tr><td><select aria-label="Diagnosis"><option>None</option><option id="pick">PICKED-option</option></select></td></tr></table>
    <label><input type="checkbox"> Remind me <input id="n" aria-label="Minutes"> minutes before</label>
    <script>
      document.getElementById("pw").value = "PW-" + "SENTINEL";
      document.getElementById("cc").value = "CC-" + "SENTINEL";
      document.getElementById("t").textContent = "TITLE-" + "typed";
      document.getElementById("q").value = "QUERY-" + "typed";
      document.getElementById("pick").selected = true;
      document.getElementById("n").value = "MIN-" + "typed";
    </script>
  </main></body></html>`);

  it("default mode: sensitive values reach no name; a field keeps its own label", async () => {
    await session.open(PAGE);
    const tree = await session.nativeTree();
    const blob = JSON.stringify([...tree.nodes.values()]);
    expect(blob).not.toContain("SENTINEL");
    expect(blob).not.toContain("•");
    const pw = [...tree.nodes.values()].find(
      (n) =>
        n.a11y.role === "textbox" &&
        n.a11y.value === "[redacted]" &&
        n.a11y.name !== "Card",
    );
    // Its own wrapping <label> is no reference to a value: the name stays.
    expect(pw?.a11y.name).toBe("Password");
  });

  it("strict mode: no field value or editor text reaches any name", async () => {
    await session.open(PAGE);
    const tree = await session.nativeTree({ redactInput: true });
    const blob = JSON.stringify([...tree.nodes.values()]);
    for (const typed of [
      "SENTINEL",
      "TITLE-typed",
      "QUERY-typed",
      "MIN-typed",
    ]) {
      expect(blob).not.toContain(typed);
    }
    // A <select>'s options are page content and stay listed — but none says
    // which one is chosen, and nothing else is named after it.
    for (const node of tree.nodes.values()) {
      if (node.a11y.role === "option") {
        expect(node.a11y.states.selected).toBeUndefined();
      } else {
        expect(node.a11y.name).not.toContain("PICKED-option");
      }
    }
    // The fields keep their own labels.
    const names = [...tree.nodes.values()].map((n) => n.a11y.name);
    for (const label of ["Password", "Card", "Query", "Diagnosis", "Minutes"]) {
      expect(names).toContain(label);
    }
  });
});
