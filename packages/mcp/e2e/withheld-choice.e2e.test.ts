/**
 * What a user chose in a withheld field, asked of the real server in real
 * Chromium by every route a selector opens.
 *
 * Two pages differ in one thing: which option of a card's expiry month is
 * chosen. The reads withhold that, so no call may answer the two pages
 * differently, whatever it names: a selector on an attribute that points at
 * the choice, or a walk that starts at one option or leaves one out, where
 * the list's one tab stop is there or not.
 *
 * Requires a Chromium binary (`npx playwright install chromium`); run via
 * `pnpm test:e2e`.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BrowserSession } from "@real-a11y-dev/browser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";

/** A list box as a combobox opens it: the chosen option is its one tab stop,
 *  and opening it moves focus there. */
const list = (id: string, label: string, chosen: number) =>
  `<ul id="${id}" role="listbox" aria-label="${label}">${[1, 2, 3]
    .map(
      (n) =>
        `<li id="${id}${n}" role="option" tabindex="${n === chosen ? 0 : -1}"` +
        `${n === chosen ? ' aria-selected="true"' : ""}><span>${label} ${n}</span></li>`,
    )
    .join("")}</ul>`;

/** A card form with month `chosen`. One popup a page: a second one outside
 *  the root would widen an in-page walk to the whole page. */
const page = (chosen: number) => `<!doctype html><html lang="en"><head>
<title>Pay</title></head><body><main><h1>Pay</h1>
<input id="month" autocomplete="cc-exp-month" role="combobox" aria-label="Month"
  aria-expanded="true" aria-controls="lb" aria-activedescendant="lb${chosen}" value="0${chosen}">
${list("lb", "Month", chosen)}
<button id="open" onclick="document.getElementById('lb${chosen}').focus()">Open months</button>
<button id="sum" aria-labelledby="lb${chosen}">Sum</button>
</main></body></html>`;

/** A card form whose popup is a dialog: the one button in it is the choice. */
const inDialog = (chosen: number) => `<!doctype html><html lang="en"><head>
<title>Pay</title></head><body><main><h1>Pay</h1>
<input id="year" autocomplete="cc-exp-year" role="combobox" aria-label="Year"
  aria-expanded="true" aria-controls="pop">
<div id="pop" role="dialog" aria-label="Years">
  <div id="early">${chosen === 2 ? '<button aria-pressed="true">2027</button>' : "2027"}</div>
  <div id="late">${chosen === 2 ? "2028" : '<button aria-pressed="true">2028</button>'}</div>
</div>
</main></body></html>`;

/** A card form that links its options by the active one alone, in no list. */
const loose = (chosen: number) => `<!doctype html><html lang="en"><head>
<title>Pay</title></head><body><main><h1>Pay</h1>
<input role="combobox" aria-label="Month" autocomplete="cc-exp-month"
  aria-expanded="true" aria-activedescendant="m${chosen}">
<div class="menu"><div id="m2" role="option"><span>02</span></div>
<div id="m3" role="option"><span>03</span></div></div>
</main></body></html>`;

/** A card form whose list holds one month and owns the other from outside. */
const owned = (chosen: number) => `<!doctype html><html lang="en"><head>
<title>Pay</title></head><body><main><h1>Pay</h1>
<input role="combobox" aria-label="Month" autocomplete="cc-exp-month"
  aria-expanded="true" aria-controls="lb">
<ul id="lb" role="listbox" aria-label="Months" aria-owns="m3">
<li id="m2" role="option" tabindex="${chosen === 2 ? 0 : -1}">02</li></ul>
<div><div id="m3" role="option" tabindex="${chosen === 3 ? 0 : -1}">03</div></div>
</main></body></html>`;

/** A card form whose options say where they stand in their list. */
const placed = (chosen: number) => `<!doctype html><html lang="en"><head>
<title>Pay</title></head><body><main><h1>Pay</h1>
<input role="combobox" aria-label="Month" autocomplete="cc-exp-month"
  aria-expanded="true" aria-controls="lb">
<ul id="lb" role="listbox" aria-label="Months">${[2, 3]
  .map(
    (n) =>
      `<li id="m${n}" role="option" aria-posinset="${n}" aria-setsize="12"
  aria-roledescription="month ${n}" tabindex="${n === chosen ? 0 : -1}">0${n}</li>`,
  )
  .join("")}</ul>
<button onclick="document.getElementById('m${chosen}').focus()">Open months</button>
</main></body></html>`;

