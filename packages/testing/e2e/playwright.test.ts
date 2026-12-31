import path from "node:path";

import { fileURLToPath } from "node:url";

import { test, expect, type Page } from "@playwright/test";
import { pageBundleSource } from "@real-a11y-dev/browser";

import { verifyContract } from "../src/contract.js";
import { attach } from "../src/playwright.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function fixtureUrl(name: string) {
  return `file://${path.join(__dirname, name).replace(/\\/g, "/")}`;
}

// ─── Good fixture ────────────────────────────────────────────────────────────

test.describe("ghost stops in the tab sequence", () => {
  const HTML = `<div aria-hidden="true"><button>Close</button></div><button>end</button>`;

  for (const tree of ["dom", "native"] as const) {
    for (const redactInput of [false, true]) {
      test(`${tree} handle, redactInput: ${redactInput}, marks the stop`, async ({
        page,
      }) => {
        await page.setContent(HTML);
        const sn = await attach(page, { tree, redactInput });
        expect(await sn.tabSequenceSnapshot({ states: false })).toBe(
          'button "Close" [aria-hidden]\nbutton "end"',
        );
      });
    }
  }
});

test.describe("good fixture", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(fixtureUrl("fixture.html"));
  });

  test("attach() injects the bundle and returns a handle", async ({ page }) => {
    const sn = await attach(page, { tree: "dom" });
    expect(sn).toBeDefined();
    expect(typeof sn.treeSnapshot).toBe("function");
    expect(typeof sn.assertHeadingOrder).toBe("function");
  });

  test("treeSnapshot returns a non-empty string", async ({ page }) => {
    const sn = await attach(page, { tree: "dom" });
    const snapshot = await sn.treeSnapshot();
    expect(typeof snapshot).toBe("string");
    expect(snapshot.length).toBeGreaterThan(0);
    expect(snapshot).toContain("Test fixture");
    expect(snapshot).toContain("Contact form");
  });

  test("treeSnapshot in dom mode uses role names for semantic elements", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom" });
    const snapshot = await sn.treeSnapshot({ mode: "dom" });
    // DOM mode still serializes using ARIA role names (banner, main, contentinfo)
    // derived from the element's implicit role — not raw tag names.
    expect(snapshot).toContain("banner"); // <header>
    expect(snapshot).toContain("main"); // <main>
    expect(snapshot).toContain("contentinfo"); // <footer>
  });

  test("outlineSnapshot captures heading structure", async ({ page }) => {
    const sn = await attach(page, { tree: "dom" });
    const outline = await sn.outlineSnapshot();
    expect(outline).toContain("Test fixture"); // h1
    expect(outline).toContain("Contact form"); // h2
    expect(outline).toContain("Navigation links"); // h2
  });

  test("tabSequenceSnapshot lists focusable elements in order", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom" });
    const seq = await sn.tabSequenceSnapshot();
    expect(seq).toContain("Home");
    expect(seq).toContain("About");
    expect(seq).toContain("Send message");
    expect(seq).toContain("Documentation");
  });

  test("prints each stop's states block, and none with states: false", async ({
    page,
  }) => {
    await page.setContent(
      `<button aria-expanded="false">Menu</button><input type="checkbox" checked aria-label="Subscribe">`,
    );
    const sn = await attach(page, { tree: "dom" });
    const expected = [
      'button "Menu" {expanded=false}',
      'checkbox "Subscribe" {checked}',
    ];
    expect(await sn.tabSequenceSnapshot()).toBe(expected.join("\n"));
    expect(await sn.treeSnapshot()).toContain(expected[1]);
    expect(await sn.tabSequenceSnapshot({ states: false })).toBe(
      'button "Menu"\ncheckbox "Subscribe"',
    );
    expect(await sn.treeSnapshot({ states: false })).not.toContain("{");
  });

  test("withholds the choice in a sensitive combobox's popup", async ({
    page,
  }) => {
    // The DOM producer's half of the rule, in real Chromium: the popup a
    // sensitive combobox controls or owns says nothing about which option is
    // chosen, while an ordinary combobox's popup still does.
    const combobox = (label: string, attrs: string, options: string) =>
      `<input role="combobox" aria-label="${label}" aria-expanded="true" ${attrs}>` +
      `<ul role="listbox" id="${label}-list" aria-label="${label} options">${options}</ul>`;
    await page.setContent(
      "<main>" +
        combobox(
          "Month",
          'autocomplete="cc-exp-month" aria-controls="Month-list"',
          // A hidden "selected" description only the chosen option carries.
          '<li role="option" aria-selected="false">01</li>' +
            '<li role="option" aria-selected="true" aria-describedby="month-sel">03' +
            '<span id="month-sel" hidden>selected</span></li>',
        ) +
        combobox(
          "Year",
          'autocomplete="cc-exp-year" aria-owns="Year-list"',
          '<li role="option" aria-selected="true">2031</li>',
        ) +
        combobox(
          "Color",
          'aria-controls="Color-list"',
          '<li role="option" aria-selected="true">Red</li>',
        ) +
        "</main>",
    );
    const sn = await attach(page, { tree: "dom" });
    const tree = await sn.treeSnapshot();
    expect(tree).toContain('option "03"');
    expect(tree).toContain('option "2031"');
    expect(tree).not.toMatch(/option "(01|03|2031)" \{/);
    expect(tree).toContain('option "Red" {selected}');
  });

  test("withholds a sensitive popup's choice from a name built around it", async ({
    page,
  }) => {
    // A label around the field and its listbox lends the chosen option.
    const labelled = (label: string, attrs: string) =>
      `<label>${label} <input role="combobox" aria-expanded="true" aria-controls="${label}-list" ${attrs}>` +
      `<ul role="listbox" id="${label}-list"><li role="option" aria-selected="true">03</li></ul></label>`;
    await page.setContent(
      "<main>" +
        labelled("Month", 'autocomplete="cc-exp-month"') +
        labelled("Color", "") +
        "</main>",
    );
    const sn = await attach(page, { tree: "dom" });
    const tree = await sn.treeSnapshot();
    expect(tree).toContain('combobox "[redacted]"');
    expect(tree).not.toContain("Month 03");
    expect(tree).toContain('combobox "Color 03"');
  });

  test("assertHeadingOrder passes for correct structure", async ({ page }) => {
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertHeadingOrder()).resolves.toBeUndefined();
  });

  test("assertNoUnlabeledInteractive passes for fully labeled form", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertNoUnlabeledInteractive()).resolves.toBeUndefined();
  });

  test("assertLandmarkStructure passes", async ({ page }) => {
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertLandmarkStructure()).resolves.toBeUndefined();
  });

  test("assertUniqueInteractiveNames survives a form whose controls shadow its methods", async ({
    page,
  }) => {
    // Chromium hands back the `<input name="getAttribute">` for
    // `form.getAttribute`: a plain call would throw, not report.
    await page.setContent(`<main><h1>t</h1>
      <div role="listbox" aria-label="Arrival" aria-owns="a"></div>
      <form aria-label="Book">
        <input name="getAttribute" aria-label="Seat">
        <input name="parentElement" aria-label="Row">
        <input name="id" aria-label="Car">
        <div role="listbox" aria-label="Spare"><div role="option" id="a" tabindex="-1">None</div></div>
        <button>Send</button><button>Send</button>
      </form></main>`);
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertUniqueInteractiveNames()).rejects.toThrow(
      /another button is also named "Send"/,
    );
  });

  test("assertUniqueInteractiveNames passes, and throws on two of one name", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertUniqueInteractiveNames()).resolves.toBeUndefined();
    await page.setContent(
      `<main><h1>t</h1><button>Accept</button><button>Accept</button></main>`,
    );
    await expect(sn.assertUniqueInteractiveNames()).rejects.toThrow(
      /another button is also named "Accept"/,
    );
  });

  test("assertDialogsLabeled passes when dialog is hidden", async ({
    page,
  }) => {
    // The dialog is not open by default — assertDialogsLabeled should still
    // inspect it (dialog elements are in the DOM even when closed)
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertDialogsLabeled()).resolves.toBeUndefined();
  });

  test("rootSelector narrows the audit to a subtree", async ({ page }) => {
    const sn = await attach(page, { tree: "dom", rootSelector: "form" });
    const snapshot = await sn.treeSnapshot();
    // Form contents visible
    expect(snapshot).toContain("Send message");
    // Page-level heading not in form subtree
    expect(snapshot).not.toContain("Test fixture");
  });

  test("treeSnapshot is stable across multiple calls", async ({ page }) => {
    const sn = await attach(page, { tree: "dom" });
    const snap1 = await sn.treeSnapshot();
    const snap2 = await sn.treeSnapshot();
    expect(snap1).toBe(snap2);
  });

  test("treeSnapshot redacts matching accessible names", async ({ page }) => {
    // Proves a RegExp survives the marshalling across the page.evaluate()
    // boundary and redaction runs inside the page.
    const sn = await attach(page, { tree: "dom" });
    const snapshot = await sn.treeSnapshot({ redact: [/Test fixture/g] });
    expect(snapshot).not.toContain("Test fixture");
    expect(snapshot).toContain("[REDACTED]");
  });

  test("treeSnapshot prints field values only with values: true (ADR-0001)", async ({
    page,
  }) => {
    // Proves `values` survives the page.evaluate() marshalling — the adapter
    // picks option keys one by one, so a key it forgets is silently dropped.
    await page.fill("#name", "Ada Lovelace");
    const sn = await attach(page, { tree: "dom" });
    expect(await sn.treeSnapshot()).not.toContain("Ada Lovelace");
    expect(await sn.treeSnapshot({ values: true })).toContain(
      'textbox "Full name" = "Ada Lovelace"',
    );
  });
});

