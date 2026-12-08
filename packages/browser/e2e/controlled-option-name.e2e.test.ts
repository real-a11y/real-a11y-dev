/**
 * An option a sensitive field names directly, read into another node's name or
 * description, against real Chromium.
 *
 * `<input autocomplete="cc-exp-month" aria-controls="o3">` points at the
 * chosen option itself, not at the listbox around it, and Chromium lends that
 * option's text to whatever names or describes something by it, or by a part
 * of it: `<button aria-labelledby="o3">` is `button "03"`, hidden list or not.
 * The option's text is the field's value (ADR-0001), so both producers
 * withhold it: the DOM one in `readsSensitivePopup`, the native one in core's
 * `withholdPopupChoiceNames`. This pins both to what Chromium reports, taken
 * from its raw CDP tree, so a milestone that changes it fails here.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e controlled-option-name`
 */

import { REDACTED_VALUE } from "@real-a11y-dev/core";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { domById, nativeById, rawById, type ById } from "./names-by-id.js";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

afterAll(async () => {
  await browser.close();
});

/**
 * A month combobox pointing at its chosen option, `o3`, with a button named
 * by it, one named by a part of it, and one described by it. `list` is the
 * listbox's extra markup: `hidden` for a collapsed popup.
 */
const markup = (autocomplete: string, list = "", expanded = "true") => `
  <input role="combobox" aria-label="Month" aria-expanded="${expanded}"
    autocomplete="${autocomplete}" aria-controls="o3">
  <ul role="listbox" aria-label="Months" ${list}>
    <li role="option" id="o1" aria-selected="false">01</li>
    <li role="option" id="o3" aria-selected="true"><span id="o3t">03</span></li>
  </ul>
  <button id="named" aria-labelledby="o3"></button>
  <button id="part" aria-labelledby="o3t"></button>
  <button id="described" aria-describedby="o3">Pay</button>
`;

/** Each producer's reading, in each mode. */
async function readings(): Promise<[string, ById][]> {
  const out: [string, ById][] = [];
  for (const redactInput of [false, true]) {
    out.push([`dom, strict: ${redactInput}`, await domById(page, redactInput)]);
    out.push([
      `native, strict: ${redactInput}`,
      await nativeById(page, redactInput),
    ]);
  }
  return out;
}

describe("an option a sensitive field names directly, against Chromium", () => {
  it.each([
    ["an open list", ""],
    ["a hidden list", "hidden"],
  ])(
    "is withheld from a name or description read from it, in %s",
    async (_list, list) => {
      await page.setContent(
        markup("cc-exp-month", list, list ? "false" : "true"),
      );
      const raw = await rawById(page);
      // Chromium itself lends the option's text, hidden or not.
      expect(raw["named"]?.name).toBe("03");
      expect(raw["part"]?.name).toBe("03");
      expect(raw["described"]?.description).toBe("03");

      for (const [at, read] of await readings()) {
        expect(read["named"]?.name, at).toBe(REDACTED_VALUE);
        expect(read["part"]?.name, at).toBe(REDACTED_VALUE);
        expect(read["described"]?.name, at).toBe("Pay");
        expect(read["described"]?.description ?? "", at).toBe("");
      }
    },
  );

  it("keeps the options' own names", async () => {
    await page.setContent(markup("cc-exp-month"));
    for (const [at, read] of await readings()) {
      expect(read["o1"]?.name, at).toBe("01");
      expect(read["o3"]?.name, at).toBe("03");
    }
  });

  it("is withheld from every copy of the option's id", async () => {
    // A page that renders the form twice, a hidden copy first: every id is
    // repeated, and each reference resolves to the hidden copy's element.
    await page.setContent(`
      <div hidden>${markup("cc-exp-month")}</div>
      ${markup("cc-exp-month")}
    `);
    const raw = await rawById(page);
    expect(raw["named"]?.name).toBe("03");
    for (const [at, read] of await readings()) {
      expect(read["named"]?.name, at).toBe(REDACTED_VALUE);
      expect(read["part"]?.name, at).toBe(REDACTED_VALUE);
    }
  });

  it("is withheld from a mark inside the chosen option labelled by a part beside it", async () => {
    await page.setContent(`
      <input role="combobox" aria-label="Month" aria-expanded="true"
        autocomplete="cc-exp-month" aria-controls="o3" aria-activedescendant="o3">
      <ul role="listbox" aria-label="Months">
        <li role="option" id="o1" aria-selected="false">01</li>
        <li role="option" id="o3" aria-selected="true">03<span id="c"
          style="display:none">chosen</span><span role="img" id="mark"
          aria-labelledby="c"></span></li>
      </ul>
    `);
    expect((await rawById(page))["mark"]?.name).toBe("chosen");
    for (const [at, read] of await readings()) {
      expect(read["mark"]?.name, at).toBe(REDACTED_VALUE);
      // The DOM producer withholds the option's name built around the mark
      // too. The native one still prints Chromium's "03 chosen" for it, as on
      // main: a name from content folding in a withheld child is a gap of the
      // popup pass, not of this rule, and is left for its own fix.
      if (at.startsWith("dom")) {
        expect(read["o3"]?.name ?? "", at).not.toContain("chosen");
      }
    }
  });

  it("is withheld from a group labelled by the chosen option it holds", async () => {
    await page.setContent(`
      <input role="combobox" aria-label="Month" aria-expanded="true"
        autocomplete="cc-exp-month" aria-controls="o3">
      <div role="group" id="group" aria-labelledby="o3">
        <ul role="listbox" aria-label="Months">
          <li role="option" id="o1" aria-selected="false">01</li>
          <li role="option" id="o3" aria-selected="true">03</li>
        </ul>
      </div>
    `);
    expect((await rawById(page))["group"]?.name).toBe("03");
    for (const [at, read] of await readings()) {
      expect(read["group"]?.name, at).toBe(REDACTED_VALUE);
    }
  });

  it("is read as Chromium reads it when the field is not sensitive", async () => {
    await page.setContent(markup("off"));
    for (const [at, read] of await readings()) {
      if (at.endsWith("true")) continue;
      expect(read["named"]?.name, at).toBe("03");
      expect(read["described"]?.description, at).toBe("03");
    }
  });
});
