/**
 * The audit's `label-title-only` rule on what jsdom can't render, against real
 * Chromium: a label whose only content is CSS-generated, which the name
 * computation reads and then trims away. Both paths: the DOM producer's
 * in-page audit (`session.snapshot`) and the native tree's
 * (`collectFindings` over `session.nativeTree()`).
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e label-title-only`
 */

import { collectFindings } from "@real-a11y-dev/audit";
import { BrowserSession } from "@real-a11y-dev/browser";
import { afterAll, describe, expect, it } from "vitest";

const page = (style: string, field: string) =>
  `<!doctype html><html lang="en"><head><style>${style}</style></head>` +
  `<body><main><h1>t</h1>${field}<p id="hint">Email</p></main></body></html>`;

describe("label-title-only, against Chromium", () => {
  const session = new BrowserSession({ headless: true });
  afterAll(async () => {
    await session.close();
  });

  /** The `label-title-only` findings on both paths. */
  const findings = async (html: string): Promise<[string, number][]> => {
    await session.open("data:text/html," + encodeURIComponent(html));
    const rules = ["label-title-only"] as const;
    const dom = (await session.snapshot("body", { rules: [...rules] }))
      .findings;
    const native = collectFindings(await session.nativeTree(), [...rules]);
    return [
      ["dom", dom.length],
      ["native", native.length],
    ];
  };

  it("flags a field whose wrapping label holds only generated spaces", async () => {
    for (const [at, count] of await findings(
      page(
        `label::before { content: " "; }`,
        `<label><input aria-describedby="hint"></label>`,
      ),
    )) {
      expect(count, at).toBe(1);
    }
  });

  it("passes one whose label generates text", async () => {
    for (const [at, count] of await findings(
      page(
        `label::before { content: "Email"; }`,
        `<label><input aria-describedby="hint"></label>`,
      ),
    )) {
      expect(count, at).toBe(0);
    }
  });
});
