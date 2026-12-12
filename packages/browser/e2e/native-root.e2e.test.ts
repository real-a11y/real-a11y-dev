/**
 * A native tree scoped to one element (`nativeTree(page, { rootSelector })`),
 * in real Chromium: what the selector reaches, what Chromium's own tree puts
 * inside the element, and what the cut leaves alone.
 *
 * `native-scope.test.ts` pins the cut on hand-built payloads and
 * `native-root.test.ts` the resolver on scripted answers. This pins the
 * answers themselves: that a bare `<div>` has a node to cut at, that
 * `aria-owns` moves a node under its owner, that a hidden element has none,
 * and that a `role="presentation"` wrapper has none while its content does.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e native-root`
 */

import { nativeTree, NativeRootError } from "@real-a11y-dev/browser";
import { serializeTree } from "@real-a11y-dev/serialize";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

afterAll(async () => {
  await browser.close();
});

const PAGE = `<!doctype html><html lang="en"><head><title>Orders</title></head><body>
<header><button>Menu</button></header>
<main>
  <div id="wrap">
    <h1>Orders</h1>
    <p>See <a href="#x">the invoice</a> here.</p>
    <iframe id="frame" title="Help" srcdoc="<button>Inside frame</button>"></iframe>
  </div>
  <div id="owner" role="group" aria-label="Actions" aria-owns="owned"></div>
  <label>Password <input id="pw" type="password" value="hunter2-SECRET"></label>
</main>
<footer><button id="owned">Archive</button><button>Support</button></footer>
<div id="gone" style="display:none"><button>Never shown</button></div>
<div id="hushed" aria-hidden="true"><button>Not for AT</button></div>
<div id="host"></div>
<script>
  document.getElementById("host").attachShadow({ mode: "open" }).innerHTML =
    "<button id='inshadow'>In shadow</button>";
</script>
</body></html>`;

async function load(html = PAGE): Promise<void> {
  await page.setContent(html, { waitUntil: "load" });
}

const scoped = async (rootSelector: string, includeGeneric = false) =>
  serializeTree(await nativeTree(page, { rootSelector }), { includeGeneric });

