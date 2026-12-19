import {
  extractA11yTree,
  extractDomTree,
  type ExtractionResult,
  type SemanticNode,
} from "@real-a11y-dev/core";
import { describe, it, expect } from "vitest";

import {
  A11yAssertionError,
  assertHeadingOrder,
  assertLandmarkStructure,
  assertRules,
  collectFindings,
  listByRole,
  skippedChecks,
  ALL_RULES,
} from "./index.js";

const SVG_ICON = `<svg width="16" height="16"><circle cx="8" cy="8" r="6"/></svg>`;

function mount(html: string): HTMLElement {
  document.body.innerHTML = "";
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

/**
 * Mount `html` and return `<body>`: the whole page. What a page lacks (an
 * `<h1>`, a `<main>`) is only a finding there. A tree read from the element
 * `mount` returns holds that element and not the page, so the same absence is
 * a skipped check.
 */
function page(html: string): HTMLElement {
  mount(html);
  return document.body;
}

describe("collectFindings — no-unlabeled-interactive", () => {
  it("flags an unlabeled button and records role + tagName", () => {
    const root = mount(`<button></button>`);
    const findings = collectFindings(root, ["no-unlabeled-interactive"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "no-unlabeled-interactive",
      severity: "error",
      role: "button",
      tagName: "button",
    });
  });

  it("flags an unlabeled date, color, time and file input, and passes labelled ones", () => {
    const expected: Array<[string, string]> = [
      ["date", "html-input-date"],
      ["color", "html-input-color"],
      ["time", "html-input-time"],
      ["file", "button"],
    ];
    for (const [type, role] of expected) {
      const bare = collectFindings(mount(`<input type="${type}">`), [
        "no-unlabeled-interactive",
      ]);
      expect(bare, type).toHaveLength(1);
      expect(bare[0], type).toMatchObject({ role, tagName: "input" });
      const named = mount(`<input type="${type}" aria-label="Field">`);
      expect(
        collectFindings(named, ["no-unlabeled-interactive"]),
        type,
      ).toEqual([]);
    }
  });

  it("passes a labeled control", () => {
    const root = mount(`<button>Go</button>`);
    expect(collectFindings(root, ["no-unlabeled-interactive"])).toEqual([]);
  });

  it("passes a button whose label is laid out as a list", () => {
    const root = mount(`<button><ul><li>One</li></ul></button>`);
    expect(collectFindings(root, ["no-unlabeled-interactive"])).toEqual([]);
  });

  it("reports every offender, not just the first", () => {
    const root = mount(`<button></button><a href="#"></a>`);
    const findings = collectFindings(root, ["no-unlabeled-interactive"]);
    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.role).sort()).toEqual(["button", "link"]);
  });

  it("passes a glyph, emoji, or title-only button (accname is non-empty)", () => {
    for (const html of [
      `<button>⬇</button>`,
      `<button>🗑</button>`,
      `<button title="Download CSV"></button>`,
    ]) {
      expect(
        collectFindings(mount(html), ["no-unlabeled-interactive"]),
      ).toEqual([]);
    }
  });

  it("passes a submit, reset or image input, which the user agent names by default", () => {
    const root = mount(
      `<input type="submit"><input type="reset"><input type="image" src="data:,"><input type="submit" title="Go">`,
    );
    expect(collectFindings(root, ["no-unlabeled-interactive"])).toEqual([]);
  });

  it("still flags a submit input whose value is explicitly empty", () => {
    const findings = collectFindings(mount(`<input type="submit" value="">`), [
      "no-unlabeled-interactive",
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.role).toBe("button");
  });

  // A text field's contents are the user's data, and a combobox's text is its
  // value — neither is a label, and Chromium names none of these.
  it.each([
    [`<textarea>typed text</textarea>`, "textbox"],
    [`<div role="textbox" contenteditable="true">typed text</div>`, "textbox"],
    [`<div role="combobox" tabindex="0">Selected value</div>`, "combobox"],
    // The Radix Select trigger: the button tag doesn't make it name-from-content.
    [
      `<button role="combobox" aria-expanded="false">Apple</button>`,
      "combobox",
    ],
  ])("flags a control whose only text is its value: %s", (html, role) => {
    const findings = collectFindings(mount(html), ["no-unlabeled-interactive"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.role).toBe(role);
  });
});

describe("collectFindings — name-required roles", () => {
  const REPRO = `<main><h1>t</h1>
    <div role="tree"><div role="treeitem"__L__></div></div>
    <div role="tooltip"__L__></div>
    <div role="meter" aria-valuenow="1"__L__></div>
    <div role="progressbar"__L__></div>
    <img src="a.png"><div role="dialog"></div></main>`;

  it("reports an unnamed treeitem, tooltip, meter and progressbar once each", () => {
    const root = mount(REPRO.replaceAll("__L__", ""));
    const unnamed = collectFindings(extractA11yTree(root), [
      "no-unlabeled-interactive",
    ]);
    expect(unnamed.map((f) => f.role).sort()).toEqual([
      "meter",
      "progressbar",
      "tooltip",
      "treeitem",
    ]);
    for (const f of unnamed) {
      expect(f.severity).toBe("error");
      expect(f.message).not.toContain("interactive");
      expect(f.message).toContain("requires an accessible name");
    }
  });

  it("passes when each has a name", () => {
    const root = mount(REPRO.replaceAll("__L__", ' aria-label="x"'));
    expect(
      collectFindings(extractA11yTree(root), ["no-unlabeled-interactive"]),
    ).toEqual([]);
  });

  it("leaves img and dialog to their own rules, one finding each", () => {
    const root = mount(REPRO.replaceAll("__L__", ' aria-label="x"'));
    const all = collectFindings(extractA11yTree(root));
    expect(all.filter((f) => f.rule === "image-alt")).toHaveLength(1);
    expect(all.filter((f) => f.rule === "dialog-labeled")).toHaveLength(1);
    expect(all.filter((f) => f.rule === "no-unlabeled-interactive")).toEqual(
      [],
    );
  });
});

describe("collectFindings — label-title-only", () => {
  it("flags an input whose only label is title", () => {
    const root = mount(`<input title="Email">`);
    const findings = collectFindings(root, ["label-title-only"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "label-title-only",
      severity: "warning",
      tagName: "input",
    });
  });

  it("flags aria-describedby-only the same way axe does", () => {
    const root = mount(
      `<span id="hint">Email</span><input aria-describedby="hint">`,
    );
    const findings = collectFindings(root, ["label-title-only"]);
    expect(findings).toHaveLength(1);
  });

  it("passes a <label>, aria-label, or aria-labelledby", () => {
    expect(
      collectFindings(mount(`<label>Email <input></label>`), [
        "label-title-only",
      ]),
    ).toEqual([]);
    expect(
      collectFindings(mount(`<label for="e">Email</label><input id="e">`), [
        "label-title-only",
      ]),
    ).toEqual([]);
    expect(
      collectFindings(mount(`<input aria-label="Email" title="also">`), [
        "label-title-only",
      ]),
    ).toEqual([]);
    expect(
      collectFindings(
        mount(`<span id="n">Email</span><input aria-labelledby="n" title="t">`),
        ["label-title-only"],
      ),
    ).toEqual([]);
  });

  it("passes an aria-labelledby beside the field in a tree that is in no document", () => {
    // The label's text equals the title, so only resolving the reference in
    // the fixture's own tree tells them apart.
    const root = document.createElement("div");
    root.innerHTML = `<span id="n">Email</span><input aria-labelledby="n" title="Email">`;
    expect(collectFindings(root, ["label-title-only"])).toEqual([]);
  });

  // A label or reference whose only text is aria-hidden lends no name, so the
  // field is still named by its title alone. The title matches the hidden
  // text on purpose: only where the name came from tells the cases apart.
  describe("flags a field whose label lends only aria-hidden text", () => {
    const cases = [
      [
        "aria-labelledby",
        `<span id="l"><span aria-hidden="true">Email</span></span><input aria-labelledby="l" title="Email">`,
      ],
      [
        "<label for>",
        `<label for="e"><span aria-hidden="true">Email</span></label><input id="e" title="Email">`,
      ],
      [
        "a wrapping <label>",
        `<label><span aria-hidden="true">Email</span><input title="Email"></label>`,
      ],
    ] as const;

    it.each(cases)("%s, attached", (_how, html) => {
      expect(collectFindings(mount(html), ["label-title-only"])).toHaveLength(
        1,
      );
    });

    it.each(cases)("%s, in no document", (_how, html) => {
      const root = document.createElement("div");
      root.innerHTML = html;
      expect(collectFindings(root, ["label-title-only"])).toHaveLength(1);
    });
  });

  it("flags a field labelled only by itself, whose own title is its name", () => {
    expect(
      collectFindings(
        mount(`<input id="email" aria-labelledby="email" title="Email">`),
        ["label-title-only"],
      ),
    ).toHaveLength(1);
    // Another reference beside it still labels the field.
    expect(
      collectFindings(
        mount(
          `<span id="l">Email</span><input id="email" aria-labelledby="l email" title="Email">`,
        ),
        ["label-title-only"],
      ),
    ).toEqual([]);
  });

  it("passes a label that lends a withheld value", () => {
    // The label reads the select's value into the field's name. Read with
    // redaction it is withheld, but it was lent all the same.
    expect(
      collectFindings(
        mount(
          `<label for="q"><select aria-label="Kind"><option selected>Email</option></select></label><input id="q" title="Email">`,
        ),
        ["label-title-only"],
      ),
    ).toEqual([]);
  });

  it("passes a label or reference with visible text beside hidden text", () => {
    expect(
      collectFindings(
        mount(
          `<span id="l"><span aria-hidden="true">✉</span> Email</span><input aria-labelledby="l" title="Email">`,
        ),
        ["label-title-only"],
      ),
    ).toEqual([]);
    expect(
      collectFindings(
        mount(
          `<label for="e"><span aria-hidden="true">✉</span> Email</label><input id="e" title="Email">`,
        ),
        ["label-title-only"],
      ),
    ).toEqual([]);
  });

  // The label or reference names the field from an image's alt, with no text
  // of its own: Chromium names each of these fields "Email".
  it("passes a label or a reference that names the field through an image", () => {
    expect(
      collectFindings(
        mount(
          `<label for="e"><img alt="Email"></label><input id="e" title="Your email">`,
        ),
        ["label-title-only"],
      ),
    ).toEqual([]);
    expect(
      collectFindings(
        mount(`<label><img alt="Email"> <input title="Your email"></label>`),
        ["label-title-only"],
      ),
    ).toEqual([]);
    expect(
      collectFindings(
        mount(`<img id="i" alt="Email"><input aria-labelledby="i" title="t">`),
        ["label-title-only"],
      ),
    ).toEqual([]);
  });

  it("flags title when aria-labelledby does not resolve to text", () => {
    expect(
      collectFindings(
        mount(`<input aria-labelledby="missing" title="Email">`),
        ["label-title-only"],
      ),
    ).toHaveLength(1);
    expect(
      collectFindings(
        mount(
          `<span id="empty"></span><input aria-labelledby="empty" title="Email">`,
        ),
        ["label-title-only"],
      ),
    ).toHaveLength(1);
    expect(
      collectFindings(
        mount(
          `<span id="n">Email</span><input aria-labelledby="missing n" title="t">`,
        ),
        ["label-title-only"],
      ),
    ).toEqual([]);
  });

  it("does not flag placeholder-only, title-only buttons, or glyph buttons", () => {
    expect(
      collectFindings(mount(`<input placeholder="Email">`), [
        "label-title-only",
      ]),
    ).toEqual([]);
    expect(
      collectFindings(mount(`<button title="Download CSV"></button>`), [
        "label-title-only",
      ]),
    ).toEqual([]);
    expect(
      collectFindings(mount(`<button>⬇</button>`), ["label-title-only"]),
    ).toEqual([]);
  });

  it("does not flag an aria-placeholder input, which the DOM producer now names", () => {
    expect(
      collectFindings(mount(`<input aria-placeholder="Ph">`), [
        "no-unlabeled-interactive",
      ]),
    ).toEqual([]);
  });

  it("counts a name from aria-placeholder as a real label, as a native tree does", () => {
    // A native tree carries no aria-placeholder attribute, so its name from
    // there is "named beyond title"; the DOM producer matches, so the rule
    // gives the same answer on both.
    expect(
      collectFindings(
        mount(
          `<input aria-placeholder="Ph" aria-describedby="d"><span id="d">Hint</span>`,
        ),
        ["label-title-only"],
      ),
    ).toEqual([]);
  });

  it("skips input types that do not take a visible label", () => {
    for (const type of ["hidden", "image", "button", "submit", "reset"]) {
      expect(
        collectFindings(mount(`<input type="${type}" title="x">`), [
          "label-title-only",
        ]),
      ).toEqual([]);
    }
  });
});

describe("collectFindings — heading-order", () => {
  it("flags a missing h1", () => {
    const root = page(`<h2>Only</h2>`);
    const findings = collectFindings(root, ["heading-order"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toMatch(/Missing <h1>/);
  });

  it("flags multiple h1s", () => {
    const root = mount(`<h1>A</h1><h1>B</h1>`);
    const findings = collectFindings(root, ["heading-order"]);
    expect(
      findings.some((f) => /Expected exactly one <h1>/.test(f.message)),
    ).toBe(true);
  });

  it("flags a skipped level and names the heading", () => {
    const root = mount(`<h1>A</h1><h3>B</h3>`);
    const findings = collectFindings(root, ["heading-order"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toMatch(/level skipped/i);
    expect(findings[0]?.name).toBe("B");
  });

  it("passes a well-ordered outline", () => {
    const root = mount(`<h1>A</h1><h2>B</h2><h3>C</h3>`);
    expect(collectFindings(root, ["heading-order"])).toEqual([]);
  });

  // A visually hidden ("sr-only") h1 is a common pattern, and screen readers
  // announce it. Reporting the page as missing its h1 was a false positive.
  it("counts a visually hidden h1 that screen readers still read", () => {
    const root = mount(
      `<h1 style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Dashboard</h1><h2>Recent</h2>`,
    );
    expect(collectFindings(root, ["heading-order"])).toEqual([]);
  });
});

describe("collectFindings — heading-order, headings without a usable level", () => {
  // The DOM producer emits no `level` for a `role="heading"` whose
  // `aria-level` is missing, empty or out of range. AT still reaches the
  // heading (Chromium computes level 2), so the rule compares it at 2.
  for (const attr of ["", ` aria-level=""`, ` aria-level="12"`]) {
    it(`does not report a skip from h1 to h3 across an unlevelled heading${attr}`, () => {
      const root = mount(
        `<main><h1>t</h1><div role="heading"${attr}>x</div><h3>three</h3></main>`,
      );
      expect(collectFindings(root, ["heading-order"])).toEqual([]);
    });
  }

  it("reports a skip right after an unlevelled heading as from h2", () => {
    const root = mount(
      `<main><h1>t</h1><div role="heading">x</div><h4>four</h4></main>`,
    );
    expect(
      collectFindings(root, ["heading-order"]).map((f) => f.message),
    ).toEqual([
      'Heading level skipped: "four" is h4 but the previous heading was h2.',
    ]);
  });

  it("does not count an unlevelled heading as an h1", () => {
    const root = page(`<main><div role="heading">x</div><h2>two</h2></main>`);
    expect(
      collectFindings(root, ["heading-order"]).map((f) => f.message),
    ).toEqual([
      "Missing <h1>: every document should have exactly one top-level heading.",
    ]);
  });

  it("reads a non-numeric aria-level as 1, as Chromium does", () => {
    const root = mount(
      `<main><h1>t</h1><div role="heading" aria-level="abc">x</div></main>`,
    );
    expect(
      collectFindings(root, ["heading-order"]).map((f) => f.message),
    ).toEqual(['Expected exactly one <h1>, found 2: "t", "x"']);
  });

  it("lets aria-level on an h2 override the tag", () => {
    const root = mount(
      `<main><h1>t</h1><h2 aria-level="3">three</h2><h4>four</h4></main>`,
    );
    expect(
      collectFindings(root, ["heading-order"]).map((f) => f.message),
    ).toEqual([
      'Heading level skipped: "three" is h3 but the previous heading was h1.',
    ]);
  });

  it("still gives Missing <h1> for an aria-hidden h1", () => {
    const root = page(`<main><h1 aria-hidden="true">t</h1><h2>two</h2></main>`);
    expect(
      collectFindings(root, ["heading-order"]).map((f) => f.message),
    ).toEqual([
      "Missing <h1>: every document should have exactly one top-level heading.",
    ]);
  });
});

describe("collectFindings — dialog-labeled", () => {
  it("flags an unlabeled dialog", () => {
    const root = mount(`<div role="dialog"></div>`);
    const findings = collectFindings(root, ["dialog-labeled"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.rule).toBe("dialog-labeled");
  });

  it("passes a labeled dialog", () => {
    const root = mount(`<div role="dialog" aria-label="Confirm">x</div>`);
    expect(collectFindings(root, ["dialog-labeled"])).toEqual([]);
  });

  it("also checks alertdialog", () => {
    const root = mount(`<div role="alertdialog"></div>`);
    expect(collectFindings(root, ["dialog-labeled"])).toHaveLength(1);
  });

  // A dialog's loose text is its content, not its name — Chromium exposes all
  // three of these as unnamed. The DOM producer used to name each from that
  // text, so the rule passed dialogs AT announces with no name at all.
  it.each([
    `<div role="dialog">Delete this project? <button>Cancel</button></div>`,
    `<dialog open>Discard changes? <button>OK</button></dialog>`,
    `<div role="alertdialog">Session expired <button>Renew</button></div>`,
  ])("flags a dialog whose only text is loose content: %s", (html) => {
    expect(collectFindings(mount(html), ["dialog-labeled"])).toHaveLength(1);
  });
});

describe("collectFindings — landmark-structure", () => {
  it("flags a missing main", () => {
    const root = page(`<div>no landmarks</div>`);
    const findings = collectFindings(root, ["landmark-structure"]);
    expect(findings.some((f) => /Missing <main>/.test(f.message))).toBe(true);
  });

  // No spec requires a main landmark (WAI-ARIA 1.2 only caps it at one), so a
  // page without one is a best-practice warning, not a blocking error.
  it("reports a missing main as a warning, not an error", () => {
    const root = page(`<div><h1>t</h1><p>x</p></div>`);
    const findings = collectFindings(root, ["landmark-structure"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe("warning");
    expect(findings[0]?.message).toMatch(/^Missing <main>/);
  });

  it("still throws from assertLandmarkStructure on a missing main", () => {
    const root = page(`<div><h1>t</h1><p>x</p></div>`);
    expect(() => assertLandmarkStructure(root)).toThrow(
      "Found 1 accessibility issue:\n  - Missing <main>: a page should have one main landmark.",
    );
  });

  it("keeps a banner inside main counted as a second banner", () => {
    const root = mount(
      `<header>top</header><main><h1>t</h1><div role="banner">in main</div></main>`,
    );
    const findings = collectFindings(root, ["landmark-structure"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe("warning");
    expect(findings[0]?.message).toMatch(/found 2\.$/);
  });

  it("does not count a header inside main as a banner", () => {
    const root = mount(
      `<header>top</header><main><h1>t</h1><header>in main</header></main><footer>f</footer>`,
    );
    expect(collectFindings(root, ["landmark-structure"])).toEqual([]);
  });

  it("flags two mains", () => {
    const root = mount(`<main>A</main><main>B</main>`);
    const findings = collectFindings(root, ["landmark-structure"]);
    expect(findings.some((f) => /exactly one <main>/.test(f.message))).toBe(
      true,
    );
  });

  it("flags duplicate banner and contentinfo landmarks", () => {
    const root = mount(
      `<main>x</main>
       <header>a</header><header>b</header>
       <footer>a</footer><footer>b</footer>`,
    );
    const findings = collectFindings(root, ["landmark-structure"]);
    expect(findings.some((f) => /banner/.test(f.message))).toBe(true);
    expect(findings.some((f) => /contentinfo/.test(f.message))).toBe(true);
  });

  it("passes a single main", () => {
    const root = mount(`<main>A</main>`);
    expect(collectFindings(root, ["landmark-structure"])).toEqual([]);
  });
});

describe("collectFindings — rule selection & aggregation", () => {
  it("runs only the requested rules", () => {
    // Unlabeled button (labels rule) AND missing main (landmark rule) present.
    const root = mount(`<button></button>`);
    const onlyLabels = collectFindings(root, ["no-unlabeled-interactive"]);
    expect(onlyLabels.every((f) => f.rule === "no-unlabeled-interactive")).toBe(
      true,
    );
    // Restricting to landmarks must not surface the button.
    const onlyLandmarks = collectFindings(root, ["landmark-structure"]);
    expect(onlyLandmarks.every((f) => f.rule === "landmark-structure")).toBe(
      true,
    );
  });

  it("defaults to all rules and aggregates findings across them", () => {
    // h1->h3 skip + unlabeled button + no main → three distinct rules fire.
    const root = page(`<h1>A</h1><h3>B</h3><button></button>`);
    const findings = collectFindings(root);
    const rules = new Set(findings.map((f) => f.rule));
    expect(rules.has("no-unlabeled-interactive")).toBe(true);
    expect(rules.has("heading-order")).toBe(true);
    expect(rules.has("landmark-structure")).toBe(true);
  });

  it("returns nothing for a clean subtree", () => {
    const root = mount(
      `<main><h1>Title</h1><button>Go</button><a href="#">Docs</a></main>`,
    );
    expect(collectFindings(root, ALL_RULES)).toEqual([]);
  });
});

describe("collectFindings — image-alt", () => {
  it("flags an image with no accessible name", () => {
    const root = mount(`<img src="a.png">`);
    const findings = collectFindings(root, ["image-alt"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "image-alt",
      severity: "warning",
    });
  });

  it("passes an image with alt text", () => {
    const root = mount(`<img src="a.png" alt="A logo">`);
    expect(collectFindings(root, ["image-alt"])).toEqual([]);
  });

  it("passes a decorative image (alt='')", () => {
    const root = mount(`<img src="a.png" alt="">`);
    expect(collectFindings(root, ["image-alt"])).toEqual([]);
  });

  // role="img" makes its children presentational: the text inside is never
  // announced, and Chromium leaves the image unnamed.
  it("flags a role=img whose only text is its own content", () => {
    const root = mount(`<div role="img">text img</div>`);
    expect(collectFindings(root, ["image-alt"])).toHaveLength(1);
  });

  it("passes a role=img named by aria-label", () => {
    const root = mount(`<div role="img" aria-label="Chart">text img</div>`);
    expect(collectFindings(root, ["image-alt"])).toEqual([]);
  });

  // ARIA 1.3's `image` is a synonym of `img` — the rule must not be dodged by
  // spelling the role the other way.
  it("flags an unnamed role=image, the img synonym", () => {
    const root = mount(`<span role="image">🎉</span>`);
    const findings = collectFindings(root, ["image-alt"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: "image-alt", role: "img" });
  });

  it("passes a role=image named by aria-label", () => {
    const root = mount(`<span role="image" aria-label="Party">🎉</span>`);
    expect(collectFindings(root, ["image-alt"])).toEqual([]);
  });

  // Only <img> has an `alt` attribute, so the advice follows the element.
  it("keeps the alt advice for an <img>", () => {
    const root = mount(`<img src="data:,">`);
    expect(collectFindings(root, ["image-alt"])[0]?.message).toBe(
      'Image has no accessible name: <img> — add alt text, or mark it decorative with alt="".',
    );
  });

  it("advises <title> or aria-label for an unnamed <svg>", () => {
    const root = mount(
      `<svg width="10" height="10"><rect width="5" height="5"/></svg>`,
    );
    const findings = collectFindings(root, ["image-alt"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toBe(
      'Image has no accessible name: <svg> — add a <title> or aria-label, or aria-hidden="true" if it is decorative.',
    );
  });

  // A button's, tab's or option's children are presentational (WAI-ARIA 1.2
  // §5.2.9), so an image inside a named one is never met by AT.
  it.each([
    [
      "a button named by aria-label",
      `<button aria-label="Open settings">${SVG_ICON}</button>`,
    ],
    ["a button named by its text", `<button>Save ${SVG_ICON}</button>`],
    ["a named tab", `<div role="tab" aria-label="Inbox">${SVG_ICON}</div>`],
    [
      "a named checkbox",
      `<div role="checkbox" aria-checked="false" aria-label="Agree">${SVG_ICON}</div>`,
    ],
    [
      "a named option",
      `<div role="listbox" aria-label="L"><div role="option" aria-label="One">${SVG_ICON}</div></div>`,
    ],
    [
      "a named button, nested deeper",
      `<button aria-label="Go"><span>${SVG_ICON}</span></button>`,
    ],
  ])("skips an unnamed svg inside %s", (_label, html) => {
    const root = mount(html);
    expect(collectFindings(root, ["image-alt"])).toEqual([]);
  });

  // A link's children are not presentational, and an unnamed button's image
  // is what would name it, so both are still reported.
  it.each([
    ["a named link", `<a href="/x">Home ${SVG_ICON}</a>`],
    ["an unnamed button", `<button>${SVG_ICON}</button>`],
    [
      "an unnamed button inside a named option",
      `<div role="listbox" aria-label="L"><div role="option" aria-label="One"><button>${SVG_ICON}</button></div></div>`,
    ],
  ])("still flags an unnamed svg inside %s", (_label, html) => {
    const root = mount(html);
    expect(collectFindings(root, ["image-alt"])).toHaveLength(1);
  });

  it("advises aria-label or aria-labelledby for a role=img on another element", () => {
    const root = mount(`<span role="img"></span>`);
    const findings = collectFindings(root, ["image-alt"]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toBe(
      'Image has no accessible name: <span> — add aria-label or aria-labelledby, or aria-hidden="true" if it is decorative.',
    );
  });

  it("still passes a named <svg> and an aria-hidden <svg>", () => {
    expect(
      collectFindings(mount(`<svg><title>T</title><rect/></svg>`), [
        "image-alt",
      ]),
    ).toEqual([]);
    expect(
      collectFindings(mount(`<svg aria-label="L"><rect/></svg>`), [
        "image-alt",
      ]),
    ).toEqual([]);
    expect(
      collectFindings(mount(`<svg aria-hidden="true"><rect/></svg>`), [
        "image-alt",
      ]),
    ).toEqual([]);
  });
});

describe("listByRole", () => {
  it("lists links only, with names and locators", () => {
    const root = mount(
      `<a id="home" href="/x">Home</a><a href="/y">Docs</a><button>Go</button>`,
    );
    const out = listByRole(root, "link");
    const lines = out.split("\n");
    expect(lines).toHaveLength(2);
    expect(out).toMatch(/link "Home"/);
    expect(out).toMatch(/link "Docs"/);
    expect(out).not.toMatch(/button/);
    expect(out).toContain("#home"); // locator
  });

  it("lists form controls (the 'form' group), not buttons", () => {
    const root = mount(
      `<input aria-label="Email"><input type="checkbox" aria-label="Ok"><button>Go</button>`,
    );
    const out = listByRole(root, "form");
    expect(out).toMatch(/textbox "Email"/);
    expect(out).toMatch(/checkbox "Ok"/);
    expect(out).not.toMatch(/button/);
  });

  it("adds each field's announced value only when asked (ADR-0001)", () => {
    const root = mount(
      `<input aria-label="Email" value="jane@x.com"><input type="password" aria-label="Password" value="hunter2">`,
    );
    expect(listByRole(root, "form")).not.toContain(" = ");
    const out = listByRole(root, "form", { values: true });
    expect(out).toMatch(/textbox "Email" = "jane@x\.com"/);
    expect(out).toMatch(/textbox "Password" = "\[redacted\]"/);
    expect(out).not.toContain("hunter2");
  });

  it("lists images", () => {
    const root = mount(`<img alt="A logo"><p>text</p>`);
    expect(listByRole(root, "image")).toMatch(/img "A logo"/);
  });

  describe("nothing matched", () => {
    // A bare "(none)" answered three different questions identically. Each of
    // these is a different problem with a different fix, so each says which.
    it("reports how much was scanned, so an empty page is distinguishable", () => {
      const out = listByRole(mount(`<p>hi</p><p>there</p>`), "link");
      expect(out).toMatch(/^\(none — filter "link" matched 0 of \d+ nodes;/);
      // The denominator has to be real — a hardcoded 0 would defeat the point.
      expect(out).not.toMatch(/0 of 0 nodes/);
    });

    it("names the roles the filter looks for", () => {
      // `image` looks for exactly `img`, so a page whose graphics are figures
      // reports none — unexplainable without the role named.
      expect(listByRole(mount(`<figure>chart</figure>`), "image")).toMatch(
        /it looks for role img\)$/,
      );
    });

    it("names all of a multi-role group", () => {
      // And `form` looks for the FIELDS — it does not include the `form` role,
      // which lives under `landmark`. That reads as a bug until you see the list.
      const out = listByRole(mount(`<p>hi</p>`), "form");
      expect(out).toMatch(/it looks for roles /);
      for (const role of ["textbox", "checkbox", "searchbox", "slider"]) {
        expect(out).toContain(role);
      }
      expect(out).not.toMatch(/looks for .*\bform\b/);
    });

    it("says the tree was empty, rather than blaming the filter", () => {
      // Nothing extracted at all: the page never loaded, or extraction failed.
      // Reporting "0 of 0 matched" would point at the wrong thing.
      const out = listByRole(
        { nodes: new Map(), rootId: "", source: { producer: "dom" } },
        "link",
      );
      expect(out).toMatch(/the tree is empty/);
      expect(out).toMatch(/may not have loaded, or extraction failed/);
    });

    it("still reports an unknown filter as such", () => {
      expect(listByRole(mount(`<p>hi</p>`), "nope" as never)).toBe(
        '(unknown filter "nope")',
      );
    });

    it("never returns an empty string — callers need no sentinel", () => {
      for (const filter of [
        "heading",
        "link",
        "button",
        "form",
        "landmark",
        "image",
      ] as const) {
        expect(listByRole(mount(`<p>hi</p>`), filter)).not.toBe("");
      }
    });
  });
});

describe("collectFindings — locators, context & severity", () => {
  it("uses an element id as the locator when present", () => {
    const root = mount(`<button id="go"></button>`);
    const [f] = collectFindings(root, ["no-unlabeled-interactive"]);
    expect(f?.locator).toBe("#go");
  });

  it("builds a path locator when there is no id", () => {
    const root = mount(`<div><span></span><button></button></div>`);
    const [f] = collectFindings(root, ["no-unlabeled-interactive"]);
    expect(f?.locator).toBeTruthy();
    expect(f?.locator).toMatch(/button/);
  });

  // A path stops at the top of its shadow root, so on its own `a` matched
  // the page's named link in the <nav>, not the unnamed one in #logo's root.
  it("locates a finding inside a shadow root from its host, across ' >>> '", () => {
    const root = mount(`<nav aria-label="Site"><a href="/help">Help</a></nav>
      <site-logo id="logo"></site-logo>
      <div><x-card></x-card></div>`);
    root.querySelector("#logo")!.attachShadow({ mode: "open" }).innerHTML =
      `<a href="/"><img src="x.gif"></a>`;
    const card = root.querySelector("x-card")!.attachShadow({ mode: "open" });
    card.innerHTML = `<button></button><button></button>`;

    const located = collectFindings(root, [
      "no-unlabeled-interactive",
      "image-alt",
    ]).map((f) => `${f.rule} @ ${f.locator}`);
    expect(located).toEqual(
      expect.arrayContaining([
        "no-unlabeled-interactive @ #logo >>> a",
        "image-alt @ #logo >>> a > img",
        "no-unlabeled-interactive @ body > div > div > x-card >>> button:nth-of-type(1)",
        "no-unlabeled-interactive @ body > div > div > x-card >>> button:nth-of-type(2)",
      ]),
    );
    expect(located).toHaveLength(4);
  });

  it("includes href context for links", () => {
    const root = mount(`<a href="/help/faq"></a>`);
    const [f] = collectFindings(root, ["no-unlabeled-interactive"]);
    expect(f?.context).toMatch(/href="\/help\/faq"/);
  });

  it("locates a strict tree's findings with no id or href from inside an editor", () => {
    // Some editors derive a heading's id from its text, and a link's URL in a
    // message box is what was typed or pasted. The native producer's locators
    // skip both; so does a strict DOM tree's, read from the live element.
    const root = mount(
      `<main><div id="ed" contenteditable><h2 id="plan-secret">plan</h2>` +
        `<p><a href="https://x.test/?token=secret"></a></p></div>` +
        `<a href="/help"></a></main>`,
    );
    const located = (tree: Element | ExtractionResult) =>
      collectFindings(tree, ["no-unlabeled-interactive"]).map((f) =>
        [f.locator, f.context].join(" "),
      );
    const loose = located(root);
    expect(loose[0]).toMatch(/token=secret/);
    const strict = located(extractA11yTree(root, { redactInput: true }));
    expect(strict).toHaveLength(2);
    expect(strict.join(" ")).not.toMatch(/secret/);
    // The editing host's id is the page's, and so is a link outside it.
    expect(strict[0]).toMatch(/^#ed > /);
    expect(strict[1]).toMatch(/href="\/help"/);
    // listByRole locates its rows the same way.
    expect(
      listByRole(extractA11yTree(root, { redactInput: true }), "heading"),
    ).not.toMatch(/secret/);
  });

  it("grades severity: interactive is error, heading order is warning", () => {
    const unlabeled = collectFindings(mount(`<button></button>`), [
      "no-unlabeled-interactive",
    ]);
    expect(unlabeled[0]?.severity).toBe("error");

    const heading = collectFindings(page(`<h2>Only</h2>`), ["heading-order"]);
    expect(heading[0]?.severity).toBe("warning");
  });
});

describe("collectFindings — locators on a pre-extracted tree", () => {
  // A native tree arrives in Node with no live elements behind it, so the
  // element-ref lookup `locate` normally uses finds nothing. The producer
  // computed the locator during its own document walk and parked it on the
  // `dom` facet; these pin that it survives into the finding. Without it a
  // native audit reports real defects with no address at all.
  function nativeNode(
    id: string,
    role: string,
    over?: {
      tagName?: string;
      locator?: string;
      name?: string;
      description?: string;
      attributes?: Record<string, string>;
    },
  ): SemanticNode {
    const { tagName, locator, name, description, attributes } = over ?? {};
    return {
      id,
      parentId: id === "ax-1" ? null : "ax-1",
      childIds: [],
      depth: id === "ax-1" ? 0 : 1,
      // `description` and `isExposedToAT` are required on `A11yInfo` and were
      // both missing — the second layer the cast hid. `isExposedToAT` is not
      // inert: `a11y-extractor` filters on it, so a fixture omitting it was
      // feeding `undefined` to a real predicate and getting the falsy branch by
      // accident. A native AX node in this tree is exposed; say so.
      a11y: {
        role,
        name: name ?? "",
        description: description ?? "",
        states: {},
        properties: {},
        isExposedToAT: true,
      },
      ...(tagName
        ? {
            dom: {
              tagName,
              attributes: attributes ?? {},
              textContent: null,
              // Required on `DomInfo` and omitted here. The `as SemanticNode`
              // below was what let it through — a cast on a fixture asserts the
              // shape is right instead of checking it, so the one thing the
              // fixture exists to be was the one thing nothing verified.
              descendantText: "",
              isHidden: false,
              ...(locator ? { locator } : {}),
            },
          }
        : {}),
    };
  }

  function nativeTree(nodes: SemanticNode[]): ExtractionResult {
    const root = nativeNode("ax-1", "document");
    root.childIds = nodes.map((n) => n.id);
    const all = new Map<string, SemanticNode>([["ax-1", root]]);
    for (const n of nodes) all.set(n.id, n);
    return {
      rootId: "ax-1",
      nodes: all,
      source: { producer: "native" },
    };
  }

  it("gives an unnamed svg image on a native tree the svg advice", () => {
    const tree = nativeTree([
      nativeNode("ax-dom-12", "img", {
        tagName: "svg",
        locator: "body > main > svg:nth-of-type(1)",
      }),
    ]);
    expect(collectFindings(tree, ["image-alt"])[0]?.message).toBe(
      'Image has no accessible name: <svg> — add a <title> or aria-label, or aria-hidden="true" if it is decorative.',
    );
  });

  // Chromium keeps an icon <svg> as an unnamed image child of its button, but
  // a button's children are presentational (WAI-ARIA 1.2 §5.2.9): AT meets the
  // button by its name, never the image.
  it("skips an unnamed image inside a named button on a native tree", () => {
    const button = nativeNode("ax-dom-20", "button", {
      tagName: "button",
      name: "Open settings",
    });
    const icon = nativeNode("ax-dom-21", "img", { tagName: "svg" });
    icon.parentId = button.id;
    button.childIds = [icon.id];
    const tree = nativeTree([button]);
    tree.nodes.set(icon.id, icon);
    expect(collectFindings(tree, ["image-alt"])).toEqual([]);
  });

  // The native producer grafts a frame's document under its iframe row, but
  // a named button around the <iframe> does not make the frame's images
  // presentational: the walk stops at the frame.
  it("still flags an unnamed image inside a frame under a named button", () => {
    const button = nativeNode("ax-dom-30", "button", {
      tagName: "div",
      name: "Preview",
    });
    const icon = nativeNode("ax-dom-31", "img", { tagName: "svg" });
    const frame = nativeNode("ax-dom-32", "Iframe", { tagName: "iframe" });
    const shot = nativeNode("ax-dom-33", "img", {
      tagName: "img",
      locator: "#preview >>> body > img",
    });
    icon.parentId = button.id;
    frame.parentId = button.id;
    button.childIds = [icon.id, frame.id];
    shot.parentId = frame.id;
    frame.childIds = [shot.id];
    const tree = nativeTree([button]);
    for (const n of [icon, frame, shot]) tree.nodes.set(n.id, n);
    expect(collectFindings(tree, ["image-alt"]).map((f) => f.locator)).toEqual([
      "#preview >>> body > img",
    ]);
  });

  it("uses the locator the producer precomputed", () => {
    const tree = nativeTree([
      nativeNode("ax-dom-10", "button", {
        tagName: "button",
        locator: "#go",
      }),
      nativeNode("ax-dom-11", "img", {
        tagName: "img",
        locator: "body > main > img:nth-of-type(2)",
      }),
    ]);
    const findings = collectFindings(tree, [
      "no-unlabeled-interactive",
      "image-alt",
    ]);
    expect(findings.map((f) => f.locator)).toEqual([
      "#go",
      "body > main > img:nth-of-type(2)",
    ]);
  });

  it("reports the name-required roles on a native tree, with and without a dom facet", () => {
    const tree = nativeTree(
      ["treeitem", "tooltip", "meter", "progressbar"].flatMap((role, i) => [
        nativeNode(`ax-dom-${i}a`, role, {
          tagName: "div",
          locator: `#n${i}`,
        }),
        nativeNode(`ax-${i}b`, role),
      ]),
    );
    const findings = collectFindings(tree, ["no-unlabeled-interactive"]);
    expect(findings).toHaveLength(8);
    expect(findings.filter((f) => f.locator)).toHaveLength(4);
    expect(findings.filter((f) => !f.tagName)).toHaveLength(4);
    expect(findings.every((f) => f.message.includes("Unlabeled element"))).toBe(
      true,
    );
  });

  it("still reports the finding when no locator was computed", () => {
    const findings = collectFindings(
      nativeTree([nativeNode("ax-dom-10", "button", { tagName: "button" })]),
      ["no-unlabeled-interactive"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.locator).toBeUndefined();
  });

  it("omits context, which needs a live element the native tree never has", () => {
    const findings = collectFindings(
      nativeTree([
        nativeNode("ax-dom-10", "link", { tagName: "a", locator: "#help" }),
      ]),
      ["no-unlabeled-interactive"],
    );
    expect(findings[0]?.locator).toBe("#help");
    expect(findings[0]?.context).toBeUndefined();
  });

  it("flags title-only and describedby-only form controls without a live element", () => {
    expect(
      collectFindings(
        nativeTree([
          nativeNode("ax-in", "textbox", {
            tagName: "input",
            name: "Email",
            attributes: { title: "Email" },
          }),
        ]),
        ["label-title-only"],
      ),
    ).toHaveLength(1);
    expect(
      collectFindings(
        nativeTree([
          nativeNode("ax-in", "textbox", {
            tagName: "input",
            description: "Email",
            attributes: { "aria-describedby": "hint" },
          }),
        ]),
        ["label-title-only"],
      ),
    ).toHaveLength(1);
    expect(
      collectFindings(
        nativeTree([
          nativeNode("ax-in", "textbox", {
            tagName: "input",
            name: "Email",
            description: "hint",
            attributes: { title: "hint" },
          }),
        ]),
        ["label-title-only"],
      ),
    ).toEqual([]);
    expect(
      collectFindings(
        nativeTree([
          nativeNode("ax-in", "textbox", {
            tagName: "input",
            name: "Email",
            attributes: { "aria-label": "Email", title: "Email" },
          }),
        ]),
        ["label-title-only"],
      ),
    ).toEqual([]);
  });
});

describe("collectFindings — a native tree's frames", () => {
  // A native tree grafts each frame's document under its `Iframe` row. The
  // frame is a document of its own: an embedded widget's `<h1>` or `<main>`
  // is not a second one of the page's.
  function framedTree(frameRole: string): ExtractionResult {
    const nodes = new Map<string, SemanticNode>();
    const add = (
      id: string,
      parentId: string | null,
      depth: number,
      role: string,
      name = "",
      properties: Record<string, string> = {},
    ): void => {
      nodes.set(id, {
        id,
        parentId,
        childIds: [],
        depth,
        a11y: {
          role,
          name,
          description: "",
          states: {},
          properties,
          isExposedToAT: true,
        },
      });
      if (parentId) nodes.get(parentId)!.childIds.push(id);
    };
    add("root", null, 0, "document");
    add("h1", "root", 1, "heading", "Checkout", { level: "1" });
    add("main", "root", 1, "main");
    add("frame", "main", 2, frameRole, "Payment");
    add("f-banner", "frame", 3, "banner");
    add("f-banner-2", "frame", 3, "banner");
    add("f-h1", "frame", 3, "heading", "Pay", { level: "1" });
    add("f-h4", "frame", 3, "heading", "Card", { level: "4" });
    add("f-main", "frame", 3, "main");
    add("f-button", "f-main", 4, "button");
    return { nodes, rootId: "root", source: { producer: "native" } };
  }

  it("keeps a frame's headings and landmarks out of the page's", () => {
    const findings = collectFindings(framedTree("Iframe"));
    expect(findings.map((f) => f.rule)).toEqual(["no-unlabeled-interactive"]);
  });

  it("still checks every control inside a frame", () => {
    const [finding] = collectFindings(framedTree("Iframe"), [
      "no-unlabeled-interactive",
    ]);
    expect(finding).toMatchObject({ role: "button" });
  });

  it("counts the same nodes as the page's when no frame holds them", () => {
    const rules = collectFindings(framedTree("group")).map((f) => f.rule);
    expect(rules.filter((r) => r === "heading-order")).toHaveLength(2);
    expect(rules.filter((r) => r === "landmark-structure")).toHaveLength(2);
  });
});

describe("an open modal dialog: the absence checks are skipped, not failed", () => {
  const NOT_H1 =
    "Not checked: Missing <h1> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.";
  const NOT_MAIN =
    "Not checked: Missing <main> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.";
  const PAGE_RULES = ["heading-order", "landmark-structure"] as const;

  // An aria-modal dialog over a page its author made inert, as WAI-ARIA 1.2
  // advises: the page's <h1> and <main> are out of the tree.
  const behindModal = (wrap: "inert" | 'aria-hidden="true"') =>
    page(
      `<main ${wrap}><h1>Orders</h1><p>Body</p></main>` +
        `<div role="dialog" aria-modal="true" aria-label="Edit order"><h2>Edit order</h2><button>Save</button></div>`,
    );

  it.each(["inert", 'aria-hidden="true"'] as const)(
    "a page made %s behind an aria-modal dialog: no Missing finding, two skips",
    (wrap) => {
      const root = behindModal(wrap);
      expect(collectFindings(root, [...PAGE_RULES])).toEqual([]);
      expect(skippedChecks(root, [...PAGE_RULES])).toEqual([
        { rule: "heading-order", message: NOT_H1, reason: "modal" },
        { rule: "landmark-structure", message: NOT_MAIN, reason: "modal" },
      ]);
    },
  );

  it("with the dialog removed, the same hidden page still gets Missing <main>", () => {
    const root = page(`<main inert><h1>Orders</h1></main>`);
    const messages = collectFindings(root, [...PAGE_RULES]).map(
      (f) => f.message,
    );
    expect(messages).toContain(
      "Missing <main>: a page should have one main landmark.",
    );
    expect(skippedChecks(root, [...PAGE_RULES])).toEqual([]);
  });

  it("an aria-modal dialog over a fully exposed page with an h1 and a main: no finding, no skip", () => {
    const root = page(
      `<main><h1>Orders</h1></main>` +
        `<div role="dialog" aria-modal="true" aria-label="Edit order"><button>Save</button></div>`,
    );
    expect(collectFindings(root, [...PAGE_RULES])).toEqual([]);
    expect(skippedChecks(root, [...PAGE_RULES])).toEqual([]);
  });

  it("still reports what the tree does show: a duplicate h1, a skipped level, two mains", () => {
    const root = page(
      `<main inert><h1>Page</h1></main>` +
        `<div role="dialog" aria-modal="true" aria-label="Edit">` +
        `<h1>One</h1><h1>Two</h1><h4>Deep</h4><main>a</main><main>b</main></div>`,
    );
    const messages = collectFindings(root, [...PAGE_RULES]).map(
      (f) => f.message,
    );
    expect(messages).toEqual([
      'Expected exactly one <h1>, found 2: "One", "Two"',
      'Heading level skipped: "Deep" is h4 but the previous heading was h1.',
      "Expected exactly one <main> landmark, found 2.",
    ]);
    expect(skippedChecks(root, [...PAGE_RULES])).toEqual([]);
  });

  it("an aria-modal dialog beside a page still in the tree hides nothing: Missing is reported", () => {
    // A cookie bar marked aria-modal, over a page that really lacks both.
    const root = page(
      `<div role="dialog" aria-modal="true" aria-label="Cookies"><button>OK</button></div>` +
        `<div><p>Content</p></div>`,
    );
    expect(
      collectFindings(root, [...PAGE_RULES]).map((f) => f.message),
    ).toEqual([
      "Missing <h1>: every document should have exactly one top-level heading.",
      "Missing <main>: a page should have one main landmark.",
    ]);
    expect(skippedChecks(root, [...PAGE_RULES])).toEqual([]);
  });

  it('aria-modal="false" is not a modal: the page is reported as usual', () => {
    const root = page(
      `<main inert><h1>Orders</h1></main>` +
        `<div role="dialog" aria-modal="false" aria-label="Edit"><button>Save</button></div>`,
    );
    expect(
      collectFindings(root, [...PAGE_RULES]).map((f) => f.message),
    ).toContain("Missing <main>: a page should have one main landmark.");
    expect(skippedChecks(root, [...PAGE_RULES])).toEqual([]);
  });

  it("only the asked-for rules are skipped", () => {
    const root = behindModal("inert");
    expect(skippedChecks(root, ["heading-order"])).toEqual([
      { rule: "heading-order", message: NOT_H1, reason: "modal" },
    ]);
    expect(skippedChecks(root, ["no-unlabeled-interactive"])).toEqual([]);
    // Skips never count as findings, so a full audit has no Missing line.
    expect(
      collectFindings(root).filter((f) => f.message.startsWith("Missing")),
    ).toEqual([]);
  });

  it("the DOM producer marks the aria-modal dialog modal, and nothing else", () => {
    const tree = extractA11yTree(behindModal("inert"));
    const dialogs = [...tree.nodes.values()].filter(
      (n) => n.a11y.role === "dialog",
    );
    expect(dialogs.map((d) => d.a11y.states["modal"])).toEqual([true]);
    const others = [...tree.nodes.values()].filter(
      (n) => n.a11y.role !== "dialog" && "modal" in n.a11y.states,
    );
    expect(others).toEqual([]);
  });

  it("assertions never pass over a skipped check", () => {
    const root = behindModal("inert");
    expect(() => assertHeadingOrder(root)).toThrow(A11yAssertionError);
    expect(() => assertHeadingOrder(root)).toThrow(NOT_H1);
    expect(() => assertLandmarkStructure(root)).toThrow(NOT_MAIN);
    let message = "";
    try {
      assertRules(root, [...PAGE_RULES]);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toBe(`${NOT_H1}\n${NOT_MAIN}`);
  });

  it("an assertion with findings lists them first, then the skips", () => {
    const root = page(
      `<main inert><h1>Page</h1></main>` +
        `<div role="dialog" aria-modal="true" aria-label="Edit"><h2>a</h2><h4>b</h4></div>`,
    );
    expect(() => assertHeadingOrder(root)).toThrow(
      `Found 1 accessibility issue:\n  - Heading level skipped: "b" is h4 but the previous heading was h2.\n${NOT_H1}`,
    );
  });

  it("an audit scoped to the aria-modal banner itself is skipped as scoped, not as a modal", () => {
    // The caller asked about one component; the tree never held the page, so
    // it can't say the page is hidden, only that it wasn't read.
    page(
      `<main><h1>Orders</h1></main>` +
        `<div id="b" role="dialog" aria-modal="true" aria-label="Cookies"><button>OK</button></div>`,
    );
    const banner = document.getElementById("b")!;
    expect(collectFindings(banner, [...PAGE_RULES])).toEqual([]);
    expect(skippedChecks(banner, [...PAGE_RULES]).map((s) => s.reason)).toEqual(
      ["scoped", "scoped"],
    );
  });

  it("reads exposure the way the rules do, aria-hidden inherited, in a DOM-view tree", () => {
    // extractDomTree keeps the aria-hidden subtree, each node flagged on its
    // own; the h1 inside is still out of the tree for AT.
    page(
      `<main aria-hidden="true"><h1>Orders</h1></main>` +
        `<div role="dialog" aria-modal="true" aria-label="Edit"><button>Save</button></div>`,
    );
    const tree = extractDomTree(document.body);
    expect(collectFindings(tree, [...PAGE_RULES])).toEqual([]);
    expect(skippedChecks(tree, [...PAGE_RULES]).map((s) => s.rule)).toEqual([
      "heading-order",
      "landmark-structure",
    ]);
  });

  // Chromium's tree while a `showModal()` dialog is open: the dialog, and
  // nothing else. `root` is the selector a scoped read stamps on its source.
  const nativeModal = (root?: string): ExtractionResult => {
    const node = (
      id: string,
      parentId: string | null,
      role: string,
      childIds: string[],
      states: Record<string, boolean> = {},
    ): [string, SemanticNode] => [
      id,
      {
        id,
        parentId,
        childIds,
        depth: parentId === null ? 0 : 1,
        a11y: {
          role,
          name: role,
          description: "",
          states,
          properties: {},
          isExposedToAT: true,
        },
      },
    ];
    return {
      nodes: new Map([
        node("dialog", null, "dialog", ["save"], { modal: true }),
        node("save", "dialog", "button", []),
      ]),
      rootId: "dialog",
      source: { producer: "native", ...(root ? { root } : {}) },
    };
  };

  it("a whole-document native tree holding only a modal skips both checks", () => {
    const tree = nativeModal();
    expect(collectFindings(tree, [...PAGE_RULES])).toEqual([]);
    expect(skippedChecks(tree, [...PAGE_RULES]).map((s) => s.message)).toEqual([
      NOT_H1,
      NOT_MAIN,
    ]);
  });

  it("a native tree scoped to the dialog itself is skipped as scoped, not as a modal", () => {
    // As with a DOM audit scoped to one component: the caller asked for the
    // dialog, so the tree never held the page and can't say it is hidden.
    const tree = nativeModal("dialog");
    expect(collectFindings(tree, [...PAGE_RULES])).toEqual([]);
    expect(skippedChecks(tree, [...PAGE_RULES]).map((s) => s.reason)).toEqual([
      "scoped",
      "scoped",
    ]);
  });
});

describe("a tree read with part of the page left out", () => {
  const PAGE_RULES = ["heading-order", "landmark-structure"] as const;
  const read = (html: string, exclude: string[]) =>
    extractDomTree(page(html), { exclude });

  it("is still the page's: what only that part had is missing", () => {
    const tree = read(`<main><h1 id="x">Orders</h1></main>`, ["#x"]);
    expect(
      collectFindings(tree, [...PAGE_RULES]).map((f) => f.message),
    ).toEqual([
      "Missing <h1>: every document should have exactly one top-level heading.",
    ]);
    expect(skippedChecks(tree, [...PAGE_RULES])).toEqual([]);
  });

  it("has no finding about that part", () => {
    const html = `<main><h1>Orders</h1></main><aside id="x"><h1>Tools</h1><button></button></aside>`;
    expect(collectFindings(read(html, []))).not.toEqual([]);
    expect(collectFindings(read(html, ["#x"]))).toEqual([]);
  });

  it("can't say what the page lacks when that part was the modal dialog over it", () => {
    const tree = read(`<p>Tools</p>`, ["p"]);
    const behind = {
      ...tree,
      source: { producer: "native", behindModal: true } as const,
    };
    expect(collectFindings(behind, [...PAGE_RULES])).toEqual([]);
    expect(skippedChecks(behind, [...PAGE_RULES]).map((s) => s.reason)).toEqual(
      ["modal", "modal"],
    );
  });

  it("says what the page lacks when the read says the dialog left didn't hide it", () => {
    const tree = read(
      `<div id="x"><p>Staging</p></div>` +
        `<div role="dialog" aria-modal="true" aria-label="Cookies"><button>OK</button></div>`,
      ["#x"],
    );
    const beside = {
      ...tree,
      source: { producer: "native", behindModal: false } as const,
    };
    expect(
      collectFindings(beside, [...PAGE_RULES]).map((f) => f.message),
    ).toEqual([
      "Missing <h1>: every document should have exactly one top-level heading.",
      "Missing <main>: a page should have one main landmark.",
    ]);
    expect(skippedChecks(beside, [...PAGE_RULES])).toEqual([]);
  });
});

describe("a page hidden behind its own dialog, read with part of it left out", () => {
  const PAGE_RULES = ["heading-order", "landmark-structure"] as const;
  const DIALOG = `<div role="dialog" aria-modal="true" aria-label="Edit order"><button>Save</button></div>`;
  const checks = (html: string, exclude: string[]) => {
    const tree = extractDomTree(page(html), { exclude });
    return {
      missing: collectFindings(tree, [...PAGE_RULES]).map(
        (f) => /Missing <\w+>/.exec(f.message)?.[0],
      ),
      skipped: skippedChecks(tree, [...PAGE_RULES]).map((s) => s.reason),
    };
  };
  const hiddenPage = `<div id="app" inert><main><h1>Orders</h1></main></div>`;

  it("can't say what the page lacks while what it hides is still the page's", () => {
    const skipped = { missing: [], skipped: ["modal", "modal"] };
    expect(checks(hiddenPage + DIALOG, [])).toEqual(skipped);
    expect(checks(hiddenPage + DIALOG, ["#not-mounted"])).toEqual(skipped);
    expect(checks(hiddenPage + DIALOG, ["h1"])).toEqual(skipped);
  });

  it("says what the page lacks when the hidden page is what was left out", () => {
    // Nothing is behind the dialog now: the two checks run, as they do on
    // the same page with the dialog closed.
    const missing = {
      missing: ["Missing <h1>", "Missing <main>"],
      skipped: [],
    };
    expect(checks(hiddenPage + DIALOG, ["#app"])).toEqual(missing);
    expect(
      checks(`<div id="app"><main><h1>Orders</h1></main></div>`, ["#app"]),
    ).toEqual(missing);
  });
});

describe("a tree scoped to one element: the absence checks are skipped, not failed", () => {
  const NOT_H1 =
    "Not checked: Missing <h1> — the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.";
  const NOT_MAIN =
    "Not checked: Missing <main> — the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.";
  const PAGE_RULES = ["heading-order", "landmark-structure"] as const;
  const MISSING = [
    "Missing <h1>: every document should have exactly one top-level heading.",
    "Missing <main>: a page should have one main landmark.",
  ];

  it("a component with neither: no Missing finding, two skips", () => {
    const card = mount(`<h2>Card</h2><p>Body</p>`);
    expect(collectFindings(card, [...PAGE_RULES])).toEqual([]);
    expect(skippedChecks(card, [...PAGE_RULES])).toEqual([
      { rule: "heading-order", message: NOT_H1, reason: "scoped" },
      { rule: "landmark-structure", message: NOT_MAIN, reason: "scoped" },
    ]);
  });

  it("the same markup read from <body> or <html> is the page: Missing is reported", () => {
    mount(`<h2>Card</h2><p>Body</p>`);
    for (const root of [document.body, document.documentElement]) {
      expect(
        collectFindings(root, [...PAGE_RULES]).map((f) => f.message),
      ).toEqual(MISSING);
      expect(skippedChecks(root, [...PAGE_RULES])).toEqual([]);
    }
  });

  it("an element that holds an h1 and a main: no finding, no skip", () => {
    const app = mount(`<main><h1>Orders</h1></main>`);
    expect(collectFindings(app, [...PAGE_RULES])).toEqual([]);
    expect(skippedChecks(app, [...PAGE_RULES])).toEqual([]);
  });

  it("each check is skipped on its own", () => {
    const app = mount(`<main><h2>Orders</h2></main>`);
    expect(skippedChecks(app, [...PAGE_RULES]).map((s) => s.rule)).toEqual([
      "heading-order",
    ]);
    expect(skippedChecks(app, ["landmark-structure"])).toEqual([]);
    expect(skippedChecks(app, ["no-unlabeled-interactive"])).toEqual([]);
  });

  it("still reports what the element does hold: a duplicate h1, a skipped level, two mains", () => {
    const root = mount(
      `<h1>One</h1><h1>Two</h1><h4>Deep</h4><main>a</main><main>b</main>`,
    );
    expect(
      collectFindings(root, [...PAGE_RULES]).map((f) => f.message),
    ).toEqual([
      'Expected exactly one <h1>, found 2: "One", "Two"',
      'Heading level skipped: "Deep" is h4 but the previous heading was h1.',
      "Expected exactly one <main> landmark, found 2.",
    ]);
    expect(skippedChecks(root, [...PAGE_RULES])).toEqual([]);
  });

  it("a root the DOM producer widened to the page for an overlay is the page", () => {
    // A menu portalled to <body>, outside the root: the producer reads the
    // whole page so the menu is in the tree, and that tree can answer.
    const root = mount(`<h2>Card</h2>`);
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.innerHTML = `<button role="menuitem">Edit</button>`;
    document.body.appendChild(menu);
    const tree = extractA11yTree(root);
    expect(tree.nodes.get(tree.rootId)?.dom?.tagName).toBe("body");
    expect(
      collectFindings(tree, [...PAGE_RULES]).map((f) => f.message),
    ).toEqual(MISSING);
    expect(skippedChecks(tree, [...PAGE_RULES])).toEqual([]);
  });

  // A two-node tree with no `dom` facet. `root` is the selector a scoped
  // native read stamps on its source.
  const bare = (source: ExtractionResult["source"]): ExtractionResult => {
    const node = (
      id: string,
      parentId: string | null,
      role: string,
      childIds: string[],
    ): [string, SemanticNode] => [
      id,
      {
        id,
        parentId,
        childIds,
        depth: parentId === null ? 0 : 1,
        a11y: {
          role,
          name: role,
          description: "",
          states: {},
          properties: {},
          isExposedToAT: true,
        },
      },
    ];
    return {
      nodes: new Map([
        node("form", null, "form", ["save"]),
        node("save", "form", "button", []),
      ]),
      rootId: "form",
      source,
    };
  };

  it("a native tree cut at a selector skips both, and a whole one reports both", () => {
    const scoped = bare({ producer: "native", root: "form" });
    expect(collectFindings(scoped, [...PAGE_RULES])).toEqual([]);
    expect(
      skippedChecks(scoped, [...PAGE_RULES]).map((s) => s.message),
    ).toEqual([NOT_H1, NOT_MAIN]);
    const whole = bare({ producer: "native" });
    expect(
      collectFindings(whole, [...PAGE_RULES]).map((f) => f.message),
    ).toEqual(MISSING);
    expect(skippedChecks(whole, [...PAGE_RULES])).toEqual([]);
  });

  it("a scoped native tree with nothing in it skips both", () => {
    // A root hidden from assistive technology: the cut leaves no node.
    const empty: ExtractionResult = {
      nodes: new Map(),
      rootId: "",
      source: { producer: "native", root: "#hidden" },
    };
    expect(collectFindings(empty, [...PAGE_RULES])).toEqual([]);
    expect(skippedChecks(empty, [...PAGE_RULES]).map((s) => s.reason)).toEqual([
      "scoped",
      "scoped",
    ]);
  });

  it("a DOM tree with no element on its root is audited as before", () => {
    // Built by hand, or carried without its `dom` facet: it says nothing
    // about where it was read, so it is not known to be scoped.
    const tree = bare({ producer: "dom" });
    expect(
      collectFindings(tree, [...PAGE_RULES]).map((f) => f.message),
    ).toEqual(MISSING);
    expect(skippedChecks(tree, [...PAGE_RULES])).toEqual([]);
  });

  it("assertions never pass over a skipped check", () => {
    const card = mount(`<h2>Card</h2>`);
    expect(() => assertHeadingOrder(card)).toThrow(A11yAssertionError);
    expect(() => assertHeadingOrder(card)).toThrow(NOT_H1);
    expect(() => assertLandmarkStructure(card)).toThrow(NOT_MAIN);
    // What the element holds is still asserted, and listed first.
    const skippedLevel = mount(`<h2>a</h2><h4>b</h4>`);
    expect(() => assertHeadingOrder(skippedLevel)).toThrow(
      `Found 1 accessibility issue:\n  - Heading level skipped: "b" is h4 but the previous heading was h2.\n${NOT_H1}`,
    );
  });

  it("an assertion passes on an element that holds what it looks for", () => {
    const app = mount(`<main><h1>Orders</h1><h2>Open</h2></main>`);
    expect(() => assertRules(app, [...PAGE_RULES])).not.toThrow();
  });
});
