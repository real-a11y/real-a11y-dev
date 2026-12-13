/**
 * A native finding must say *where*, and say it the same way a DOM finding does.
 *
 * `audit` is documented as rule · severity · locator, but the DOM producer
 * derives the locator from a live `Element` held in an in-page WeakMap — which
 * the native producer, running in Node over a CDP snapshot, has no access to.
 * Before this, every `--producer native` finding came back with no locator at
 * all: a real defect with no address. The fix computes the locator during the
 * native producer's existing `DOM.getDocument` walk, using the same shared
 * builder the DOM producer uses.
 *
 * So this test runs BOTH producers over one fixture in real Chromium and
 * asserts the locators are identical — parity, not just presence. A locator
 * that exists but points somewhere else would be worse than none.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e`
 */

import { collectFindings } from "@real-a11y-dev/audit";
import { BrowserSession } from "@real-a11y-dev/browser";
import { afterAll, describe, expect, it } from "vitest";

/**
 * Every branch of the path builder, in one page:
 *   - `#go`         — the element's own id short-circuits the walk
 *   - unique tag    — no `nth-of-type` noise when there's nothing to disambiguate
 *   - ancestor id   — the walk stops at `#panel` instead of running to <body>
 *   - same-tag kin  — 1-based `nth-of-type` among siblings of that tag only
 *   - shadow root   — a boundary a CSS path can't cross: the host's locator
 *                     and ` >>> ` go in front
 */
const FIXTURE = `<!doctype html><html><head><title>Locators</title></head><body>
  <main>
    <h1>Locators</h1>
    <button id="go"></button>
    <img src="a.png">
    <section id="panel"><div><img src="b.png"></div></section>
    <p><span></span><img src="c.png"><img src="d.png"></p>
    <div id="host"></div>
  </main>
  <script>
    document
      .getElementById("host")
      .attachShadow({ mode: "open" })
      .innerHTML = "<span></span><button></button>";
  </script>
</body></html>`;

const session = new BrowserSession({ headless: true });

afterAll(async () => {
  await session.close();
});

/** `rule @ locator`, sorted — the pairing that makes a finding actionable. */
function addressed(findings: { rule: string; locator?: string }[]): string[] {
  return findings
    .map((f) => `${f.rule} @ ${f.locator ?? "(none)"}`)
    .sort((a, b) => a.localeCompare(b));
}

