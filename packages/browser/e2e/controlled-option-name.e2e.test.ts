/**
 * An option a sensitive field names directly, read into another node's name or
 * description, against real Chromium.
 *
 * `<input autocomplete="cc-exp-month" aria-controls="o3">` points at the
 * chosen option itself, not at the listbox around it, and Chromium lends that
 * option's text to whatever names or describes something by it:
 * `<button aria-labelledby="o3">` is `button "03"`. The option's text is the
 * field's value (ADR-0001), so the native producer withholds it, as the DOM
 * producer does (`readsSensitivePopup`). This pins it to what Chromium
 * reports, taken from its raw CDP tree, so a milestone that changes it fails
 * here.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e controlled-option-name`
 */

import { nativeTree } from "@real-a11y-dev/browser";
import { REDACTED_VALUE } from "@real-a11y-dev/core";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

afterAll(async () => {
  await browser.close();
});

interface Read {
  name: string;
  description: string;
}

/** Every `id`-ed node's name and description from the native tree. */
async function nativeById(redactInput: boolean): Promise<Map<string, Read>> {
  const out = new Map<string, Read>();
  for (const node of (await nativeTree(page, { redactInput })).nodes.values()) {
    const id = node.dom?.attributes["id"];
    if (id) {
      out.set(id, {
        name: node.a11y.name,
        description: node.a11y.description ?? "",
      });
    }
  }
  return out;
}

/** The same, straight from Chromium's raw CDP tree. */
async function rawById(): Promise<Map<string, Read>> {
  const out = new Map<string, Read>();
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("Accessibility.enable");
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
      nodes: {
        backendDOMNodeId?: number;
        ignored?: boolean;
        name?: { value?: string };
        description?: { value?: string };
      }[];
    };
    for (const n of nodes) {
      if (n.ignored || n.backendDOMNodeId === undefined) continue;
      const { node } = (await cdp.send("DOM.describeNode", {
        backendNodeId: n.backendDOMNodeId,
      })) as { node: { attributes?: string[] } };
      const attrs = node.attributes ?? [];
      const at = attrs.indexOf("id");
      if (at >= 0) {
        out.set(attrs[at + 1]!, {
          name: n.name?.value ?? "",
          description: n.description?.value ?? "",
        });
      }
    }
  } finally {
    await cdp.detach();
  }
  return out;
}

const page_ = (autocomplete: string) => `
  <input role="combobox" aria-label="Month" aria-expanded="true"
    autocomplete="${autocomplete}" aria-controls="o3">
  <ul role="listbox" aria-label="Months">
    <li role="option" id="o1" aria-selected="false">01</li>
    <li role="option" id="o3" aria-selected="true">03</li>
  </ul>
  <button id="named" aria-labelledby="o3"></button>
  <button id="described" aria-describedby="o3">Pay</button>
`;

describe("an option a sensitive field names directly, against Chromium", () => {
  it("is withheld from a name or description read from it", async () => {
    await page.setContent(page_("cc-exp-month"));
    const raw = await rawById();
    // Chromium itself lends the option's text.
    expect(raw.get("named")?.name).toBe("03");
    expect(raw.get("described")?.description).toBe("03");

    for (const redactInput of [false, true]) {
      const native = await nativeById(redactInput);
      const at = `strict: ${redactInput}`;
      expect(native.get("named")?.name, at).toBe(REDACTED_VALUE);
      expect(native.get("described")?.name, at).toBe("Pay");
      expect(native.get("described")?.description, at).toBe("");
      // The options keep their own names: only what reads one by reference
      // gives away which is chosen.
      expect(native.get("o1")?.name, at).toBe("01");
      expect(native.get("o3")?.name, at).toBe("03");
    }
  });

  it("is read as Chromium reads it when the field is not sensitive", async () => {
    await page.setContent(page_("off"));
    const native = await nativeById(false);
    expect(native.get("named")?.name).toBe("03");
    expect(native.get("described")?.description).toBe("03");
  });
});
