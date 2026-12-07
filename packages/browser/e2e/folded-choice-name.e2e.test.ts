/**
 * A withheld name folded into the name around it, against real Chromium.
 *
 * Inside a sensitive field's popup, the chosen option often carries a mark
 * labelled by a hidden "chosen" span: `<li role="option">03<span id="c"
 * hidden>chosen</span><span role="img" aria-labelledby="c"></span></li>`.
 * The native producer withholds the mark's name, since it says which option
 * is chosen (ADR-0001). But Chromium names the option from its content, and
 * folds the mark's name into it: `option "03 chosen"`. That carries the same
 * text. The DOM producer withholds the option's name whole; this pins the
 * native producer to do the same, against Chromium's raw CDP tree.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e folded-choice-name`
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

/** The chosen option, `o3`, carries a mark labelled by a hidden span. */
const listbox = `
  <ul role="listbox" id="lb" aria-label="Months">
    <li role="option" id="o1" aria-selected="false">01</li>
    <li role="option" id="o3" aria-selected="true">03<span id="c"
      style="display:none">chosen</span><span role="img" id="mark"
      aria-labelledby="c"></span></li>
  </ul>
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

describe("a withheld name folded into an option's name, against Chromium", () => {
  it.each([
    ["the field controls the listbox", `aria-controls="lb"`],
    [
      "the field points at the option both ways",
      `aria-controls="o3" aria-activedescendant="o3"`,
    ],
  ])("is withheld from the option's name when %s", async (_how, relation) => {
    await page.setContent(`
      <input role="combobox" aria-label="Month" aria-expanded="true"
        autocomplete="cc-exp-month" ${relation}>
      ${listbox}
    `);
    const raw = await rawById(page);
    // Chromium folds the mark's name into the option's.
    expect(raw["o3"]?.name).toBe("03 chosen");
    expect(raw["mark"]?.name).toBe("chosen");

    for (const [at, read] of await readings()) {
      expect(read["mark"]?.name, at).toBe(REDACTED_VALUE);
      expect(read["o3"]?.name, at).toBe(REDACTED_VALUE);
      // An option with nothing withheld in it keeps its name.
      expect(read["o1"]?.name, at).toBe("01");
    }
  });

  it.each([
    [
      "a wrapper named by its own title",
      `<section title="t"><span role="img" id="mark" aria-labelledby="c"></span></section>`,
    ],
    [
      "a fieldset whose legend holds it",
      `<fieldset><legend><span role="img" id="mark" aria-labelledby="c"></span></legend></fieldset>`,
    ],
  ])("is withheld from the option's name through %s", async (_how, wrapped) => {
    await page.setContent(`
        <input role="combobox" aria-label="Month" aria-expanded="true"
          autocomplete="cc-exp-month" aria-controls="lb">
        <ul role="listbox" id="lb" aria-label="Months">
          <li role="option" id="o1" aria-selected="false">01</li>
          <li role="option" id="o3" aria-selected="true">03<span id="c"
            style="display:none">chosen</span>${wrapped}</li>
        </ul>
      `);
    expect((await rawById(page))["o3"]?.name).toContain("chosen");
    for (const [at, read] of await readings()) {
      expect(read["o3"]?.name ?? "", at).not.toContain("chosen");
      for (const [id, { name }] of Object.entries(read)) {
        expect(name, `${id} (${at})`).not.toContain("chosen");
      }
    }
  });

  it("is withheld from an option named by aria-labelledby that reaches the mark", async () => {
    await page.setContent(`
      <input role="combobox" aria-label="Month" aria-expanded="true"
        autocomplete="cc-exp-month" aria-controls="lb">
      <ul role="listbox" id="lb" aria-label="Months">
        <li role="option" id="o3" aria-selected="true"
          aria-labelledby="t3 mark"><span id="t3">03</span><span id="c"
          style="display:none">chosen</span><span role="img" id="mark"
          aria-labelledby="c"></span></li>
      </ul>
    `);
    const raw = await rawById(page);
    for (const [at, read] of await readings()) {
      // Whatever Chromium folds in, no producer prints "chosen".
      if (raw["o3"]?.name.includes("chosen")) {
        expect(read["o3"]?.name ?? "", at).not.toContain("chosen");
      }
      expect(read["mark"]?.name, at).toBe(REDACTED_VALUE);
    }
  });

  it("is withheld from a name a sensitive field's value was folded into", async () => {
    // Not a popup at all: a reference to a card field inside a button.
    await page.setContent(`
      <input id="f" aria-label="Card" autocomplete="cc-number" value="4111111111111111">
      <button id="pay">Pay <span aria-labelledby="f"></span></button>
    `);
    expect((await rawById(page))["pay"]?.name).toContain("4111111111111111");
    for (const [at, read] of await readings()) {
      expect(read["pay"]?.name ?? "", at).not.toContain("4111");
    }
  });

  it.each([
    [
      "a label for another field",
      `<label for="x">Pay <span role="img" aria-labelledby="f"></span></label><input id="x">`,
    ],
    [
      "a label around a checkbox",
      `<label>Save <span role="img" aria-labelledby="f"></span><input type="checkbox" id="x"></label>`,
    ],
  ])(
    "is withheld from the control %s names, which reads the field's value",
    async (_how, labelled) => {
      // Chromium reads a label's inner reference into the control it labels.
      await page.setContent(`
        <input id="f" aria-label="Card" autocomplete="cc-number" value="4111111111111111">
        ${labelled}
      `);
      expect((await rawById(page))["x"]?.name).toContain("4111111111111111");
      for (const [at, read] of await readings()) {
        expect(read["x"]?.name ?? "", at).not.toContain("4111");
      }
    },
  );

  it("is withheld from the control a label names, which reads the chosen option", async () => {
    await page.setContent(`
      <input role="combobox" aria-label="Month" aria-expanded="true"
        autocomplete="cc-exp-month" aria-controls="lb">
      ${listbox}
      <label for="z">Month <span role="img" aria-labelledby="o3"></span></label><input id="z">
    `);
    expect((await rawById(page))["z"]?.name).toContain("03");
    for (const [at, read] of await readings()) {
      expect(read["z"]?.name ?? "", at).not.toContain("03");
    }
  });

  it("is read as Chromium reads it when the field is not sensitive", async () => {
    await page.setContent(`
      <input role="combobox" aria-label="Month" aria-expanded="true"
        autocomplete="off" aria-controls="lb">
      ${listbox}
    `);
    for (const [at, read] of await readings()) {
      if (at.endsWith("true")) continue;
      expect(read["o3"]?.name, at).toBe("03 chosen");
      expect(read["mark"]?.name, at).toBe("chosen");
    }
  });
});
