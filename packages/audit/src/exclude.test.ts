import { extractA11yTree } from "@real-a11y-dev/core";
import { afterEach, describe, expect, it } from "vitest";

import {
  A11yAssertionError,
  assertDialogsLabeled,
  assertHeadingOrder,
  assertLandmarkStructure,
  assertNoUnlabeledInteractive,
  assertRules,
  assertUniqueInteractiveNames,
  auditTree,
  collectFindings,
  listByRole,
  skippedChecks,
} from "./index.js";

afterEach(() => {
  document.body.innerHTML = "";
});

/** A sound page, and a dev overlay with one of every problem. */
const PAGE = `
  <div id="app">
    <main><h1>Orders</h1><button type="button">New order</button></main>
  </div>
  <aside id="dev-overlay">
    <h4>Mock responses</h4>
    <button type="button"></button>
    <button type="button">Reset</button>
    <button type="button">Reset</button>
    <div role="dialog"><button type="button">Close</button></div>
    <div role="main">Overlay's own main</div>
  </aside>
  <aside id="chat">Chat</aside>`;

const OUT = { exclude: ["#dev-overlay"] };

function page(html = PAGE): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

const rules = (root: Element, options?: { exclude: string[] }) => [
  ...new Set(collectFindings(root, undefined, options).map((f) => f.rule)),
];

describe("the audit helpers, with exclude", () => {
  it("judges nothing in what is left out", () => {
    expect(rules(page())).toEqual(
      expect.arrayContaining([
        "no-unlabeled-interactive",
        "heading-order",
        "dialog-labeled",
        "landmark-structure",
        "unique-interactive-names",
      ]),
    );
    expect(rules(page(), { exclude: ["#dev-overlay", "#chat"] })).toEqual([]);
  });

  it("still checks the whole page, and what was left out doesn't count", () => {
    // The page's only <h1> is what went: the page is missing one.
    const findings = collectFindings(page(), ["heading-order"], {
      exclude: ["h1", "#dev-overlay"],
    });
    expect(findings.map((f) => f.message).join("\n")).toMatch(/<h1>/);
    // And nothing was skipped for it, as a read from one element would be.
    expect(
      skippedChecks(page(), ["heading-order", "landmark-structure"], OUT),
    ).toEqual([]);
    page(
      `<div id="app"><p>No heading yet</p></div><aside id="chat">Chat</aside>`,
    );
    const app = document.querySelector("#app")!;
    expect(skippedChecks(app, ["heading-order"])).toHaveLength(1);
    expect(
      skippedChecks(document.body, ["heading-order"], { exclude: ["#chat"] }),
    ).toEqual([]);
  });

  it("gives the same findings and skips together", () => {
    const { findings, skipped } = auditTree(page(), undefined, OUT);
    expect(findings).toEqual(collectFindings(page(), undefined, OUT));
    expect(skipped).toEqual(skippedChecks(page(), undefined, OUT));
  });

  it.each([
    ["assertNoUnlabeledInteractive", assertNoUnlabeledInteractive],
    ["assertHeadingOrder", assertHeadingOrder],
    ["assertDialogsLabeled", assertDialogsLabeled],
    ["assertUniqueInteractiveNames", assertUniqueInteractiveNames],
  ] as const)("%s passes once the overlay is out", (fn, assert) => {
    expect(() => assert(page())).toThrow(A11yAssertionError);
    expect(() => assert(page(), OUT)).not.toThrow();
    // A root inside the list is refused, in the helper's own name.
    page();
    expect(() =>
      assert(document.querySelector("#dev-overlay h4")!, OUT),
    ).toThrow(
      new TypeError(
        `${fn}: the root element is inside what exclude leaves out, so there is nothing to read.`,
      ),
    );
  });

  it("assertLandmarkStructure passes once both complementary regions are out", () => {
    const html = `<main><h1>Orders</h1></main>
      <div id="a" role="region">One</div><main id="b">Second main</main>`;
    expect(() => assertLandmarkStructure(page(html))).toThrow(
      A11yAssertionError,
    );
    expect(() =>
      assertLandmarkStructure(page(html), { exclude: ["#b"] }),
    ).not.toThrow();
  });

  it("assertRules takes the list after its rules", () => {
    const all = ["no-unlabeled-interactive", "dialog-labeled"] as const;
    expect(() => assertRules(page(), all)).toThrow(A11yAssertionError);
    expect(() => assertRules(page(), all, OUT)).not.toThrow();
  });

  it("listByRole lists what is left", () => {
    expect(listByRole(page(), "button", OUT)).toMatch(
      /^button "New order"[^\n]*$/,
    );
    expect(listByRole(page(), "heading", OUT)).toMatch(
      /^heading "Orders"[^\n]*$/,
    );
  });

  it("takes a tree read with the same list, and refuses any other", () => {
    const read = extractA11yTree(page(), OUT);
    expect(collectFindings(read, ["dialog-labeled"], OUT)).toEqual([]);
    expect(() =>
      collectFindings(read, undefined, { exclude: ["#chat"] }),
    ).toThrow(
      new TypeError(
        "collectFindings: { exclude } needs a tree read with the same list. " +
          "Pass the DOM root instead, or extract with { exclude }.",
      ),
    );
    expect(() => assertHeadingOrder(extractA11yTree(page()), OUT)).toThrow(
      /^assertHeadingOrder: \{ exclude \} needs a tree read with the same list/,
    );
  });

  it("throws on a string that is not a selector", () => {
    expect(() =>
      collectFindings(page(), undefined, { exclude: ["!!"] }),
    ).toThrow('Invalid exclude: "!!".');
  });
});

describe("a dialog the page marks modal, with exclude", () => {
  const dialog = `<div id="dialog" role="dialog" aria-modal="true" aria-label="Cookies">
      <button type="button">Accept</button>
    </div>`;
  const skipped = (html: string, exclude: string[]) =>
    skippedChecks(page(html), ["heading-order", "landmark-structure"], {
      exclude,
    }).map((skip) => skip.rule);

  it("checks the page when what is left is the dialog alone, and the page was never hidden", () => {
    // Left out, the app is no page hidden behind a dialog: the page-level
    // checks run, and report what the page now lacks.
    const html = `<div id="app"><main><h1>Page</h1></main></div>${dialog}`;
    expect(skipped(html, ["#app"])).toEqual([]);
    expect(rules(page(html), { exclude: ["#app"] })).toEqual(
      expect.arrayContaining(["heading-order", "landmark-structure"]),
    );
  });

  it("skips the page's checks when the dialog went and the page is hidden", () => {
    const html = `<div id="app" inert><main><h1>Page</h1></main></div>${dialog}`;
    expect(skipped(html, ["#dialog"])).toEqual([
      "heading-order",
      "landmark-structure",
    ]);
    expect(rules(page(html), { exclude: ["#dialog"] })).toEqual([]);
  });
});