/**
 * A card form that links its list only while it is open, as many do: closed,
 * the list is in the page, hidden, and the field names nothing.
 */
const late = (chosen: number) => `<!doctype html><html lang="en"><head>
<title>Pay</title></head><body><main><h1>Pay</h1>
<input id="month" autocomplete="cc-exp-month" role="combobox" aria-label="Month"
  aria-expanded="false">
<div id="pop" hidden>${list("lb", "Month", chosen)}</div>
<button onclick="month.setAttribute('aria-controls', 'lb'); pop.hidden = false;
  document.getElementById('lb${chosen}').focus()">Open months</button>
<button onclick="month.removeAttribute('aria-controls'); pop.hidden = true">Close months</button>
<button id="pay">Pay</button>
</main></body></html>`;

/** A page before the card form, with a button under the id an option has
 *  there. */
const CART = `<!doctype html><html lang="en"><head><title>Cart</title></head>
<body><main><h1>Cart</h1><button id="lb2">Checkout</button></main></body></html>`;

/** A card form that mounts its list where a button was, under one id. */
const remounts = (chosen: number) => `<!doctype html><html lang="en"><head>
<title>Pay</title></head><body><main><h1>Pay</h1>
<input id="month" autocomplete="cc-exp-month" role="combobox" aria-label="Month">
<div id="slot"><button id="lb2">Choose a month</button></div>
<template id="months">${list("lb", "Month", chosen)}</template>
<button onclick="month.setAttribute('aria-controls', 'lb');
  slot.replaceChildren(months.content.cloneNode(true));
  document.getElementById('lb${chosen}').focus()">Open months</button>
</main></body></html>`;

/** As {@link late}, but the list opens `ms` after the click, by itself. */
const slow = (chosen: number, ms = 1500) =>
  late(chosen).replace(
    /onclick="(month\.setAttribute[^"]*)"/,
    `onclick="setTimeout(() => { $1 }, ${ms})"`,
  );

/** How long {@link cartUrl} takes to answer: the page before it runs on
 *  until then. */
const CART_DELAY_MS = 2500;
/** The cart, from a server that takes its time. */
let cartUrl: string;
let cartServer: Server;

/** As {@link slow}, with a link to the slow cart: the list opens while the
 *  navigation is on its way. */
const leaving = (chosen: number) =>
  slow(chosen, 1000).replace(
    '<button id="pay">',
    `<a href="${cartUrl}">Cart</a><button id="pay">`,
  );

/** A rich-text editor with a pasted link in it. */
const editor = (chosen: number) => `<!doctype html><html lang="en"><head>
<title>Notes</title></head><body><main><h1>Notes</h1>
<div contenteditable role="textbox" aria-label="Notes"
  ><a href="https://x.test/?token=${chosen}">link</a></div>
</main></body></html>`;

/** An ordinary list alone, whose choice only strict mode withholds. */
const plain = (chosen: number) => `<!doctype html><html lang="en"><head>
<title>Pay</title></head><body><main><h1>Pay</h1>${list("size", "Size", chosen)}
</main></body></html>`;

type Args = Record<string, unknown>;

