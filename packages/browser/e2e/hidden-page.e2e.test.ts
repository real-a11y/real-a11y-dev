/**
 * Core's `domHidesPage` against Chromium's own tree: what the markup says is
 * an `<h1>` or a `<main>` while something hides it, and what Chromium makes of
 * the same element in the open. Chromium says nothing of a hidden one, so this
 * is the only place the two can be held side by side.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e`
 * (needs a Chromium binary: `pnpm exec playwright install chromium`).
 */

import { domHidesPage, type DomChoiceNode } from "@real-a11y-dev/core";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TAGS = ["h1", "h2", "main", "div"];

const TOKENS = [
  ..."none presentation region form heading main tab group bogus".split(" "),
  "NONE",
];
/** No `role`, each token, and each pair of them. */
const ROLES: (string | null)[] = [
  null,
  "",
  ...TOKENS,
  ...TOKENS.flatMap((first) =>
    TOKENS.filter((next) => next !== first).map((next) => `${first} ${next}`),
  ),
  // Skipped where nothing around it gives it a context, as here.
  "listitem none",
  "option",
];

/** Global in ARIA 1.1 or later; those that take ids are given a real one. */
const IDREFS =
  "aria-controls aria-describedby aria-details aria-errormessage aria-flowto aria-labelledby aria-owns";
const VALUES =
  "aria-atomic aria-braillelabel aria-brailleroledescription aria-busy aria-current aria-description aria-disabled aria-haspopup aria-invalid aria-keyshortcuts aria-label aria-live aria-relevant aria-roledescription";
const ATTRIBUTES: [string, string][] = [
  ...IDREFS.split(" ").map((name): [string, string] => [name, "ref"]),
  ...VALUES.split(" ").map((name): [string, string] => [name, "true"]),
  ...`${IDREFS} ${VALUES}`
    .split(" ")
    .map((name): [string, string] => [name, ""]),
  ["aria-label", " "],
  ["aria-labelledby", "nowhere"],
  ["aria-hidden", "false"],
  ["title", "T"],
  ["title", ""],
  ["tabindex", "-1"],
  ["tabindex", "3x"],
  ["tabindex", ""],
  ["contenteditable", ""],
  ["contenteditable", "PLAINTEXT-ONLY"],
  ["contenteditable", "false"],
  ["aria-level", "1"],
  ["aria-level", "2"],
  ["aria-level", "0"],
  ["aria-level", "12"],
  ["aria-level", "x"],
  ["aria-expanded", "true"],
  ["class", "x"],
];

const MARKUP = TAGS.flatMap((tag) =>
  ROLES.flatMap((role) =>
    [null, ...ATTRIBUTES].map((attribute) => {
      const own = role === null ? "" : ` role="${role}"`;
      const other = attribute ? ` ${attribute[0]}="${attribute[1]}"` : "";
      return `<${tag}${own}${other}>x</${tag}>`;
    }),
  ),
);

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
}, 60_000);
afterAll(() => browser?.close());

/** `document` as it would be walked with `element` all there is, and inert. */
const hiding = (
  element: DomChoiceNode,
  target: DomChoiceNode,
): DomChoiceNode => ({
  nodeType: 9,
  children: [
    {
      backendNodeId: -1,
      nodeType: 1,
      nodeName: "HTML",
      children: [
        {
          backendNodeId: -2,
          nodeType: 1,
          nodeName: "DIV",
          attributes: ["inert", ""],
          children: [{ ...element, children: [] }],
        },
        target,
      ],
    },
  ],
});

describe("the markup of a hidden <h1> or <main>", () => {
  it("is read as Chromium reads it in the open", async () => {
    const page = await browser.newPage();
    const client = await page.context().newCDPSession(page);
    await page.setContent(
      `<!doctype html><p id="ref">Ref</p>${MARKUP.map((m) => `<div class="case">${m}</div>`).join("")}`,
    );
    const { root } = (await client.send("DOM.getDocument", {
      depth: -1,
    })) as unknown as { root: DomChoiceNode };
    const { nodes } = await client.send("Accessibility.getFullAXTree");
    const exposed = new Map(
      nodes.filter((n) => !n.ignored).map((n) => [n.backendDOMNodeId, n]),
    );
    const [target, ...cases] = root.children!.find((n) => n.nodeType === 1)!
      .children![1].children!;
    expect(cases).toHaveLength(MARKUP.length);

    const differ = cases.flatMap(({ children }, i) => {
      const element = children![0];
      const ax = exposed.get(element.backendNodeId);
      const level = ax?.properties?.find((p) => p.name === "level")?.value;
      const chromium =
        ax?.role?.value === "main" ||
        (ax?.role?.value === "heading" && level?.value === 1);
      const ours = domHidesPage(hiding(element, target), () => false);
      return ours === chromium ? [] : [{ markup: MARKUP[i], chromium, ours }];
    });
    await page.close();
    expect(differ).toEqual([]);
  }, 120_000);
});
