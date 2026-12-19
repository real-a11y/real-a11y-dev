/**
 * The selector grammar against Chromium's own answers.
 *
 * `src/selector-grammar.test.ts` pins what the check reads. This holds it to
 * what it is for: a selector the grammar takes must answer the same on a
 * page before and after a user types into it and makes choices in it, since
 * a selector that answered differently would tell the caller what the reads
 * withhold. Each selector is asked of `document.querySelector` in real
 * Chromium, in both states, across escapes, comments, nesting and the
 * forgiving lists of `:is()` and `:where()`.
 *
 * Requires a Chromium binary (`npx playwright install chromium`); run via
 * `pnpm test:e2e`.
 */

import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { refusedSelectorPart } from "../src/selector-grammar.js";

// A form a user fills in. The PIN mirrors its value into its `value`
// attribute on every keystroke, as React does for a controlled input; the
// ARIA checkbox flips `aria-checked` when clicked, as a widget library does.
// The expiry year is an ARIA combobox: the field points at its active option,
// the option is the list's one tab stop, and a button is named by it.
const FORM = `<!doctype html><html lang="en"><head><title>Pay</title></head><body>
<form id="f" aria-label="Card">
  <input id="pin" type="password" placeholder="PIN" pattern="\\d{4}" required
    oninput="this.setAttribute('value', this.value)">
  <input id="age" type="number" min="18" max="99" aria-label="Age">
  <input id="agree" type="checkbox" aria-label="Agree">
  <select id="month" autocomplete="cc-exp-month" aria-label="Month">
    <option value="01">01</option><option value="02">02</option>
  </select>
  <div id="aria" role="checkbox" aria-checked="false" tabindex="0"
    onclick="this.setAttribute('aria-checked', this.getAttribute('aria-checked') === 'true' ? 'false' : 'true')">Opt in</div>
  <div id="note" contenteditable="true" aria-label="Note"></div>
  <input id="dir" dir="auto" aria-label="Name">
  <input id="year" autocomplete="cc-exp-year" role="combobox" aria-label="Year"
    aria-expanded="true" aria-controls="years" aria-activedescendant="y1">
  <ul id="years" role="listbox" aria-label="Years">
    <li id="y1" role="option" tabindex="0" autofocus>2027</li>
    <li id="y2" role="option" tabindex="-1">2028</li>
  </ul>
  <button id="sum" type="button" aria-labelledby="y1" aria-describedby="y1">Sum</button>
  <div id="rel" role="group" aria-controls="y1" aria-owns="y1" aria-labeledby="y1"
    aria-details="y1" aria-errormessage="y1" aria-flowto="y1"></div>
</form>
<script>
  const pick = (chosen, other) => {
    chosen.tabIndex = 0;
    other.tabIndex = -1;
    other.removeAttribute("autofocus");
    chosen.setAttribute("autofocus", "");
    year.setAttribute("aria-activedescendant", chosen.id);
    for (const el of [sum, rel]) {
      for (const { name, value } of [...el.attributes]) {
        if (value === other.id) el.setAttribute(name, chosen.id);
      }
    }
  };
  y2.onclick = () => pick(y2, y1);
</script>
</body></html>`;

/** What a user does between the two states. */
async function fillIn(page: Page): Promise<void> {
  await page.fill("#pin", "4921");
  await page.fill("#age", "12");
  await page.check("#agree");
  await page.selectOption("#month", "02");
  await page.click("#aria");
  await page.click("#note");
  await page.keyboard.type("hi");
  await page.fill("#dir", "שלום");
  await page.click("#y2");
}

const TARGETS = [
  "#pin",
  "#age",
  "#agree",
  "#month",
  "#month option",
  // Some option is always chosen; which one is the question.
  "#month option:last-child",
  "#aria",
  "#note",
  "#dir",
  "#year",
  "#y1",
  "#y2",
  "#sum",
  "#rel",
];

/** What each target can be asked about: its state, and its structure. */
const PROBES = [
  ":checked",
  ":indeterminate",
  ":default",
  ":placeholder-shown",
  ":valid",
  ":invalid",
  ":user-valid",
  ":user-invalid",
  ":in-range",
  ":out-of-range",
  ":autofill",
  ":-webkit-autofill",
  ":empty",
  ":focus",
  ":focus-within",
  ":dir(rtl)",
  ":dir(ltr)",
  "[value]",
  '[value="4921"]',
  '[value^="4"]',
  '[value=""]',
  "[checked]",
  "[selected]",
  "[aria-checked=true]",
  "[aria-checked=false]",
  '[tabindex="0"]',
  "[autofocus]",
  "[aria-activedescendant=y2]",
  "[aria-labelledby=y2]",
  "[aria-describedby=y2]",
  "[aria-controls=y2]",
  "[aria-owns=y2]",
  "[aria-labeledby=y2]",
  "[aria-details=y2]",
  "[aria-errormessage=y2]",
  "[aria-flowto=y2]",
  // Inside the grammar: what an element is and where it is.
  ":first-child",
  ":last-child",
  ":nth-child(1)",
  ":nth-of-type(2)",
  ":is(*)",
  ":lang(en)",
  "[type]",
  "[id]",
  ":not([hidden])",
];