/** A server of its own, so strict mode can be on in one and off in another. */
async function connect(redactInput: boolean) {
  const session = new BrowserSession({ headful: false });
  const server = buildServer(session, { redactInput });
  const client = new Client({ name: "test", version: "0.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Args = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    const text = res.content.map((c) => c.text).join("");
    return `${res.isError ? "[isError] " : ""}${text}`;
  };
  return {
    call,
    open: (html: string) =>
      call("open_page", {
        url: `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
      }),
    close: async () => {
      await client.close();
      await session.close();
    },
  };
}

let normal: Awaited<ReturnType<typeof connect>>;
let strict: Awaited<ReturnType<typeof connect>>;

beforeAll(async () => {
  cartServer = createServer((_, res) => {
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(CART);
    }, CART_DELAY_MS);
  });
  await new Promise<void>((resolve) =>
    cartServer.listen(0, "127.0.0.1", resolve),
  );
  const { port } = cartServer.address() as AddressInfo;
  cartUrl = `http://127.0.0.1:${port}/cart`;
  [normal, strict] = await Promise.all([connect(false), connect(true)]);
});

afterAll(async () => {
  await Promise.all([normal.close(), strict.close()]);
  await new Promise((resolve) => cartServer.close(resolve));
});

/** `ask`'s answer on each of the two pages. */
async function both(
  server: typeof normal,
  html: (chosen: number) => string,
  ask: () => Promise<string>,
): Promise<[string, string]> {
  await server.open(html(2));
  const two = await ask();
  await server.open(html(3));
  return [two, await ask()];
}

const PART = /^\[isError\] \w+ "[^]*" (is|leaves out) part of a choice/;

describe("the choice a withheld field holds", () => {
  it("is answered by no selector on what points at it", async () => {
    for (const rootSelector of [
      '[aria-activedescendant="lb2"]',
      '[role=option][tabindex="0"]',
      '[aria-labelledby="lb2"]',
      "li:not([tabindex='-1'])",
    ]) {
      const [two, three] = await both(normal, page, () =>
        normal.call("get_semantic_tree", { rootSelector }),
      );
      expect(three, rootSelector).toBe(two);
      expect(two, rootSelector).toMatch(/^\[isError\] rootSelector .* uses \[/);
    }
  });

  it.each([
    ["an option", page, "#lb2"],
    ["whichever option comes after another", page, "#lb1 ~ li"],
    ["a part of a popup dialog", inDialog, "#late"],
    ["a part of an option in no list", loose, "#m3 > span"],
    ["a list that owns an option from outside", owned, "#lb"],
  ])(
    "is not answered by a tab order that starts at %s",
    async (_, html, at) => {
      const [two, three] = await both(normal, html, () =>
        normal.call("get_tab_order", { rootSelector: at }),
      );
      expect(three).toBe(two);
      expect(two).toMatch(PART);
    },
  );

  it.each([
    ["an option", page, "#lb2"],
    ["a part of a popup dialog", inDialog, "#late"],
    ["a part of an option in no list", loose, "#m3 > span"],
    ["a list that owns an option from outside", owned, "#lb"],
  ])(
    "is not answered by a tab order that leaves out %s",
    async (_, html, gone) => {
      const [two, three] = await both(normal, html, () =>
        normal.call("get_tab_order", { exclude: ["#nope", gone] }),
      );
      expect(three).toBe(two);
      expect(two).toMatch(PART);
    },
  );

  it("is not answered by a recording inside one option", async () => {
    const [two, three] = await both(normal, page, async () => {
      const started = await normal.call("start_timeline", {
        rootSelector: "#lb2",
      });
      await normal.call("click_element", {
        role: "button",
        name: "Open months",
      });
      return `${started}\n${await normal.call("stop_timeline")}`;
    });
    expect(three).toBe(two);
    expect(two).toMatch(PART);
  });

  it("is not answered by a recording whose list is linked once it runs", async () => {
    const DROPPED =
      '[isError] The recording is dropped: while it ran, rootSelector "#lb2" came to hold part of a choice';
    for (const then of [[], [{ role: "button", name: "Close months" }]]) {
      const [two, three] = await both(normal, late, async () => {
        const started = await normal.call("start_timeline", {
          rootSelector: "#lb2",
        });
        expect(started).toMatch(/^Recording a timeline/);
        for (const target of [
          { role: "button", name: "Open months" },
          ...then,
        ]) {
          expect(await normal.call("click_element", target)).toMatch(
            /^Clicked button/,
          );
        }
        return normal.call("stop_timeline", { events: true });
      });
      expect(three).toBe(two);
      expect(two.startsWith(DROPPED), two).toBe(true);
    }
    // The whole list is a root like any other, before and after.
    const [two, three] = await both(normal, late, async () => {
      await normal.call("start_timeline", { rootSelector: "#lb" });
      await normal.call("click_element", {
        role: "button",
        name: "Open months",
      });
      return normal.call("stop_timeline");
    });
    expect(three).toBe(two);
    expect(two).toMatch(/^focus +option "\[redacted\]"/);
  });

  it.each([
    ["names nothing", "#pop[hidden] #lb2"],
    ["names another element", "#pop[hidden] #lb2, button:last-child"],
  ])(
    "is not answered by a recording whose selector %s once the list is open",
    async (_, rootSelector) => {
      const [two, three] = await both(normal, late, async () => {
        const started = await normal.call("start_timeline", { rootSelector });
        expect(started).toMatch(/^Recording a timeline/);
        await normal.call("click_element", {
          role: "button",
          name: "Open months",
        });
        return normal.call("stop_timeline", { events: true });
      });
      expect(three).toBe(two);
      // The element the recording started on is asked, not the selector again.
      expect(two).toMatch(/^\[isError\] The recording is dropped: /);
    },
  );

  it("keeps a recording whose selector names part of a choice only later", async () => {
    // It started on the Pay button. Once the list is open the selector's
    // first match is an option, and the recording never heard that one.
    const [two, three] = await both(normal, late, async () => {
      await normal.call("start_timeline", {
        rootSelector: "#pop:not([hidden]) #lb2, #pay",
      });
      await normal.call("click_element", {
        role: "button",
        name: "Open months",
      });
      await normal.call("focus_element", { role: "button", name: "Pay" });
      return normal.call("stop_timeline");
    });
    expect(three).toBe(two);
    expect(two).toMatch(/^focus +button "Pay"/);
  });

  it("is not answered by a recording the agent leaves the page of", async () => {
    // The list links itself after the click's own check, and `open_page`
    // ends the recording before `stop_timeline` can ask.
    expect(slow(2)).toContain("setTimeout");
    const [two, three] = await both(normal, slow, async () => {
      await normal.call("start_timeline", { rootSelector: "#lb2" });
      await normal.call("click_element", {
        role: "button",
        name: "Open months",
      });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await normal.open(CART);
      return normal.call("stop_timeline");
    });
    expect(three).toBe(two);
    expect(two).toMatch(/^\[isError\] The recording is dropped: /);
  }, 30_000);

  it("is not answered by a recording a slow navigation ends", async () => {
    // The page an agent leaves runs on until the next one answers. Its list
    // links itself and takes focus then: after `open_page` asked, and with
    // nothing left to ask once the navigation has ended the recording.
    const [two, three] = await both(normal, leaving, async () => {
      await normal.call("start_timeline", { rootSelector: "#lb2" });
      await normal.call("click_element", {
        role: "button",
        name: "Open months",
      });
      await normal.call("open_page", { url: cartUrl });
      return normal.call("stop_timeline");
    });
    expect(three).toBe(two);
    expect(two).toMatch(/^\[isError\] The recording is dropped: /);
  }, 60_000);

  it("is not answered by a recording a slow link ends", async () => {
    const [two, three] = await both(normal, leaving, async () => {
      await normal.call("start_timeline", { rootSelector: "#lb2" });
      await normal.call("click_element", {
        role: "button",
        name: "Open months",
      });
      await normal.call("click_element", { role: "link", name: "Cart" });
      // Until the cart has answered, and the recording has ended.
      await new Promise((resolve) => setTimeout(resolve, CART_DELAY_MS + 1500));
      return normal.call("stop_timeline");
    });
    expect(three).toBe(two);
    expect(two).toMatch(/^\[isError\] The recording is dropped: /);
  }, 60_000);

  it("keeps a recording a slow navigation ends, where no list is part of its root", async () => {
    const [two, three] = await both(normal, leaving, async () => {
      await normal.call("start_timeline", { rootSelector: "#lb" });
      await normal.call("click_element", {
        role: "button",
        name: "Open months",
      });
      await normal.call("open_page", { url: cartUrl });
      return (await normal.call("stop_timeline")).replace(/http:\S+/, "URL");
    });
    expect(three).toBe(two);
    expect(two).toMatch(/^focus +option "\[redacted\]"\n/);
  }, 60_000);

  it("leaves a recording alone when a later page has an option under its selector", async () => {
    const asked = [];
    for (const chosen of [2, 3]) {
      await normal.open(CART);
      await normal.call("start_timeline", { rootSelector: "#lb2" });
      await normal.call("focus_element", { role: "button", name: "Checkout" });
      await normal.open(page(chosen));
      // The note says where the page went: here, a URL that is the page.
      const stopped = await normal.call("stop_timeline");
      asked.push(stopped.replace(/data:\S+/, "URL"));
    }
    expect(asked[1]).toBe(asked[0]);
    // What the cart recorded, and that a navigation ended it.
    expect(asked[0]).toBe(
      'focus     button "Checkout"\n(a navigation ended the recording: the page moved to URL and the lines above came before it)',
    );
  });

  it("leaves a recording alone when the page mounts an option where its element was", async () => {
    const [two, three] = await both(normal, remounts, async () => {
      await normal.call("start_timeline", { rootSelector: "#lb2" });
      await normal.call("focus_element", {
        role: "button",
        name: "Choose a month",
      });
      await normal.call("click_element", {
        role: "button",
        name: "Open months",
      });
      return normal.call("stop_timeline");
    });
    expect(three).toBe(two);
    // What the button recorded, not the option that took its id.
    expect(two).toMatch(/^focus +button "Choose a month"\n/);
    expect(two).not.toMatch(/option/);
  });

  it("is not placed in its list by the tab order or a recording", async () => {
    const [two, three] = await both(normal, placed, async () => {
      const order = await normal.call("get_tab_order");
      await normal.call("start_timeline");
      await normal.call("click_element", {
        role: "button",
        name: "Open months",
      });
      return `${order}\n${await normal.call("stop_timeline", { events: true })}`;
    });
    expect(three).toBe(two);
    expect(two).toMatch(/^02\. option "\[redacted\]"$/m);
    expect(two).toMatch(/^focus +option "\[redacted\]"$/m);
  });

  it("leaves the whole popup, and the field itself, readable", async () => {
    const asks: [Args, RegExp][] = [
      [{ rootSelector: "#lb" }, /^01\. option "\[redacted\]"$/],
      [{ rootSelector: "#month" }, /^01\. combobox "Month" = "\[redacted\]"/],
      [{ exclude: ["#lb"] }, /^Excluded: #lb \(1 element\)/],
    ];
    for (const [args, said] of asks) {
      const [two, three] = await both(normal, page, () =>
        normal.call("get_tab_order", args),
      );
      expect(three, JSON.stringify(args)).toBe(two);
      expect(two, JSON.stringify(args)).toMatch(said);
    }
  });

  it("is withheld from an ordinary list in strict mode only", async () => {
    const ask = (server: typeof normal) => () =>
      server.call("get_tab_order", { rootSelector: "#size2" });
    const [two, three] = await both(strict, plain, ask(strict));
    expect(three).toBe(two);
    expect(two).toMatch(PART);

    const [chosen, other] = await both(normal, plain, ask(normal));
    expect(chosen).toMatch(/option "Size 2" \{selected\}/);
    expect(other).toMatch(/\(nothing focusable\)/);
  });
});

describe("what a user pasted into an editor", () => {
  it("is answered by no selector in strict mode", async () => {
    const rootSelector = '[contenteditable] a[href$="token=2"]';
    const [two, three] = await both(strict, editor, () =>
      strict.call("get_semantic_tree", { rootSelector }),
    );
    expect(three).toBe(two);
    expect(two).toMatch(
      /^\[isError\] rootSelector .* uses \[href\], which strict mode \(REAL_A11Y_REDACT_INPUT=1\) withholds inside a rich-text editor\. /,
    );
  });
});

describe("a control character in a name", () => {
  it("reaches no result raw, from the in-page walk either", async () => {
    await normal.open(
      '<!doctype html><button aria-label="a&#27;[2Jb&#10;02. link &#34;x&#34;">x</button>',
    );
    for (const name of ["get_semantic_tree", "get_tab_order"]) {
      const out = await normal.call(name);
      // eslint-disable-next-line no-control-regex -- the point of the test
      expect(out, name).not.toMatch(/\u001b/);
      expect(out.split("\n"), name).toHaveLength(1);
      expect(out, name).toContain("a\\u{1B}[2Jb");
    }
  });
});