describe("a native tree scoped to a root selector", () => {
  it("is the element's own row and what it holds, where the tree keeps the row", async () => {
    await load();
    const tree = await nativeTree(page, { rootSelector: "main" });
    expect(tree.source).toMatchObject({ producer: "native", root: "main" });
    expect(tree.nodes.get(tree.rootId)).toMatchObject({
      parentId: null,
      depth: 0,
      a11y: { role: "main" },
      dom: { tagName: "main" },
    });
    const text = serializeTree(tree);
    expect(text.split("\n")[0]).toBe("main");
    expect(text).toContain('heading "Orders" (level 1)');
    expect(text).not.toContain("Menu");
    expect(text).not.toContain("Support");
    expect(text).not.toContain("banner");
    expect(text).not.toContain("contentinfo");
  });

  it("gives a bare <div> a generic row, which the default text leaves out", async () => {
    await load();
    expect(await scoped("#wrap")).toBe(
      [
        'heading "Orders" (level 1)',
        "paragraph",
        '  text "See"',
        '  link "the invoice"',
        '  text "here."',
        'html-iframe "Help"',
        '  button "Inside frame"',
      ].join("\n"),
    );
    expect((await scoped("#wrap", true)).split("\n")[0]).toBe("generic");
    const tree = await nativeTree(page, { rootSelector: "#wrap" });
    expect(tree.nodes.get(tree.rootId)).toMatchObject({
      a11y: { role: "generic", name: "", isExposedToAT: true },
      dom: { tagName: "div", attributes: {}, locator: "#wrap" },
    });
  });

  it("leaves every row inside the root as the whole-document tree has it", async () => {
    await load();
    const whole = await nativeTree(page);
    for (const rootSelector of ["main", "#wrap", "footer", "#host"]) {
      const tree = await nativeTree(page, { rootSelector });
      expect(tree.nodes.size).toBeGreaterThan(1);
      for (const node of tree.nodes.values()) {
        const same = whole.nodes.get(node.id);
        if (!same) {
          expect(node.id).toBe(tree.rootId);
          continue;
        }
        expect(node.a11y).toStrictEqual(same.a11y);
        expect(node.dom).toStrictEqual(same.dom);
      }
    }
  });

  it("follows Chromium's tree for aria-owns, not the markup", async () => {
    await load();
    // Owned by the group in <main>: there, and not in the footer that holds
    // its markup.
    expect(await scoped("#owner")).toBe(
      ['group "Actions"', '  button "Archive"'].join("\n"),
    );
    const footer = await scoped("footer");
    expect(footer).toContain('button "Support"');
    expect(footer).not.toContain("Archive");
  });

  it("keeps a frame's content under a row inside the root", async () => {
    await load();
    expect(await scoped("#frame")).toBe(
      ['html-iframe "Help"', '  button "Inside frame"'].join("\n"),
    );
  });

  it("holds a shadow root's content when the host is the root", async () => {
    await load();
    expect(await scoped("#host")).toBe('button "In shadow"');
  });

  it.each([
    ["display: none", "#gone"],
    ["aria-hidden", "#hushed"],
  ])(
    "an element Chromium's tree has no node for (%s) leaves only its own row",
    async (_why, rootSelector) => {
      await load();
      const tree = await nativeTree(page, { rootSelector });
      expect([...tree.nodes.keys()]).toEqual([tree.rootId]);
      expect(tree.nodes.get(tree.rootId)).toMatchObject({
        a11y: { role: "generic", isExposedToAT: false },
        dom: { tagName: "div", locator: rootSelector },
      });
      expect(serializeTree(tree)).toBe("");
    },
  );

  it.each(["presentation", "none"])(
    'reads a role="%s" wrapper, which has no node, by what it holds in the DOM',
    async (role) => {
      // Chromium drops the wrapper and hangs what it holds from <main>, so
      // there is no node to cut at. The scope is still the wrapper's content.
      await load(
        `<main><div id="bare" role="${role}">` +
          `<button>Save</button><span><a href="#x">More</a></span></div>` +
          `<button>Outside</button></main>`,
      );
      expect(serializeTree(await nativeTree(page))).toBe(
        ["main", '  button "Save"', '  link "More"', '  button "Outside"'].join(
          "\n",
        ),
      );
      const tree = await nativeTree(page, { rootSelector: "#bare" });
      expect(serializeTree(tree)).toBe(
        ['button "Save"', 'link "More"'].join("\n"),
      );
      // The wrapper itself is not given to assistive technology.
      expect(tree.nodes.get(tree.rootId)).toMatchObject({
        a11y: { role: "generic", isExposedToAT: false },
        dom: { tagName: "div", locator: "#bare" },
      });
    },
  );

  it("keeps what a hidden root still shows, and nothing of an inert one", async () => {
    await load(
      `<main>
         <div id="faded" style="visibility: hidden">
           <button>Hidden</button>
           <button style="visibility: visible">Shown</button>
         </div>
         <div id="inert" inert><button>Inert</button></div>
       </main>`,
    );
    expect(await scoped("#faded")).toBe('button "Shown"');
    expect(await scoped("#inert")).toBe("");
  });

  it("withholds a sensitive value in a scoped tree as in the whole one", async () => {
    await load();
    for (const rootSelector of ["main", "#pw"]) {
      const tree = await nativeTree(page, { rootSelector });
      const text = serializeTree(tree, { values: true });
      expect(text).toContain('textbox "Password" = "[redacted]"');
      expect(JSON.stringify([...tree.nodes.values()])).not.toContain("hunter2");
    }
  });

  it("drops focus that is outside the root, and keeps focus inside it", async () => {
    await load();
    await page.focus("header button");
    expect((await nativeTree(page)).focusedId).toBeDefined();
    expect(
      (await nativeTree(page, { rootSelector: "main" })).focusedId,
    ).toBeUndefined();
    await page.focus("#pw");
    const tree = await nativeTree(page, { rootSelector: "main" });
    expect(tree.nodes.get(tree.focusedId ?? "")?.a11y.name).toBe("Password");
  });

  it("stays scoped when the page mounts an overlay outside the root", async () => {
    // What a framework's development overlay does: a button appended to
    // <body>. A whole-document tree has it; the tree of <main> doesn't.
    await load();
    await page.evaluate(() => {
      const toast = document.createElement("div");
      toast.setAttribute("role", "status");
      toast.innerHTML = "<button>Open dev tools</button>";
      document.body.append(toast);
    });
    expect(serializeTree(await nativeTree(page))).toContain("Open dev tools");
    expect(await scoped("main")).not.toContain("Open dev tools");
  });

  it("is empty behind an open modal dialog, as Chromium's tree is", async () => {
    await load(
      `<main><h1>Orders</h1><button>Edit</button></main>` +
        `<dialog id="dlg" aria-label="Edit order"><button>Save</button></dialog>`,
    );
    expect(await scoped("main")).toContain('heading "Orders"');
    await page.evaluate(() =>
      (document.getElementById("dlg") as HTMLDialogElement).showModal(),
    );
    // Chromium takes the page behind a modal out of its tree. The scope
    // doesn't move to the dialog: the caller asked for <main>.
    expect(await scoped("main")).toBe("");
    expect(await scoped("#dlg")).toContain('button "Save"');
  });

  it.each(["body", "html", ":root"])(
    "reads the whole document for %s, with no scope stamped",
    async (rootSelector) => {
      await load();
      const whole = await nativeTree(page);
      const tree = await nativeTree(page, { rootSelector });
      expect(tree.source).toEqual(whole.source);
      expect(tree.rootId).toBe(whole.rootId);
      expect(serializeTree(tree)).toBe(serializeTree(whole));
    },
  );

  it.each([
    ["matches nothing", "#nope", "no-match"],
    ["is inside a shadow root", "#inshadow", "no-match"],
    ["is inside a frame", "iframe button", "no-match"],
    ["is not a selector", "!!bad", "invalid"],
    ["is empty", "", "invalid"],
  ])("refuses a selector that %s", async (_what, rootSelector, reason) => {
    await load();
    const error = await nativeTree(page, { rootSelector }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(NativeRootError);
    expect(error).toMatchObject({ reason, selector: rootSelector });
  });

  describe("a root with no node of its own, inside a sentence", () => {
    // Chromium has no node for `<b>` or `<i>`: their text is the
    // paragraph's own, joined with the text around it into one `text` row.
    it("keeps only the root's part of the text, wherever it falls in the run", async () => {
      await load(
        `<p id="later">Pure <b>bold</b> text. <a href="/d">Details</a></p>
         <p id="first"><b>Bold</b> text. <a href="/d">Details</a></p>`,
      );
      expect(serializeTree(await nativeTree(page))).toContain(
        'text "Pure bold text."',
      );
      expect(await scoped("#later b")).toBe('text "bold"');
      expect(await scoped("#first b")).toBe('text "Bold"');
    });

    it("cuts each run the root crosses, and keeps what is between them", async () => {
      await load(`<p>One <i>two <a href="/d">Details</a> three</i> four</p>`);
      expect(await scoped("i")).toBe(
        ['text "two"', 'link "Details"', 'text "three"'].join("\n"),
      );
    });

    it("holds nothing where the paragraph is named from its text", async () => {
      // No row prints between the pieces of text here: the text is the
      // paragraph's name, and the paragraph is outside the root.
      await load(`<p>Pure <b>bold</b> text.</p>`);
      expect(await scoped("b")).toBe("");
    });
  });

  it("scopes to a <body> element that is not the document's own", async () => {
    // `createElement("body")` anywhere in the page: its tag doesn't make it
    // the whole document.
    await load(`<main><h1>Orders</h1></main><button>Outside</button>`);
    await page.evaluate(() => {
      const inner = document.createElement("body");
      inner.id = "inner";
      inner.innerHTML = "<button>Inside</button>";
      document.querySelector("main")!.append(inner);
    });
    const tree = await nativeTree(page, { rootSelector: "#inner" });
    expect(tree.source?.root).toBe("#inner");
    expect(serializeTree(tree)).toBe('button "Inside"');
  });

  describe("on a page that replaces the root while it is read", () => {
    // The accessibility tree and the selector are read at different moments.
    // Each read here swaps <main> for a copy just before the tree is read,
    // `times` times over: the element the selector names by the end has no
    // node in the tree that was read.
    async function replacingMain(times: number): Promise<() => void> {
      await load(`<main><h1>Orders</h1><button>New order</button></main>`);
      const context = page.context();
      const open = context.newCDPSession.bind(context);
      let left = times;
      context.newCDPSession = (async (target: Page) => {
        const session = await open(target);
        const send = session.send.bind(session) as (
          method: string,
          params?: unknown,
        ) => Promise<unknown>;
        (session as { send: unknown }).send = async (
          method: string,
          params?: unknown,
        ) => {
          if (method === "Accessibility.getFullAXTree" && left-- > 0) {
            await page.evaluate(() => {
              const main = document.querySelector("main")!;
              main.replaceWith(main.cloneNode(true));
            });
          }
          return send(method, params);
        };
        return session;
      }) as typeof context.newCDPSession;
      return () => {
        context.newCDPSession = open;
      };
    }

    it("reads again, and returns the tree of the element that stayed", async () => {
      const restore = await replacingMain(2);
      try {
        expect(await scoped("main")).toBe(
          ["main", '  heading "Orders" (level 1)', '  button "New order"'].join(
            "\n",
          ),
        );
      } finally {
        restore();
      }
    });

    it("rejects when the root never holds still, and never returns an empty tree", async () => {
      const restore = await replacingMain(Infinity);
      try {
        const error = await nativeTree(page, { rootSelector: "main" }).catch(
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(NativeRootError);
        expect(error).toMatchObject({ reason: "changed", selector: "main" });
      } finally {
        restore();
      }
    });

    it("leaves a whole-document read alone", async () => {
      const restore = await replacingMain(Infinity);
      try {
        expect(serializeTree(await nativeTree(page))).toContain(
          'heading "Orders" (level 1)',
        );
      } finally {
        restore();
      }
    });
  });

  it("is not fooled by a page that shadows document.querySelector", async () => {
    // `Document` has [LegacyOverrideBuiltIns]: this <img> IS
    // `document.querySelector` to page script. The selector is resolved by
    // the browser, where the page can't stand in for it.
    await load(
      `<img name="querySelector" alt="logo"><main><h1>Orders</h1></main>`,
    );
    expect(await scoped("main")).toBe(
      ["main", '  heading "Orders" (level 1)'].join("\n"),
    );
  });
});