// ─── Native producer (attach's default, or { tree: "native" }) ──────────────
// `attach(page)` skips page-bundle injection and reads Chromium's own
// accessibility tree over CDP, then runs the same serialize/audit helpers in
// Node. Same handle shape, one telling difference: the native tree reaches a
// <video controls>'s play/scrubber/mute controls, which live in a CLOSED
// user-agent shadow root the DOM producer's in-page walk can't see. The tab
// sequence and the DOM view exist only in the page, so a native handle walks
// them there, injecting the page bundle the first time one is asked for.

/** Whether the page bundle is on the page's `window`. */
function bundleInjected(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      typeof (globalThis as Record<string, unknown>).__realA11y__ === "object",
  );
}

test.describe("the default tree", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(fixtureUrl("fixture-native.html"));
  });

  test('attach(page) reads Chromium\'s tree, as { tree: "native" } does, and injects nothing', async ({
    page,
  }) => {
    const sn = await attach(page);
    const snapshot = await sn.treeSnapshot();
    expect(snapshot).toBe(
      await (await attach(page, { tree: "native" })).treeSnapshot(),
    );
    // A <video controls>'s scrubber: only Chromium's tree has it.
    expect(snapshot).toContain("video time scrubber");
    expect(snapshot).not.toBe(
      await (await attach(page, { tree: "dom" })).treeSnapshot(),
    );
  });

  test("leaves the page as it found it until an in-page view is asked for", async ({
    page,
  }) => {
    const sn = await attach(page);
    await sn.treeSnapshot();
    await sn.outlineSnapshot();
    await sn.assertNoUnlabeledInteractive();
    expect(await bundleInjected(page)).toBe(false);
    await sn.tabSequenceSnapshot();
    expect(await bundleInjected(page)).toBe(true);
  });

  test("a tree it doesn't know is refused, not read as either", async ({
    page,
  }) => {
    await expect(
      attach(page, { tree: "Native" as unknown as "native" }),
    ).rejects.toThrow(
      '@real-a11y-dev/testing/playwright: tree must be "native" or "dom" (received "Native").',
    );
  });

  test("a Frame is refused, naming both ways to read it", async ({ page }) => {
    await page.goto(fixtureUrl("fixture-iframe-host.html"));
    const frame = page.frame({ name: "checkout" })!;
    await expect(attach(frame)).rejects.toThrow(
      /, and this target has no context\(\) to open one on, as a Frame hasn't\. Attach to its page instead: .* Or pass \{ tree: "dom" \} to read this frame's document alone\.$/,
    );
    // The page's own tree holds the frame's document.
    expect(await (await attach(page)).treeSnapshot()).toContain(
      "Payment details",
    );
    expect(
      await (await attach(frame, { tree: "dom" })).treeSnapshot(),
    ).toContain("Payment details");
  });
});