/** `:checked` with its first letter escaped as Chromium reads it: `:\63 hecked`. */
function escaped(selector: string): string {
  return selector.replace(
    /(:|\[)([a-z])/,
    (_, lead: string, letter: string) =>
      `${lead}\\${letter.charCodeAt(0).toString(16)} `,
  );
}

/** Each probe of each target, bare and in every shape a check could miss. */
function corpus(): string[] {
  const out: string[] = [];
  for (const target of TARGETS) {
    for (const probe of PROBES) {
      const bare = `${target}${probe}`;
      out.push(
        bare,
        escaped(bare),
        bare.replace(/(:+)([a-z-])/, "$1/**/$2"),
        `:is(${bare})`,
        `form:has(${bare})`,
        `:not(${bare})`,
        `li:nth-child(1 of ${bare})`,
        // The forgiving lists drop what they can't parse and keep the rest.
        `:is(url(x"), ${bare})`,
        `:where([title="x\n], ${bare})`,
        // `u+…` is no unicode-range token in a selector (it was once), and
        // an escape does not end a url.
        `:is(u+a url(x"), ${bare})`,
        `:is(u+aurl(x"), ${bare})`,
        `:is(url(a\\)b"), ${bare})`,
      );
    }
  }
  return out;
}

type Answer = "match" | "none" | "invalid";

/** `document.querySelector`'s answer to each selector, in one round trip. */
async function answers(page: Page, selectors: string[]): Promise<Answer[]> {
  return page.evaluate((all) => {
    return all.map((selector): "match" | "none" | "invalid" => {
      try {
        return document.querySelector(selector) ? "match" : "none";
      } catch {
        return "invalid";
      }
    });
  }, selectors);
}

let browser: Browser;
let page: Page;
const selectors = corpus();
let before: Answer[];
let after: Answer[];

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.setContent(FORM);
  before = await answers(page, selectors);
  await fillIn(page);
  after = await answers(page, selectors);
});

afterAll(async () => {
  await browser.close();
});

describe("the selector grammar, against Chromium", () => {
  it("takes no selector whose answer changes when a user fills the form in", () => {
    const leaks = selectors.filter(
      (selector, k) =>
        before[k] !== after[k] && refusedSelectorPart(selector) === undefined,
    );
    expect(leaks).toEqual([]);
  });

  it("refuses the ones that do change, which are real", () => {
    // Without these the test above would pass over a page that never
    // changed. Each one answers a question the reads withhold.
    const changes = (selector: string) => {
      const k = selectors.indexOf(selector);
      expect(k, selector).toBeGreaterThanOrEqual(0);
      return before[k] !== after[k];
    };
    for (const selector of [
      "#pin:placeholder-shown",
      '#pin[value^="4"]',
      "#pin:invalid",
      "#age:out-of-range",
      "#agree:checked",
      "#month option:last-child:checked",
      "#aria[aria-checked=true]",
      "#note:empty",
      "#dir:dir(rtl)",
      '#y2[tabindex="0"]',
      "#y2[autofocus]",
      "#year[aria-activedescendant=y2]",
      "#sum[aria-labelledby=y2]",
      "#sum[aria-describedby=y2]",
      "#rel[aria-controls=y2]",
      "#rel[aria-owns=y2]",
      "#rel[aria-labeledby=y2]",
      "#rel[aria-details=y2]",
      "#rel[aria-errormessage=y2]",
      "#rel[aria-flowto=y2]",
    ]) {
      expect(changes(selector), selector).toBe(true);
      expect(refusedSelectorPart(selector), selector).toBeDefined();
    }
  });

  it("is right that a forgiving list keeps what follows a bad url or string", () => {
    // The tokenizer has to end a bad url and a bad string where Chromium
    // does, because Chromium keeps the selector after them.
    for (const selector of [
      ':is(url(x"), #agree:checked)',
      ':where([title="x\n], #agree:checked)',
    ]) {
      const k = selectors.indexOf(selector);
      expect(before[k], selector).toBe("none");
      expect(after[k], selector).toBe("match");
      expect(refusedSelectorPart(selector), selector).toBe(":checked");
    }
  });

  it("is right about escapes and comments", () => {
    for (const selector of [
      "#agree:\\63 hecked",
      "#agree:/**/checked",
      '#pin[\\76 alue^="4"]',
    ]) {
      const k = selectors.indexOf(selector);
      expect(k, selector).toBeGreaterThanOrEqual(0);
      expect([before[k], after[k]], selector).toEqual(["none", "match"]);
      expect(refusedSelectorPart(selector), selector).toBeDefined();
    }
  });
});