describe("native producer — findings carry locators", () => {
  it("addresses every finding the same way the DOM producer does", async () => {
    await session.open("data:text/html," + encodeURIComponent(FIXTURE));

    const dom = await session.snapshot("body");
    const native = collectFindings(await session.nativeTree());

    // Guard the premise: a fixture that produced no findings would make every
    // assertion below vacuously true.
    expect(dom.findings.length).toBeGreaterThan(0);

    const nativeAddressed = addressed(native);
    console.log(
      ["", "===== NATIVE LOCATORS =====", ...nativeAddressed].join("\n"),
    );

    // No finding may come back unaddressed.
    expect(nativeAddressed.filter((line) => line.endsWith("(none)"))).toEqual(
      [],
    );

    // Every address the DOM producer computed, the native producer computes
    // identically. Subset rather than equality: the two producers legitimately
    // disagree on which nodes exist (Chromium surfaces UA-shadow controls no
    // in-page walk can see), and that divergence is the parity harness's job.
    const nativeSet = new Set(nativeAddressed);
    for (const line of addressed(dom.findings)) {
      expect(nativeSet, `native producer lost: ${line}`).toContain(line);
    }

    // And the addresses are real paths, not just non-empty strings.
    const locators = native.map((f) => f.locator);
    expect(locators).toContain("#go");
    expect(locators).toContain("body > main > img");
    expect(locators).toContain("#panel > div > img");
    expect(locators).toContain("body > main > p > img:nth-of-type(1)");
    expect(locators).toContain("body > main > p > img:nth-of-type(2)");
  });

  it("gives both producers the same locator on a wide list, multi-digit nth-of-type included", async () => {
    // A few thousand same-tag siblings: enough for a multi-digit nth-of-type,
    // which the native producer reads from a per-parent index rather than by
    // scanning the parent's children, small enough to keep Chromium's own
    // (superlinear) AX read fast. The `<img>` without alt near the end is the
    // finding both producers must address identically.
    const n = 3000;
    let items = "";
    for (let i = 0; i < n; i++) {
      items +=
        i === n - 5
          ? `<li><img src="x.png"></li>`
          : `<li><a href="#${i}">Item ${i}</a></li>`;
    }
    await session.open(
      "data:text/html," +
        encodeURIComponent(
          `<!doctype html><html><head><title>Wide</title></head><body><main><h1>t</h1><ul>${items}</ul></main></body></html>`,
        ),
    );
    const dom = await session.snapshot("body");
    const native = collectFindings(await session.nativeTree());
    const want = `image-alt @ body > main > ul > li:nth-of-type(${n - 4}) > img`;
    expect(addressed(dom.findings)).toContain(want);
    expect(addressed(native)).toContain(want);
  });

  it("gives both producers the svg advice for an unnamed svg image", async () => {
    await session.open(
      "data:text/html," +
        encodeURIComponent(
          `<!doctype html><html><head><title>Svg</title></head><body><main><h1>t</h1><svg width="10" height="10"><rect width="5" height="5"/></svg></main></body></html>`,
        ),
    );
    const want =
      'Image has no accessible name: <svg> — add a <title> or aria-label, or aria-hidden="true" if it is decorative.';
    const dom = await session.snapshot("body");
    const native = collectFindings(await session.nativeTree());
    expect(
      dom.findings.filter((f) => f.rule === "image-alt").map((f) => f.message),
    ).toEqual([want]);
    expect(
      native.filter((f) => f.rule === "image-alt").map((f) => f.message),
    ).toEqual([want]);
  });

  it("locates a node in a shadow root from its host, never as a bare path", async () => {
    await session.open("data:text/html," + encodeURIComponent(FIXTURE));
    const native = collectFindings(await session.nativeTree());
    const dom = (await session.snapshot("body")).findings;

    // The unlabeled button inside #host's shadow root has no whole-document
    // CSS path. A bare `button` would match #go, the page's own; the host's
    // locator and ` >>> ` say where it is, and both producers say it alike.
    for (const findings of [native, dom]) {
      expect(
        findings
          .filter((f) => f.rule === "no-unlabeled-interactive")
          .map((f) => f.locator),
      ).toEqual(["#go", "#host >>> button"]);
    }

    // Nothing may print a node kind that isn't an element: those read as
    // selectors and match nothing.
    for (const f of native) {
      expect(f.locator).not.toContain("#document");
    }
  });

  it("chains the prefix through nested shadow roots, frames and closed roots, and leaves a control's own internals alone", async () => {
    const GIF = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
    const frameDoc = `<!doctype html><html lang=en><body><div id=w></div><script>
      document.getElementById('w').attachShadow({mode:'open'}).innerHTML = "<img src='${GIF}'>";
    </script></body></html>`;
    const page = `<!doctype html><html lang="en"><head><title>Shadow</title></head>
<body><main><h1>Shadow</h1>
<nav aria-label="Site"><a href="/help">Help</a></nav>
<site-logo id="logo"></site-logo>
<div><x-card></x-card></div>
<x-vault id="vault"></x-vault>
<x-framed id="framed"></x-framed>
<iframe id="frame" title="Preview" srcdoc="${frameDoc.replace(/"/g, "&quot;")}"></iframe>
<label>Search <input type="search"></label>
<video controls width="320" height="180"></video>
</main>
<script>
  const open = (el, html) => { el.attachShadow({ mode: "open" }).innerHTML = html; };
  open(document.getElementById("logo"), "<a href='/'><img src='${GIF}'></a>");
  open(document.querySelector("x-card"), "<p><x-inner id='inner'></x-inner></p>");
  open(document.querySelector("x-card").shadowRoot.getElementById("inner"),
    "<button></button><button></button>");
  document.getElementById("vault").attachShadow({ mode: "closed" }).innerHTML =
    "<button></button>";
  open(document.getElementById("framed"),
    "<iframe title='Inner' srcdoc='&lt;img src=&quot;${GIF}&quot;&gt;'></iframe>");
</script></body></html>`;
    await session.open("data:text/html," + encodeURIComponent(page));
    const native = addressed(collectFindings(await session.nativeTree()));
    const dom = addressed((await session.snapshot("body")).findings);

    // Open author roots, nested: both producers, the same locator.
    const open = [
      "image-alt @ #logo >>> a > img",
      "no-unlabeled-interactive @ #logo >>> a",
      "no-unlabeled-interactive @ body > main > div > x-card >>> #inner >>> button:nth-of-type(1)",
      "no-unlabeled-interactive @ body > main > div > x-card >>> #inner >>> button:nth-of-type(2)",
    ];
    expect(dom).toEqual(open);

    // The native producer also reads a closed root, frames, a shadow root in
    // a frame and a frame in a shadow root: each boundary is one ` >>> `.
    expect(native).toEqual(
      [
        ...open,
        "no-unlabeled-interactive @ #vault >>> button",
        "image-alt @ #frame >>> #w >>> img",
        "image-alt @ #framed >>> iframe >>> body > img",
      ].sort((a, b) => a.localeCompare(b)),
    );

    // A <video controls>'s media controls live in a user-agent root: they
    // are located from the video. The search field's own user-agent root,
    // where it draws its value, takes no prefix: what is in it belongs to
    // the field, which is located as itself.
    const tree = await session.nativeTree();
    const locators = [...tree.nodes.values()]
      .map((n) => n.dom?.locator)
      .filter((l): l is string => l !== undefined);
    expect(locators).toContain("body > main > label > input");
    expect(locators.some((l) => l.startsWith("body > main > video >>> "))).toBe(
      true,
    );
    expect(
      locators.some((l) => l.startsWith("body > main > label > input >>>")),
    ).toBe(false);
  });

  it("in strict mode (redactInput), addresses a node inside an editor from outside it, never by an id the editor derived from typed text", async () => {
    // Some editors derive an id from what was typed (a heading slug, a
    // figure's caption). The unlabeled image is a finding INSIDE the composer:
    // under strict mode its locator must anchor on the host's id, not its
    // own. The skipped heading level is one too, and its message quotes the
    // heading's name. (By default an editor's content is page content, and
    // both read as the page wrote them — see the next test.)
    await session.open(
      "data:text/html," +
        encodeURIComponent(`<!doctype html><html><head><title>Editor</title></head><body><main>
          <h1>Compose</h1>
          <div id="composer" contenteditable="true" role="textbox" aria-label="Message">
            <h3>Q3 EDITOR-SECRET plan</h3>
            <p><img id="fig-EDITOR-SECRET" src="https://x.test/EDITOR-SECRET.png"></p>
          </div>
        </main></body></html>`),
    );
    const tree = await session.nativeTree({ redactInput: true });
    const native = collectFindings(tree);

    expect(addressed(native)).toEqual([
      "heading-order @ (none)", // this rule never carries a locator
      "image-alt @ #composer > p > img",
    ]);
    expect(native.find((f) => f.rule === "heading-order")?.message).toContain(
      '"[redacted]" is h3',
    );
    expect(JSON.stringify(native)).not.toContain("EDITOR-SECRET");
    expect(JSON.stringify([...tree.nodes.values()])).not.toContain(
      "EDITOR-SECRET",
    );

    // By default the same editor reads as the page wrote it (ADR-0001): the
    // heading's text is its name, and the image's own id addresses it.
    const plain = collectFindings(await session.nativeTree());
    expect(addressed(plain)).toEqual([
      "heading-order @ (none)",
      "image-alt @ #fig-EDITOR-SECRET",
    ]);
    expect(plain.find((f) => f.rule === "heading-order")?.message).toContain(
      '"Q3 EDITOR-SECRET plan" is h3',
    );
  });
});