test.describe("the native handle's in-page views", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(fixtureUrl("fixture.html"));
  });

  test("tabSequenceSnapshot walks the page, as the DOM handle's does", async ({
    page,
  }) => {
    const native = await attach(page);
    const tabs = await native.tabSequenceSnapshot();
    const plain = await native.tabSequenceSnapshot({ states: false });
    const scoped = await (
      await attach(page, { rootSelector: "form" })
    ).tabSequenceSnapshot();
    // Read before the DOM handle attaches, so that its injection didn't
    // make these pass.
    const dom = await attach(page, { tree: "dom" });
    expect(tabs).toBe(await dom.tabSequenceSnapshot());
    expect(plain).toBe(await dom.tabSequenceSnapshot({ states: false }));
    expect(tabs).toContain('link "Home"');
    expect(tabs).toContain('button "Send message"');
    // `rootSelector` starts the walk at the element, as the CLI's tabs --root.
    expect(scoped).toBe(
      await (
        await attach(page, { tree: "dom", rootSelector: "form" })
      ).tabSequenceSnapshot(),
    );
    expect(scoped).not.toContain('link "Home"');
  });

  test("treeSnapshot({ mode: \"dom\" }) prints the page's DOM, as the DOM handle's does", async ({
    page,
  }) => {
    const native = await attach(page);
    const view = await native.treeSnapshot({ mode: "dom" });
    const redacted = await native.treeSnapshot({
      mode: "dom",
      redact: [/Test fixture/g],
    });
    const dom = await attach(page, { tree: "dom" });
    expect(view).toBe(await dom.treeSnapshot({ mode: "dom" }));
    expect(view).toContain("contentinfo");
    // A `RegExp` crosses into the page as its parts.
    expect(redacted).not.toContain("Test fixture");
    expect(redacted).toContain("[REDACTED]");
    // `mode: "a11y"` is the handle's own tree.
    expect(await native.treeSnapshot({ mode: "a11y" })).toBe(
      await native.treeSnapshot(),
    );
  });

  test("keeps the handle's strict mode", async ({ page }) => {
    await page.setContent(`<main>
      <h2>Draft: <span id="ed" contenteditable="true"></span></h2>
      <button aria-labelledby="ed">Send</button>
    </main>`);
    // Written at runtime, so the markup above holds no sentinel.
    await page.evaluate(() => {
      document.getElementById("ed")!.textContent = "EDITOR-" + "SECRET";
    });
    expect(await (await attach(page)).tabSequenceSnapshot()).toContain(
      'button "EDITOR-SECRET"',
    );
    const strict = await attach(page, { redactInput: true });
    const tabs = await strict.tabSequenceSnapshot();
    const view = await strict.treeSnapshot({ mode: "dom", values: true });
    expect(tabs).toContain('button "[redacted]"');
    for (const text of [tabs, view])
      expect(text).not.toContain("EDITOR-SECRET");
  });

  test("a root it can't start at is refused as the native reads refuse it", async ({
    page,
  }) => {
    const prefix = "@real-a11y-dev/testing/playwright: rootSelector";
    const nope = await attach(page, { rootSelector: "#nope" });
    for (const read of [
      () => nope.treeSnapshot(),
      () => nope.tabSequenceSnapshot(),
      () => nope.treeSnapshot({ mode: "dom" }),
    ]) {
      await expect(read()).rejects.toThrow(
        new RegExp(`^${prefix} "#nope" matched no element\\.$`),
      );
    }
    const bad = await attach(page, { rootSelector: "!!bad" });
    for (const read of [
      () => bad.treeSnapshot(),
      () => bad.tabSequenceSnapshot(),
      () => bad.treeSnapshot({ mode: "dom" }),
    ]) {
      await expect(read()).rejects.toThrow(
        new RegExp(`^${prefix} "!!bad" is not a valid CSS selector\\.$`),
      );
    }
  });

  test("injects the bundle past an element named __realA11y__", async ({
    page,
  }) => {
    // The form is `window.__realA11y__` by named access, an object with no
    // views: only the bundle may pass for the bundle.
    await page.setContent(`<main>
      <form name="__realA11y__"><label>Email <input></label><button>Join</button></form>
      <a href="#top">Top</a>
    </main>`);
    const native = await attach(page);
    const tabs = await native.tabSequenceSnapshot();
    const view = await native.treeSnapshot({ mode: "dom" });
    const dom = await attach(page, { tree: "dom" });
    expect(tabs).toBe(await dom.tabSequenceSnapshot());
    expect(tabs).toContain('button "Join"');
    expect(view).toBe(await dom.treeSnapshot({ mode: "dom" }));
  });

  test("survive a navigation, injecting the bundle again", async ({ page }) => {
    const sn = await attach(page);
    expect(await sn.tabSequenceSnapshot()).toContain('link "Home"');
    await page.goto(fixtureUrl("fixture-iframe-host.html"));
    expect(await bundleInjected(page)).toBe(false);
    const after = await sn.tabSequenceSnapshot();
    expect(after).not.toContain('link "Home"');
    expect(after).toContain("View cart");
  });
});

