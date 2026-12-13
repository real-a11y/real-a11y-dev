/**
 * End-to-end: a real MCP client drives the server, which drives a real headless
 * Chromium, injects the page-bundle, and audits a live page. Exercises the full
 * chain that the unit tests fake out. Requires a Chromium binary
 * (`npx playwright install chromium`); run via `pnpm test:e2e`.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BrowserSession } from "@real-a11y-dev/browser";
import { describe, it, expect, beforeAll, afterAll } from "vitest";

import { buildServer } from "../src/server.js";

const session = new BrowserSession({ headless: true });
let client: Client;

function textOf(res: { content: { type: string; text?: string }[] }): string {
  return res.content.map((c) => c.text ?? "").join("");
}

function dataUrl(html: string): string {
  return "data:text/html," + encodeURIComponent(html);
}

beforeAll(async () => {
  const server = buildServer(session);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "e2e", version: "0.0.0" });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
});

afterAll(async () => {
  await session.close();
});

describe("MCP end-to-end against a real browser", () => {
  it("audits a page and finds exactly the real defects", async () => {
    const html = `<!doctype html><html><head><title>E2E</title></head><body>
      <main>
        <h1>Title</h1>
        <h3>Skips h2</h3>
        <button></button>
        <input aria-label="Search" />
        <a href="#">Docs</a>
      </main>
    </body></html>`;

    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });

    const res = await client.callTool({ name: "audit_page", arguments: {} });
    const out = textOf(res);

    // Two real defects, and nothing spurious for the labeled input/link.
    expect(out).toMatch(/no-unlabeled-interactive/);
    expect(out).toMatch(/heading-order/);
    const json = out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1);
    const parsed = JSON.parse(json);
    expect(parsed.summary.total).toBe(2);
    expect(parsed.findings.map((f: { rule: string }) => f.rule).sort()).toEqual(
      ["heading-order", "no-unlabeled-interactive"],
    );
    // The unlabeled control carries a locator so it can be found and fixed.
    const unlabeled = parsed.findings.find(
      (f: { rule: string }) => f.rule === "no-unlabeled-interactive",
    );
    expect(unlabeled.locator).toMatch(/button/);
  });

  it("returns the semantic tree and heading outline", async () => {
    const tree = textOf(
      await client.callTool({ name: "get_semantic_tree", arguments: {} }),
    );
    expect(tree).toMatch(/button/);
    expect(tree).toMatch(/textbox "Search"/);

    const outline = textOf(
      await client.callTool({ name: "get_heading_outline", arguments: {} }),
    );
    expect(outline).toMatch(/h1 Title/);
    expect(outline).toMatch(/h3 Skips h2/);
  });

  it("inspect_page returns one internally-consistent snapshot", async () => {
    const out = textOf(
      await client.callTool({ name: "inspect_page", arguments: {} }),
    );
    // Findings, tree, outline, and tab order all from a single extraction.
    expect(out).toMatch(/Single-extraction snapshot/);
    expect(out).toMatch(/no-unlabeled-interactive/);
    expect(out).toMatch(/heading-order/);
    // Consistency: a heading the outline reports must also exist in the tree.
    expect(out).toMatch(/## Semantic tree/);
    expect(out).toMatch(/heading "Title"/); // in the tree section
    expect(out).toMatch(/h1 Title/); // in the outline section
    expect(out).toMatch(/textbox "Search"/); // labeled input, not flagged
  });

  it("lists a block of text beside other content as a generic, with includeGeneric", async () => {
    // A `<div>` of text is an unnamed generic in Chromium's tree, kept now
    // beside other content and named from its own text. Generics print only
    // when asked for.
    await client.callTool({
      name: "open_page",
      arguments: {
        url: dataUrl(
          `<main><ul><li><a href="#ws"><h2>Window Splitter</h2></a>` +
            `<div>A window splitter is a moveable separator.</div></li></ul>` +
            `<div>Loose block</div><button>Save</button></main>`,
        ),
      },
    });
    const plain = textOf(
      await client.callTool({ name: "get_semantic_tree", arguments: {} }),
    );
    expect(plain).toMatch(/heading "Window Splitter"/);
    expect(plain).not.toMatch(/generic/);

    const withGeneric = textOf(
      await client.callTool({
        name: "get_semantic_tree",
        arguments: { includeGeneric: true },
      }),
    );
    expect(withGeneric).toContain(
      'generic "A window splitter is a moveable separator."',
    );
    expect(withGeneric).toContain('generic "Loose block"');
  });

  it("prints {…} blocks by default, and none with states: false", async () => {
    const html =
      "<!doctype html><title>States</title><main>" +
      '<input type="checkbox" checked aria-label="Subscribe">' +
      '<button aria-expanded="false">Menu</button>' +
      "</main>";
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    for (const name of ["get_semantic_tree", "get_tab_order"]) {
      const on = textOf(await client.callTool({ name, arguments: {} }));
      expect(on, name).toContain('checkbox "Subscribe" {checked}');
      expect(on, name).toContain('button "Menu" {expanded=false}');
      const off = textOf(
        await client.callTool({ name, arguments: { states: false } }),
      );
      expect(off, name).toContain('checkbox "Subscribe"');
      expect(off, name).not.toContain("{checked");
      expect(off, name).not.toContain("{expanded");
    }
    await client.callTool({
      name: "checkpoint_findings",
      arguments: { name: "no-blocks", states: false },
    });
    const artifact = JSON.parse(
      textOf(
        await client.callTool({
          name: "export_checkpoint",
          arguments: { name: "no-blocks" },
        }),
      ),
    ) as { meta: { states?: boolean }; pages: { tree: string }[] };
    expect(artifact.meta.states).toBeUndefined();
    expect(artifact.pages[0]!.tree).toContain('checkbox "Subscribe"');
    expect(artifact.pages[0]!.tree).not.toContain("{checked");
  });

  it("extracts under a Trusted Types CSP that blocks addScriptTag", async () => {
    // `require-trusted-types-for 'script'` blocks `<script>.text` assignment
    // (the old addScriptTag path). Injection via page.evaluate must still work.
    const html = `<!doctype html><html><head>
      <meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">
      <title>Secured</title></head><body><main>
        <h1>Secured page</h1>
        <button aria-label="Go">Go</button>
      </main></body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    const tree = textOf(
      await client.callTool({ name: "get_semantic_tree", arguments: {} }),
    );
    expect(tree).toMatch(/heading "Secured page"/);
    expect(tree).toMatch(/button "Go"/);
  });

  it("emulates a device so the tree reflects the mobile layout", async () => {
    // Responsive page: desktop shows the full nav, mobile shows a hamburger.
    const html = `<!doctype html><html><head><title>Responsive</title>
      <meta name="viewport" content="width=device-width, initial-scale=1"><style>
      .desktop-nav { display: block; }
      .hamburger { display: none; }
      @media (max-width: 600px) {
        .desktop-nav { display: none; }
        .hamburger { display: block; }
      }
    </style></head><body><main>
      <nav class="desktop-nav" aria-label="Primary">
        <a href="#a">Products</a><a href="#b">Pricing</a>
      </nav>
      <button class="hamburger" aria-label="Open menu">=</button>
      <h1>Home</h1>
    </main></body></html>`;
    const url = dataUrl(html);

    await client.callTool({ name: "open_page", arguments: { url } });
    const desktop = textOf(
      await client.callTool({ name: "get_semantic_tree", arguments: {} }),
    );

    await client.callTool({
      name: "open_page",
      arguments: { url, device: "iPhone 13" },
    });
    const mobile = textOf(
      await client.callTool({ name: "get_semantic_tree", arguments: {} }),
    );

    // Same URL, different extracted tree — the whole point.
    expect(desktop).toMatch(/link "Products"/);
    expect(desktop).not.toMatch(/Open menu/);
    expect(mobile).toMatch(/button "Open menu"/);
    expect(mobile).not.toMatch(/Products/);
  });

  it("list_elements returns a filtered, located category", async () => {
    const html = `<!doctype html><html><head><title>x</title></head><body><main>
      <a id="a1" href="/one">One</a><a href="/two">Two</a>
      <button>Go</button><img alt="Logo">
    </main></body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });

    const links = textOf(
      await client.callTool({
        name: "list_elements",
        arguments: { filter: "link" },
      }),
    );
    expect(links).toMatch(/link "One"/);
    expect(links).toMatch(/link "Two"/);
    expect(links).not.toMatch(/button|img/);
    expect(links).toContain("#a1"); // locator

    const images = textOf(
      await client.callTool({
        name: "list_elements",
        arguments: { filter: "image" },
      }),
    );
    expect(images).toMatch(/img "Logo"/);
  });

  it("get_tab_order still errors clearly when rootSelector matches no element", async () => {
    const html = `<!doctype html><html><head><title>x</title></head>
      <body><main><h1>Here</h1></main></body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    // get_tab_order is the one tool that still runs in the page and still takes
    // a rootSelector — so it is the one that can still miss.
    const res = await client.callTool({
      name: "get_tab_order",
      arguments: { rootSelector: "#does-not-exist" },
    });
    // A missing root is an actionable error, not a silently-empty view, and
    // it is the page's answer alone: no Playwright prefix, no stack frames.
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(
      /^rootSelector "#does-not-exist" matched no element on the page\. Pass a CSS selector/,
    );
    expect(textOf(res)).not.toMatch(/page\.evaluate|\bat eval\b/);
  });

  it("get_tab_order stops at each editor, never at a link typed into one", async () => {
    const html = `<!doctype html><html><head><title>Composer</title></head><body>
      <main>
        <div contenteditable="true" role="textbox" aria-label="Message">
          <p>Reset link: <a href="https://x.test/reset?token=abc123">https://x.test/reset?token=abc123</a></p>
          <p>cc <a contenteditable="false" href="/u/alice" aria-label="Mention Alice">@alice</a></p>
        </div>
        <div contenteditable="true">my password is hunter2</div>
      </main>
    </body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    const out = textOf(
      await client.callTool({ name: "get_tab_order", arguments: {} }),
    );
    // The same stops by default, each editor showing what it holds
    // (ADR-0001) — the text sits in its value, never as a stop of its own.
    expect(out.replace(/ = ".*"$/gm, "")).toMatch(
      /^01\. textbox "Message"\n02\. link "Mention Alice"\n03\. generic$/m,
    );
    expect(out).toContain('03. generic = "my password is hunter2"');

    // A server in strict mode (REAL_A11Y_REDACT_INPUT=1), on the same page:
    // no value, so neither the link typed into the composer nor the draft.
    const strictServer = buildServer(session, { redactInput: true });
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const strict = new Client({ name: "e2e-strict", version: "0.0.0" });
    await Promise.all([strictServer.connect(serverT), strict.connect(clientT)]);
    const strictOut = textOf(
      await strict.callTool({ name: "get_tab_order", arguments: {} }),
    );
    expect(strictOut).toMatch(
      /^01\. textbox "Message"\n02\. link "Mention Alice"\n03\. generic$/m,
    );
    expect(strictOut).not.toContain("token=abc123");
    expect(strictOut).not.toContain("hunter2");
  });

  it("get_tab_order reads a page whose named image shadows document.querySelector", async () => {
    // `<img name="querySelector">` IS `document.querySelector` on this page.
    // The in-page root lookup called it, and its catch reported the TypeError
    // as `Invalid rootSelector: "body"` — with no rootSelector passed at all.
    const html = `<!doctype html><html><head><title>Shadowed</title></head><body>
      <main>
        <img name="querySelector" alt="">
        <label for="email">Email</label><input id="email" type="email">
      </main>
    </body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    const res = await client.callTool({ name: "get_tab_order", arguments: {} });
    expect(textOf(res)).not.toContain("rootSelector");
    expect(res.isError).toBeFalsy();
    expect(textOf(res)).toMatch(/^01\. textbox "Email"$/m);
  });

  it("the read tools take a rootSelector with no default, and no producer", async () => {
    const tools = (await client.listTools()).tools;
    const schema = (name: string) =>
      (tools.find((t) => t.name === name)?.inputSchema.properties ??
        {}) as Record<string, { default?: unknown }>;
    for (const name of [
      "audit_page",
      "inspect_page",
      "get_semantic_tree",
      "get_heading_outline",
      "list_elements",
    ]) {
      const props = schema(name);
      // Left out, the read is the whole page: a default would scope it.
      expect(props.rootSelector, `${name} takes no rootSelector`).toBeDefined();
      expect(props.rootSelector).not.toHaveProperty("default");
      expect(Object.keys(props), `${name} still takes producer`).not.toContain(
        "producer",
      );
    }
    // The in-page holdout's is another mechanism: its walk starts at `body`.
    expect(schema("get_tab_order").rootSelector?.default).toBe("body");
  });

  it("refuses to open a file:// URL by default", async () => {
    const res = await client.callTool({
      name: "open_page",
      arguments: { url: "file:///etc/passwd" },
    });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/REAL_A11Y_MCP_ALLOW_FILE|Refusing/);
  });

  it("never names an unlabeled input by its value — the value is its value", async () => {
    // Unlabeled input WITH a value. Chromium's own tree never names it by
    // value, and since the #119 core fix neither did the in-page walk — this
    // is the regression guard that outlived the producer comparison itself.
    // The value is page content a screen reader announces (ADR-0001), so it
    // prints — after `=`, never as the name an audit would read.
    const html = `<!doctype html><html><head><title>x</title></head><body><main>
      <h1>Sign in</h1>
      <input value="john@example.com" />
    </main></body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });

    const tree = textOf(
      await client.callTool({ name: "get_semantic_tree", arguments: {} }),
    );
    // Chromium's own tree, via CDP: unnamed, holding its value.
    expect(tree).toMatch(/^\s*textbox = "john@example\.com"$/m);
    expect(tree).not.toContain('textbox "john@example.com"');
  });

  it("keeps a tree checkpoint in-page and diffs a later DOM change", async () => {
    // The captured tree lives in the page bundle's module state. This proves it
    // survives BETWEEN separate page.evaluate() calls — the premise the whole
    // Axis-A design rests on, which the faked unit tests cannot exercise.
    const html = `<!doctype html><html><head><title>Diff</title></head><body>
      <main><h1>Title</h1><button>First</button></main>
      <script>
        setTimeout(function () {
          document.querySelector('main').insertAdjacentHTML(
            'beforeend', '<button>Added later</button>');
        }, 1500);
      </script>
    </body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html), settleMs: 0 },
    });
    const captured = textOf(
      await client.callTool({ name: "checkpoint_tree", arguments: {} }),
    );
    expect(captured).toMatch(/Tree checkpoint captured/);

    // Wait past the scripted mutation, then diff against the checkpoint.
    await new Promise((resolve) => setTimeout(resolve, 2200));
    const diff = textOf(
      await client.callTool({ name: "diff_tree", arguments: {} }),
    );
    expect(diff).toContain("Added later");
  });

  it("says so plainly when nothing changed since the checkpoint", async () => {
    // The serializer's terse "(no changes)" sentinel must be swapped for
    // something the agent can act on — this asserts the real rendered path.
    await client.callTool({
      name: "open_page",
      arguments: {
        url: dataUrl(
          "<!doctype html><main><h1>Static</h1><button>Only</button></main>",
        ),
      },
    });
    await client.callTool({ name: "checkpoint_tree", arguments: {} });
    const diff = textOf(
      await client.callTool({ name: "diff_tree", arguments: {} }),
    );
    expect(diff).toMatch(/No tree changes since the checkpoint/);
    expect(diff).not.toContain("(no changes)");
  });

  it("reports a replaced document rather than diffing across a navigation", async () => {
    // The checkpoint is Node-side data, so it SURVIVES the navigation — but
    // the node identities in it belong to the document Chromium just threw
    // away. Reporting that is the whole point: a diff would otherwise claim
    // every node was removed and every node added.
    //
    // This runs the navigation through `open_page` on purpose. The detection
    // is `documentWasReplaced`'s document identity, which knows nothing about
    // which tool moved the page, and an explicit navigation is the one an
    // earlier revision special-cased into a bare "no checkpoint" error.
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl("<!doctype html><main><h1>A</h1></main>") },
    });
    await client.callTool({ name: "checkpoint_tree", arguments: {} });
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl("<!doctype html><main><h1>B</h1></main>") },
    });
    const res = await client.callTool({ name: "diff_tree", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(textOf(res)).toMatch(/navigated \(or reloaded\)/);
    expect(textOf(res)).toMatch(/Call checkpoint_tree again/);

    // Read-only and idempotent, as annotated: calling again returns the same
    // report, not "call checkpoint_tree first". A client that retries must not
    // lose the answer by asking for it twice.
    const again = await client.callTool({ name: "diff_tree", arguments: {} });
    expect(again.isError).toBeFalsy();
    expect(textOf(again)).toEqual(textOf(res));
  });

  // ── producer: "native" (Chromium's own tree over CDP) ────────────────────
  // A <video controls> builds its play/scrubber/mute controls in a CLOSED
  // user-agent shadow root the in-page DOM walk can't reach; the native
  // producer, reading Chromium's own tree, does.
  it("audit_page producer=native audits the whole native tree", async () => {
    const html = `<!doctype html><html><head><title>Player</title></head><body>
      <main>
        <h1>Player</h1>
        <video controls width="160" height="90" src="data:video/mp4;base64,AAAA"></video>
        <button></button>
      </main>
    </body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });

    const out = textOf(
      await client.callTool({
        name: "audit_page",
        arguments: { producer: "native" },
      }),
    );
    // The unlabeled <button> is flagged over the native tree, in Node.
    expect(out).toMatch(/no-unlabeled-interactive/);
  });

  it("inspect_page shows the media controls and no tab-order section", async () => {
    // Same page is still open from the previous test.
    const out = textOf(
      await client.callTool({ name: "inspect_page", arguments: {} }),
    );
    // Reaches the UA-shadow media controls no in-page walk can.
    expect(out).toMatch(/slider/);
    expect(out).toMatch(/video time scrubber/);
    // No tab-order section, and no EMPTY one either — an empty block would
    // read as "nothing on this page is focusable".
    expect(out).not.toMatch(/## Tab order/);
    expect(out).toMatch(/get_tab_order/);
  });

  it("audit_page with a modal dialog open skips the Missing checks and says so", async () => {
    // The page from the report: a dialog opened with showModal() takes the
    // page out of Chromium's tree, so its <h1> and <main> aren't there.
    const html = `<!doctype html><html lang="en"><head><title>Orders</title></head><body>
<main>
  <h1>Orders</h1>
  <button type="button" onclick="dlg.showModal()">Edit order</button>
  <p role="status" id="st"></p>
</main>
<dialog id="dlg" aria-labelledby="t">
  <h2 id="t">Edit order</h2>
  <label>Quantity <input value="1"></label>
  <button type="button" onclick="dlg.close(); st.textContent = 'Order saved.'">Save</button>
</dialog>
</body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    const closed = textOf(
      await client.callTool({ name: "audit_page", arguments: {} }),
    );
    expect(closed).toBe("No accessibility issues found.");

    await client.callTool({
      name: "click_element",
      arguments: { role: "button", name: "Edit order" },
    });
    const open = textOf(
      await client.callTool({ name: "audit_page", arguments: {} }),
    );
    const reason =
      "a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.";
    expect(open).toBe(
      [
        "No accessibility issues found.",
        `Skipped: Not checked: Missing <h1> — ${reason}`,
        `Skipped: Not checked: Missing <main> — ${reason}`,
      ].join("\n"),
    );

    // inspect_page shows the same skips, from its one read.
    const inspected = textOf(
      await client.callTool({ name: "inspect_page", arguments: {} }),
    );
    expect(inspected).toContain(
      `No accessibility issues found.\nSkipped: Not checked: Missing <h1> — ${reason}`,
    );

    // A rule subset skips only what it asked for.
    const headingsOnly = textOf(
      await client.callTool({
        name: "audit_page",
        arguments: { rules: ["heading-order"] },
      }),
    );
    expect(headingsOnly).toBe(
      `No accessibility issues found.\nSkipped: Not checked: Missing <h1> — ${reason}`,
    );
  });

  it("diff_findings doesn't read a check a modal skipped as fixed", async () => {
    // A page with neither an <h1> nor a <main>: checkpointed with the dialog
    // closed, it has both Missing findings. With the dialog open both checks
    // are skipped, so the diff must not call them fixed.
    const html = `<!doctype html><html lang="en"><head><title>Orders</title></head><body>
<div>
  <h2>Orders</h2>
  <button type="button" onclick="dlg.showModal()">Edit order</button>
</div>
<dialog id="dlg" aria-label="Edit order"><h2>Edit</h2><button type="button">Save</button></dialog>
</body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    await client.callTool({
      name: "checkpoint_findings",
      arguments: { name: "closed" },
    });
    await client.callTool({
      name: "click_element",
      arguments: { role: "button", name: "Edit order" },
    });
    const diff = textOf(
      await client.callTool({
        name: "diff_findings",
        arguments: { name: "closed" },
      }),
    );
    expect(diff).toContain(
      "Not compared: Missing <h1> — the check was skipped on the current page (a modal dialog was open), so it reads as neither fixed nor new.",
    );
    expect(diff).toContain(
      "Not compared: Missing <main> — the check was skipped on the current page (a modal dialog was open), so it reads as neither fixed nor new.",
    );
    expect(diff).toContain(
      'Live page vs. saved checkpoint "closed": 0 new, 0 fixed, 0 changed, 0 unchanged.',
    );

    // The same pair as two stored checkpoints, in the other direction: the
    // closed side's findings must not read as new.
    await client.callTool({
      name: "checkpoint_findings",
      arguments: { name: "open" },
    });
    const stored = textOf(
      await client.callTool({
        name: "diff_checkpoints",
        arguments: { base: "open", head: "closed" },
      }),
    );
    expect(stored).toContain(
      'Not compared: Missing <h1> — the check was skipped on "open" (a modal dialog was open)',
    );
    expect(stored).toMatch(/: 0 new, 0 fixed, 0 changed, 0 unchanged\./);

    // The artifact carries the skips, so an exported open-dialog checkpoint
    // keeps them through an import: diffed against the page with the dialog
    // closed, the page's Missing findings are still not compared, not new.
    const exported = textOf(
      await client.callTool({
        name: "export_checkpoint",
        arguments: { name: "open" },
      }),
    );
    const artifact = JSON.parse(exported) as {
      pages: { skipped?: { rule: string }[] }[];
    };
    expect(artifact.pages[0].skipped?.map((s) => s.rule)).toEqual([
      "heading-order",
      "landmark-structure",
    ]);
    await client.callTool({
      name: "import_checkpoint",
      arguments: { name: "imported", artifact: exported },
    });
    const roundTrip = textOf(
      await client.callTool({
        name: "diff_checkpoints",
        arguments: { base: "imported", head: "closed" },
      }),
    );
    expect(roundTrip).toContain(
      'Not compared: Missing <h1> — the check was skipped on "imported" (a modal dialog was open)',
    );
    expect(roundTrip).toMatch(/: 0 new, 0 fixed, 0 changed, 0 unchanged\./);
  });

  it("audit_page reads the whole page, and one element of it with rootSelector", async () => {
    // The unlabeled button sits OUTSIDE <main>. While the tool declared no
    // `rootSelector`, one passed anyway was dropped and the finding came back
    // with nothing to say the scope had been ignored. It is applied now, and
    // the result says what it was scoped to.
    const html = `<!doctype html><html><head><title>x</title></head><body>
      <header><button></button></header>
      <main><h1>Title</h1></main>
    </body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    const whole = textOf(
      await client.callTool({ name: "audit_page", arguments: {} }),
    );
    expect(whole).toMatch(/no-unlabeled-interactive/);
    expect(whole).not.toMatch(/Scoped to rootSelector/);

    const scoped = textOf(
      await client.callTool({
        name: "audit_page",
        arguments: { rootSelector: "main" },
      }),
    );
    expect(scoped).toMatch(/^Scoped to rootSelector "main": /);
    expect(scoped).toMatch(/No accessibility issues found\./);
    expect(scoped).not.toMatch(/no-unlabeled-interactive/);
  });

  it("headers name which diff ran, against a real browser", async () => {
    // The unit tests fake the session, so they can't prove the checkpoint name
    // survives a real capture → re-snapshot round trip.
    const html = `<!doctype html><html><head><title>Hdr</title></head><body>
      <main><h1>Title</h1><button></button></main>
    </body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    await client.callTool({
      name: "checkpoint_findings",
      arguments: { name: "prod" },
    });

    const live = textOf(
      await client.callTool({
        name: "diff_findings",
        arguments: { name: "prod" },
      }),
    );
    expect(live).toMatch(/^Live page vs\. saved checkpoint "prod":/m);

    await client.callTool({
      name: "checkpoint_findings",
      arguments: { name: "preview" },
    });
    const stored = textOf(
      await client.callTool({
        name: "diff_checkpoints",
        arguments: { base: "prod", head: "preview" },
      }),
    );
    expect(stored).toMatch(
      /^Saved checkpoints: "prod" → "preview" \(no re-snapshot\):/m,
    );
    // The whole point: the two are not confusable, and neither keeps the old
    // wording that said nothing about which operation ran.
    expect(live).not.toMatch(/Checkpoint diff/);
    expect(stored).not.toMatch(/Checkpoint diff/);
  });

  it("an empty list_elements category reports a real scanned count", async () => {
    // A hardcoded denominator would satisfy the unit tests; only a real
    // extraction proves the number describes the page actually read.
    const html = `<!doctype html><html><head><title>Figs</title></head><body>
      <header><nav><a href="/a">Home</a></nav></header>
      <main><h1>Charts</h1><figure>not an img</figure><button>Go</button></main>
    </body></html>`;
    await client.callTool({
      name: "open_page",
      arguments: { url: dataUrl(html) },
    });
    const out = textOf(
      await client.callTool({
        name: "list_elements",
        arguments: { filter: "image" },
      }),
    );
    const matched = /matched 0 of (\d+) nodes/.exec(out);
    expect(matched).not.toBeNull();
    expect(Number(matched?.[1])).toBeGreaterThan(3); // a real tree, not zero
    expect(out).toMatch(/it looks for role img\)/);
  });
});
