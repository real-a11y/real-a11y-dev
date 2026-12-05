/**
 * `image-alt` must not report an image inside a named element whose children
 * are presentational.
 *
 * WAI-ARIA 1.2 §5.2.9: "The DOM descendants are presentational. User agents
 * SHOULD NOT expose descendants of this element through the platform
 * accessibility API." `button`, `checkbox`, `tab`, `option` and the other roles
 * marked that way are met by their own name. Chromium still keeps an icon
 * `<svg>` as an unnamed `image` child of its button, so the native tree carries
 * the node and the rule used to report it — on nearly every page with an icon
 * button.
 *
 * A link's children are not presentational, so the `svg` inside a named link is
 * still reported, as is an image inside a button that has no name of its own.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e presentational-image-alt`
 */

import { collectFindings } from "@real-a11y-dev/audit";
import { BrowserSession } from "@real-a11y-dev/browser";
import { afterAll, describe, expect, it } from "vitest";

const ICON = `<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>`;

const FIXTURE = `<!doctype html><html lang="en"><head><title>Icons</title></head><body><main>
  <h1>Icons</h1>
  <button id="labelled" aria-label="Open settings">${ICON}</button>
  <button id="texted">Save ${ICON}</button>
  <div id="tab" role="tab" aria-label="Inbox">${ICON}</div>
  <a id="link" href="/x">Home ${ICON}</a>
  <button id="unnamed">${ICON}</button>
</main></body></html>`;

const session = new BrowserSession({ headless: true });

afterAll(async () => {
  await session.close();
});

function imageAltLocators(
  findings: { rule: string; locator?: string }[],
): string[] {
  return findings
    .filter((f) => f.rule === "image-alt")
    .map((f) => f.locator ?? "(none)")
    .sort((a, b) => a.localeCompare(b));
}

describe("image-alt — presentational children", () => {
  it("skips an image inside a named button or tab, in both producers", async () => {
    await session.open("data:text/html," + encodeURIComponent(FIXTURE));

    const dom = imageAltLocators((await session.snapshot("body")).findings);
    const native = imageAltLocators(
      collectFindings(await session.nativeTree()),
    );

    const expected = ["#link > svg", "#unnamed > svg"];
    expect(native).toEqual(expected);
    expect(dom).toEqual(expected);
  });
});