test.describe("native tree", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(fixtureUrl("fixture-native.html"));
  });

  test("treeSnapshot returns the document tree with landmarks and headings", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "native" });
    const snapshot = await sn.treeSnapshot();
    expect(snapshot.length).toBeGreaterThan(0);
    // Whole-document native trees synthesize a `document` root.
    expect(snapshot).toContain("document");
    expect(snapshot).toContain('heading "Native tree fixture" (level 1)');
    expect(snapshot).toContain('button "Send message"');
    expect(snapshot).toContain('navigation "Main navigation"');
  });

  test("native tree reaches UA-shadow media controls the DOM producer can't", async ({
    page,
  }) => {
    const nativeSnap = await (
      await attach(page, { tree: "native" })
    ).treeSnapshot();
    const domSnap = await (await attach(page, { tree: "dom" })).treeSnapshot();

    // The <video controls>' scrubber lives in a closed UA shadow root. Native
    // sees it; the DOM walk stops at the <video> element.
    expect(nativeSnap).toContain("slider");
    expect(nativeSnap).toContain("video time scrubber");
    expect(domSnap).not.toContain("slider");
  });

  test("assertNoUnlabeledInteractive reports an unlabeled file input", async ({
    page,
  }) => {
    // Chromium names it "Choose File" itself; the native tree reads no name.
    await page.setContent("<main><h1>t</h1><input id=f type=file></main>");
    const sn = await attach(page, { tree: "native" });
    await expect(sn.assertNoUnlabeledInteractive()).rejects.toThrow();
    await page.setContent(
      '<main><h1>t</h1><input id=f type=file aria-label="Upload CV"></main>',
    );
    await expect(
      (await attach(page, { tree: "native" })).assertNoUnlabeledInteractive(),
    ).resolves.toBeUndefined();
  });

  test("a contract line with {current=page} matches attach()'s native default tree", async ({
    page,
  }) => {
    await page.setContent(
      '<nav aria-label="Main"><a href="/" aria-current="page">x</a><a href="/b">y</a></nav>',
    );
    const sn = await attach(page);
    const text = await sn.treeSnapshot();
    expect(text).toContain('link "x" {current=page}');
    expect(verifyContract('link "x" {current=page}', text).pass).toBe(true);
    expect(verifyContract('link "y" {current=page}', text).pass).toBe(false);
  });

  test("outlineSnapshot captures heading structure", async ({ page }) => {
    const sn = await attach(page, { tree: "native" });
    const outline = await sn.outlineSnapshot();
    expect(outline).toContain("Native tree fixture"); // h1
    expect(outline).toContain("Contact form"); // h2
  });

  test("assertHeadingOrder passes for correct structure", async ({ page }) => {
    const sn = await attach(page, { tree: "native" });
    await expect(sn.assertHeadingOrder()).resolves.toBeUndefined();
  });

  test("assertLandmarkStructure passes", async ({ page }) => {
    const sn = await attach(page, { tree: "native" });
    await expect(sn.assertLandmarkStructure()).resolves.toBeUndefined();
  });

  test("assertUniqueInteractiveNames passes, and throws on two of one name", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "native" });
    await expect(sn.assertUniqueInteractiveNames()).resolves.toBeUndefined();
    await page.setContent(
      `<main><h1>t</h1><button>Accept</button><button>Accept</button></main>`,
    );
    await expect(sn.assertUniqueInteractiveNames()).rejects.toThrow(
      /another button is also named "Accept"/,
    );
  });

  test("assertUniqueInteractiveNames leaves the controls Chromium draws to themselves", async ({
    page,
  }) => {
    // Each player and each date or time field brings its own "play", "mute",
    // "Show date picker" in a user-agent shadow root, which no author can
    // rename: two of them on one page are not a finding.
    await page.setContent(`<main><h1>t</h1>
      <video controls aria-label="One" src="data:video/mp4;base64,AAAA"></video>
      <video controls aria-label="Two" src="data:video/mp4;base64,AAAA"></video>
      <label>Start <input type="date"></label><label>End <input type="date"></label>
      <label>From <input type="time"></label><label>To <input type="time"></label>
    </main>`);
    const sn = await attach(page, { tree: "native" });
    // Some Chromium builds say the name twice ("Show date picker Show date
    // picker"), as they do the fields' "Day Day".
    expect(await sn.treeSnapshot()).toMatch(/button "Show date picker/);
    await expect(sn.assertUniqueInteractiveNames()).resolves.toBeUndefined();
  });

  test("assertNoUnlabeledInteractive passes over the UA-shadow media controls", async ({
    page,
  }) => {
    // The native tree surfaces the <video controls> UA-shadow controls (play,
    // scrubber, "show more"), which the DOM producer never sees — so this
    // assertion runs over interactive nodes DOM-mode audits can't reach. Chromium
    // names its media controls (a UA accessibility guarantee), so a fully labeled
    // page still passes in native mode. This locks that in: a future Chromium that
    // shipped an unnamed control would trip here rather than silently in a
    // consumer's suite.
    const sn = await attach(page, { tree: "native" });
    await expect(sn.assertNoUnlabeledInteractive()).resolves.toBeUndefined();
  });

  test("rootSelector scopes the snapshot to the element and what it holds", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "native", rootSelector: "main" });
    const snapshot = await sn.treeSnapshot();
    expect(snapshot.split("\n")[0]).toBe("main");
    expect(snapshot).toContain('heading "Native tree fixture" (level 1)');
    expect(snapshot).toContain('button "Send message"');
    // Chromium's own controls inside the root come with it.
    expect(snapshot).toContain("video time scrubber");
    // The page around the root is gone, and so is the `document` row.
    expect(snapshot).not.toContain("navigation");
    expect(snapshot).not.toContain("contentinfo");
    expect(snapshot).not.toContain("document");
    expect(await sn.outlineSnapshot()).toBe(
      ["h1 Native tree fixture", "  h2 Contact form"].join("\n"),
    );
  });

  test("a root with no row of its own prints what it holds, as the DOM tree does", async ({
    page,
  }) => {
    await page.setContent(
      `<header><button>Menu</button></header>
       <div id="app"><h1>Orders</h1><button>New order</button></div>`,
    );
    const native = await (
      await attach(page, { tree: "native", rootSelector: "#app" })
    ).treeSnapshot();
    expect(native).toBe(
      ['heading "Orders" (level 1)', 'button "New order"'].join("\n"),
    );
    expect(native).toBe(
      await (
        await attach(page, { tree: "dom", rootSelector: "#app" })
      ).treeSnapshot(),
    );
  });

  test("the assertions read the scoped tree, not the page around it", async ({
    page,
  }) => {
    // An unlabeled button in the header, and a labeled page inside <main>.
    await page.setContent(
      `<header><button></button></header>
       <main><h1>Orders</h1><button>New order</button></main>`,
    );
    await expect(
      (await attach(page, { tree: "native" })).assertNoUnlabeledInteractive(),
    ).rejects.toThrow();
    const main = await attach(page, { tree: "native", rootSelector: "main" });
    await expect(main.assertNoUnlabeledInteractive()).resolves.toBeUndefined();
    await expect(main.assertHeadingOrder()).resolves.toBeUndefined();
    await expect(main.assertLandmarkStructure()).resolves.toBeUndefined();
    const header = await attach(page, {
      tree: "native",
      rootSelector: "header",
    });
    await expect(header.assertNoUnlabeledInteractive()).rejects.toThrow();
  });

  test("a scoped handle never passes a check about the page, with either tree", async ({
    page,
  }) => {
    // The page has an <h1> and a <main>; the root holds neither. A scoped
    // tree can't say the page lacks them, and can't pass the check either.
    await page.setContent(
      `<main><h1>Orders</h1></main>
       <aside id="card"><h2>Card</h2><h3>Details</h3></aside>`,
    );
    const why =
      "the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.";
    for (const tree of ["dom", "native"] as const) {
      const card = await attach(page, { tree, rootSelector: "#card" });
      await expect(card.assertHeadingOrder(), tree).rejects.toThrow(
        `Not checked: Missing <h1> — ${why}`,
      );
      await expect(card.assertLandmarkStructure(), tree).rejects.toThrow(
        `Not checked: Missing <main> — ${why}`,
      );
      // The whole page answers, and passes.
      const whole = await attach(page, { tree });
      await expect(whole.assertHeadingOrder(), tree).resolves.toBeUndefined();
      await expect(
        whole.assertLandmarkStructure(),
        tree,
      ).resolves.toBeUndefined();
    }
  });

  test("an explicit body is the whole document, as leaving rootSelector out", async ({
    page,
  }) => {
    const whole = await (await attach(page, { tree: "native" })).treeSnapshot();
    const body = await (
      await attach(page, { tree: "native", rootSelector: "body" })
    ).treeSnapshot();
    expect(body).toBe(whole);
  });

  test("a rootSelector that matches nothing rejects, worded as with the DOM tree", async ({
    page,
  }) => {
    const message =
      '@real-a11y-dev/testing/playwright: rootSelector "#nope" matched no element.';
    const native = await attach(page, {
      tree: "native",
      rootSelector: "#nope",
    });
    await expect(native.treeSnapshot()).rejects.toThrow(message);
    await expect(native.assertHeadingOrder()).rejects.toThrow(message);
    const dom = await attach(page, { tree: "dom", rootSelector: "#nope" });
    await expect(dom.treeSnapshot()).rejects.toThrow(message);
  });

  test("a rootSelector that is not a selector rejects", async ({ page }) => {
    const sn = await attach(page, { tree: "native", rootSelector: "!!bad" });
    await expect(sn.treeSnapshot()).rejects.toThrow(
      '@real-a11y-dev/testing/playwright: rootSelector "!!bad" is not a valid CSS selector.',
    );
  });

  test("a scoped tree withholds a sensitive value as the whole one does", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const pw = document.createElement("input");
      pw.type = "password";
      pw.setAttribute("aria-label", "Password");
      pw.value = "PW-SECRET-hunter2";
      document.querySelector("form")!.append(pw);
    });
    const sn = await attach(page, { tree: "native", rootSelector: "form" });
    const withValues = await sn.treeSnapshot({ values: true });
    expect(withValues).toContain('textbox "Password" = "[redacted]"');
    expect(withValues).not.toContain("PW-SECRET");
  });

  test("a field's value is in the tree, printed only when a snapshot asks (ADR-0001)", async ({
    page,
  }) => {
    await page.fill("#name", "Ada Lovelace");
    // A password field, filled — its value must never print, nor its length.
    await page.evaluate(() => {
      const pw = document.createElement("input");
      pw.type = "password";
      pw.setAttribute("aria-label", "Password");
      pw.value = "PW-SECRET-hunter2";
      document.querySelector("form")!.append(pw);
    });
    const sn = await attach(page, { tree: "native" });

    // Snapshot helpers are opt-in, so committed snapshots don't churn.
    expect(await sn.treeSnapshot()).not.toContain("Ada Lovelace");

    const withValues = await sn.treeSnapshot({ values: true });
    expect(withValues).toContain('textbox "Full name" = "Ada Lovelace"');
    expect(withValues).toContain('textbox "Password" = "[redacted]"');
    expect(withValues).not.toContain("PW-SECRET");
    expect(withValues).not.toContain("•");

    const strict = await (
      await attach(page, { tree: "native", redactInput: true })
    ).treeSnapshot({ values: true });
    expect(strict).toMatch(/textbox "Full name"( \[focused\])?\n/);
    expect(strict).not.toContain("Ada Lovelace");
    expect(strict).not.toContain("[redacted]");
  });
});

// ─── Bad fixture (assertions must fail) ──────────────────────────────────────

test.describe("bad fixture — assertions should throw", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(fixtureUrl("fixture-bad.html"));
  });

  test("assertHeadingOrder throws on missing h1", async ({ page }) => {
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertHeadingOrder()).rejects.toThrow();
  });

  test("assertNoUnlabeledInteractive throws on unlabeled button", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertNoUnlabeledInteractive()).rejects.toThrow();
  });

  test("assertLandmarkStructure throws on missing main", async ({ page }) => {
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertLandmarkStructure()).rejects.toThrow();
  });

  test("assertDialogsLabeled throws on unlabeled open dialog", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom" });
    await expect(sn.assertDialogsLabeled()).rejects.toThrow();
  });

  test("the assertions still run in strict mode, over the strict tree", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom", redactInput: true });
    await expect(sn.assertHeadingOrder()).rejects.toThrow(/h1/i);
    await expect(sn.assertNoUnlabeledInteractive()).rejects.toThrow();
    await expect(sn.assertLandmarkStructure()).rejects.toThrow();
    await expect(sn.assertDialogsLabeled()).rejects.toThrow();
  });
});

// ─── Contenteditable rich-text widgets (Slack-shaped) ────────────────────────
// Real rich editors (Slack, Notion, Google Docs, Quill/ProseMirror/Lexical)
// build their textbox/combobox on a contenteditable <div>, not a native
// <input>. These assert the extractor sees them as the right ARIA widgets.

test.describe("contenteditable rich-text widgets", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(fixtureUrl("fixture-contenteditable.html"));
  });

  test("a contenteditable role=textbox serializes as a textbox (Slack message box)", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom" });
    const snapshot = await sn.treeSnapshot();
    expect(snapshot).toContain('textbox "Message to general"');
  });

  test("an editable (contenteditable) combobox serializes as a combobox (Slack search)", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom" });
    const snapshot = await sn.treeSnapshot();
    expect(snapshot).toContain('combobox "Search"');
  });

  test("native mode shows what was typed into the message box, and redactInput withholds it", async ({
    page,
  }) => {
    // Quill keeps the draft in the editor's own <p>, as every model-driven
    // editor does. A screen reader reads that draft, so native mode shows it
    // by default (ADR-0001) — as the box's value and in the paragraph inside.
    // The strict mode (the CLI's --redact-input, MCP's
    // REAL_A11Y_REDACT_INPUT) withholds all of it.
    await page.evaluate(() => {
      document.querySelector(
        '[aria-label="Message to general"] p',
      )!.textContent = "draft EDITOR-SECRET";
    });

    const native = await (
      await attach(page, { tree: "native" })
    ).treeSnapshot({ values: true });
    expect(native).toContain(
      'textbox "Message to general" = "draft EDITOR-SECRET"',
    );

    const strict = await (
      await attach(page, { tree: "native", redactInput: true })
    ).treeSnapshot({ values: true });
    expect(strict).toContain('textbox "Message to general"');
    expect(strict).not.toContain("EDITOR-SECRET");

    // The DOM tree shows it too, by default, and withholds it in strict mode:
    // in every view the handle has, not only the tree.
    expect(
      await (await attach(page, { tree: "dom" })).treeSnapshot(),
    ).toContain("EDITOR-SECRET");
    const domStrict = await attach(page, { tree: "dom", redactInput: true });
    const views = [
      await domStrict.treeSnapshot({ values: true }),
      await domStrict.treeSnapshot({ mode: "dom", values: true }),
      await domStrict.tabSequenceSnapshot(),
      await domStrict.outlineSnapshot(),
    ];
    for (const view of views) expect(view).not.toContain("EDITOR-SECRET");
    expect(views[0]).toContain('textbox "Message to general"');
  });

  test("strict mode on the DOM tree withholds a whole name built from typed text", async ({
    page,
  }) => {
    await page.setContent(`<main>
      <h2>Draft: <span id="ed" contenteditable="true"></span></h2>
      <button aria-labelledby="ed">Send</button>
    </main>`);
    // Written at runtime, so the markup above holds no sentinel.
    await page.evaluate(() => {
      document.getElementById("ed")!.textContent = "EDITOR-" + "SECRET";
    });

    const loose = await attach(page, { tree: "dom" });
    expect(await loose.treeSnapshot()).toContain(
      'heading "Draft: EDITOR-SECRET" (level 2)',
    );
    expect(await loose.tabSequenceSnapshot()).toContain(
      'button "EDITOR-SECRET"',
    );

    const strict = await attach(page, { tree: "dom", redactInput: true });
    const tree = await strict.treeSnapshot({ values: true });
    const tabs = await strict.tabSequenceSnapshot();
    expect(tree).toContain('heading "[redacted]" (level 2)');
    expect(tree).toContain('button "[redacted]"');
    expect(tabs).toContain('button "[redacted]"');
    for (const view of [tree, tabs, await strict.outlineSnapshot()]) {
      expect(view).not.toContain("EDITOR-SECRET");
    }
  });

  test("strict mode on the DOM tree holds for assertion messages, locators included", async ({
    page,
  }) => {
    // A skipped level quotes the heading's name, and an unlabeled link is
    // located by the nearest id and its href: inside an editor, an id some
    // editors derive from a heading's text and a URL the user pasted.
    await page.setContent(`<main><h1>Inbox</h1>
      <div id="ed" contenteditable="true" aria-label="Message">
        <h3></h3><p><a></a></p>
      </div>
    </main>`);
    // Written at runtime, so the markup above holds no sentinel.
    await page.evaluate(() => {
      const secret = "EDITOR-" + "SECRET";
      const h3 = document.querySelector("h3")!;
      h3.textContent = `${secret} plan`;
      h3.id = `${secret}-plan`;
      document.querySelector("p")!.id = `${secret}-para`;
      document.querySelector("a")!.href = `https://intranet.test/${secret}`;
    });
    const messages = async (handle: Awaited<ReturnType<typeof attach>>) =>
      Promise.all(
        [
          () => handle.assertHeadingOrder(),
          () => handle.assertNoUnlabeledInteractive(),
        ].map((assert) =>
          assert().then(
            () => "passed",
            (error: Error) => error.message,
          ),
        ),
      );

    const [looseOrder, looseLink] = await messages(
      await attach(page, { tree: "dom" }),
    );
    // The checks bite: by default both messages carry the sentinel.
    expect(looseOrder).toContain('"EDITOR-SECRET plan" is h3');
    expect(looseLink).toContain("EDITOR-SECRET");

    const [order, link] = await messages(
      await attach(page, { tree: "dom", redactInput: true }),
    );
    expect(order).toContain('"[redacted]" is h3');
    expect(link).toMatch(/Unlabeled interactive element: link <a>/);
    expect(link).toContain("#ed > ");
    for (const message of [order, link])
      expect(message).not.toContain("EDITOR-SECRET");
  });

  test("strict mode on an assertion does not rest on the page's own String methods", async ({
    page,
  }) => {
    // Whether a call is an assertion, which reads a strict tree, or a view is
    // settled before the call crosses into the page. A page that redefines a
    // string method must not turn the one into the other.
    await page.setContent(`<main><h1>Inbox</h1>
      <div contenteditable="true" aria-label="Message"><h3></h3></div>
    </main>`);
    await page.evaluate(() => {
      document.querySelector("h3")!.textContent = "EDITOR-" + "SECRET plan";
      String.prototype.endsWith = () => true;
      String.prototype.startsWith = () => true;
      String.prototype.includes = () => true;
    });
    for (const tree of ["dom", "native"] as const) {
      const sn = await attach(page, { tree, redactInput: true });
      const message = await sn.assertHeadingOrder().then(
        () => "passed",
        (error: Error) => error.message,
      );
      expect(message, tree).toContain("is h3");
      expect(message, tree).not.toContain("EDITOR-SECRET");
    }
  });

  test("strict mode on the DOM tree treats a designMode document as one editor", async ({
    page,
  }) => {
    await page.setContent(`<main><button id="b"></button></main>`);
    await page.evaluate(() => {
      document.getElementById("b")!.textContent = "DESIGN-" + "SECRET";
      document.designMode = "on";
    });
    expect(
      await (await attach(page, { tree: "dom" })).treeSnapshot(),
    ).toContain('button "DESIGN-SECRET"');
    const strict = await (
      await attach(page, { tree: "dom", redactInput: true })
    ).treeSnapshot();
    expect(strict).toContain('button "[redacted]"');
    expect(strict).not.toContain("DESIGN-SECRET");
  });

  test("a native <input role=combobox> serializes as a combobox (W3C APG example shape)", async ({
    page,
  }) => {
    const sn = await attach(page, { tree: "dom" });
    const snapshot = await sn.treeSnapshot();
    expect(snapshot).toContain('combobox "State"');
  });
});

// ─── Injection + root resolution hardening ───────────────────────────────────

test.describe("strict CSP page", () => {
  test("attach() injects the bundle despite a strict Content-Security-Policy", async ({
    page,
  }) => {
    // This fixture sends `script-src 'self'` (no 'unsafe-inline'), so appending
    // an inline <script> — what `addScriptTag({ content })` does — is blocked.
    // Evaluating the bundle source instead is not subject to page CSP, which is
    // what makes auditing a production-like deployment possible at all.
    await page.goto(fixtureUrl("fixture-csp.html"));
    const sn = await attach(page, { tree: "dom" });
    const snapshot = await sn.treeSnapshot();
    expect(snapshot).toContain("CSP page");
  });
});

test.describe("a page whose named elements shadow DOM methods", () => {
  // `Document` and `<form>` have [LegacyOverrideBuiltIns]: `<img
  // name="getElementById">` makes `document.getElementById` the image, and
  // `<input name="getAttribute">` makes `form.getAttribute` the input. jsdom
  // does not implement that override, so core's unit tests simulate it; this
  // is Chromium's.
  test("names a control through aria-labelledby when the document's getElementById is shadowed", async ({
    page,
  }) => {
    // Every aria-labelledby / -describedby element on the page was dropped.
    await page.setContent(`<main>
      <img name="getElementById" alt="">
      <span id="lbl">Save draft</span>
      <button aria-labelledby="lbl">x</button>
    </main>`);
    const sn = await attach(page, { tree: "dom" });
    expect(await sn.treeSnapshot()).toContain('button "Save draft"');
  });

  test("extracts at all when the document's querySelectorAll is shadowed", async ({
    page,
  }) => {
    await page.setContent(
      `<main><img name="querySelectorAll" alt=""><button>Go</button></main>`,
    );
    const sn = await attach(page, { tree: "dom" });
    expect(await sn.treeSnapshot()).toContain('button "Go"');
  });

  test("extracts a subtree when a form elsewhere shadows its own getAttribute", async ({
    page,
  }) => {
    // A `<form role="search">` is an overlay-scan candidate for any root that
    // is not the whole page; one that cannot be read aborted the extraction.
    await page.setContent(`
      <form role="search"><input name="getAttribute" aria-label="Query"></form>
      <main id="app"><button>Go</button></main>`);
    const sn = await attach(page, { tree: "dom", rootSelector: "#app" });
    expect(await sn.treeSnapshot()).toContain('button "Go"');
  });

  // The adapter resolves the audit root in the page before core ever runs, so
  // a shadowed `document.querySelector` rejected every call — even with no
  // rootSelector, since the default is the literal selector "body".
  const SHADOWED_QUERY_SELECTOR = `<main>
      <img name="querySelector" alt="">
      <label for="email">Email</label>
      <input id="email" type="email">
    </main>`;

  test("resolves the audit root for treeSnapshot when the document's querySelector is shadowed", async ({
    page,
  }) => {
    await page.setContent(SHADOWED_QUERY_SELECTOR);
    const sn = await attach(page, { tree: "dom" });
    expect(await sn.treeSnapshot()).toContain('textbox "Email"');
  });

  test("resolves the audit root for the other helpers when the document's querySelector is shadowed", async ({
    page,
  }) => {
    // Every helper but treeSnapshot shares one in-page lookup.
    await page.setContent(SHADOWED_QUERY_SELECTOR);
    const sn = await attach(page, { tree: "dom" });
    expect(await sn.tabSequenceSnapshot()).toContain('textbox "Email"');
    await sn.assertNoUnlabeledInteractive();
  });

  test("reads above a root inside a form whose control shadows nodeType", async ({
    page,
  }) => {
    // `form.nodeType` is the hidden input, not 1, so every walk up from the
    // root took the form for no element and stopped below it: the header read
    // as the page's banner, and a link in the editable form as a tab stop.
    await page.setContent(`<main>
      <form contenteditable="true" aria-label="Note">
        <input type="hidden" name="nodeType">
        <div id="panel">
          <header>Order summary</header>
          <a href="/help">Help</a>
          <button>Save</button>
        </div>
      </form>
    </main>`);
    const sn = await attach(page, { tree: "dom", rootSelector: "#panel" });
    expect(await sn.treeSnapshot()).not.toContain("banner");
    const tabs = await sn.tabSequenceSnapshot();
    expect(tabs).toContain('button "Save"');
    expect(tabs).not.toContain('link "Help"');
  });
});

test.describe("a form whose control is named nodeType", () => {
  // `<input name="nodeType">` makes `form.nodeType` that input, not 1, and the
  // DOM walk kept a child by testing `nodeType === 1`: it took the form for no
  // element at all and dropped it with everything inside it. jsdom has no
  // named-property override, and its own selector engine cannot read such a
  // form once a test forces one, so core's unit tests stop short of a full
  // extraction. This is the full one, in Chromium.
  const PAY_FORM = `<main>
      <form aria-label="Pay">
        <input type="hidden" name="nodeType">
        <label>Card <input></label>
        <button>Pay</button>
      </form>
    </main>`;

  test("treeSnapshot keeps the form and what is inside it", async ({
    page,
  }) => {
    await page.setContent(PAY_FORM);
    const sn = await attach(page, { tree: "dom" });
    const snapshot = await sn.treeSnapshot();
    expect(snapshot).toContain('form "Pay"');
    expect(snapshot).toContain('textbox "Card"');
    expect(snapshot).toContain('button "Pay"');
  });

  test("tabSequenceSnapshot lists the controls inside it", async ({ page }) => {
    await page.setContent(PAY_FORM);
    const sn = await attach(page, { tree: "dom" });
    const tabs = await sn.tabSequenceSnapshot();
    expect(tabs).toContain('textbox "Card"');
    expect(tabs).toContain('button "Pay"');
  });

  test("names a heading from the text inside such a form", async ({ page }) => {
    await page.setContent(
      `<main><h2>Checkout <form><input type="hidden" name="nodeType"><span>now</span></form></h2></main>`,
    );
    const sn = await attach(page, { tree: "dom" });
    expect(await sn.treeSnapshot()).toContain('heading "Checkout now"');
  });

  test("names the heading from the form's text when it also shadows getAttribute", async ({
    page,
  }) => {
    // Inside the form, the name walk calls the form's `getAttribute`, which a
    // second control shadows. That throw once cost the heading, not just the form.
    await page.setContent(
      `<main><h2>Checkout <form><input type="hidden" name="nodeType"><input type="hidden" name="getAttribute"><span>now</span></form></h2></main>`,
    );
    const sn = await attach(page, { tree: "dom" });
    expect(await sn.treeSnapshot()).toContain('heading "Checkout now"');
  });
});

test.describe("rootSelector that matches nothing", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(fixtureUrl("fixture.html"));
  });

  test("treeSnapshot rejects instead of silently auditing the whole body", async ({
    page,
  }) => {
    const sn = await attach(page, {
      tree: "dom",
      rootSelector: "#does-not-exist",
    });
    await expect(sn.treeSnapshot()).rejects.toThrow(/#does-not-exist/);
  });

  test("assertions reject instead of running against the whole body", async ({
    page,
  }) => {
    // Same contract on the path that every assertion helper routes
    // through — a typo'd selector must not quietly pass by auditing everything.
    const sn = await attach(page, {
      tree: "dom",
      rootSelector: "#does-not-exist",
    });
    await expect(sn.assertHeadingOrder()).rejects.toThrow(/matched no element/);
  });
});

// ─── iframe content ──────────────────────────────────────────────────────────

test.describe("iframe content", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(fixtureUrl("fixture-iframe-host.html"));
  });

  test("a host-page audit does NOT see inside the iframe", async ({ page }) => {
    // The frame's unlabeled button would fail assertNoUnlabeledInteractive if it
    // were traversed — it isn't, so the host audit passes and the snapshot omits
    // the frame's content. This is the documented false-pass risk.
    const sn = await attach(page, { tree: "dom" });
    await sn.assertNoUnlabeledInteractive(); // clean at the host level
    const snapshot = await sn.treeSnapshot();
    expect(snapshot).toContain("View cart");
    // The iframe itself appears (named by its title), but its *contents* don't.
    expect(snapshot).not.toContain("Payment details"); // the frame's <h1>
  });

  test("attaching to the Frame audits the iframe's own document", async ({
    page,
  }) => {
    const frame = page.frame({ name: "checkout" });
    expect(frame).not.toBeNull();
    const inner = await attach(frame!, { tree: "dom" });
    // Now the frame's unlabeled button is in scope and gets caught.
    await expect(inner.assertNoUnlabeledInteractive()).rejects.toThrow(
      /unlabeled/i,
    );
    expect(await inner.treeSnapshot()).toContain("Payment details");
  });
});

// ─── navigation ──────────────────────────────────────────────────────────────

test.describe("navigation", () => {
  test("the handle keeps working after the page navigates", async ({
    page,
  }) => {
    await page.goto(fixtureUrl("fixture.html"));
    const sn = await attach(page, { tree: "dom" });
    expect(await sn.treeSnapshot()).toContain("Test fixture");

    // The bundle lives on window and a navigation wipes it. attach() registered
    // an init script, so the new document re-injects it — no re-attach needed.
    await page.goto(fixtureUrl("fixture-iframe-host.html"));
    const after = await sn.treeSnapshot();
    expect(after).toContain("Store");
    expect(after).not.toContain("Test fixture");
  });
});

// ─── injected bundle hygiene ─────────────────────────────────────────────────

test.describe("injected bundle", () => {
  test("ships no sourceMappingURL (would 404 against the target page)", () => {
    // The bundle is injected as inline source, so a trailing
    // `//# sourceMappingURL=…` resolves relative to the page under test and
    // 404s. Assert on the bundle text — deterministic, and pretest:e2e just
    // rebuilt it.
    //
    // Reads the SOURCE, not a path: `@real-a11y-dev/browser` is private and
    // inlined into this package, so a path computed from its `import.meta.url`
    // would point inside THIS dist, where the file is not.
    expect(pageBundleSource()).not.toContain("sourceMappingURL");
  });
});
