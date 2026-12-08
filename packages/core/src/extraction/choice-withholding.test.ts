import { afterEach, describe, expect, it } from "vitest";

import { shadow } from "../test-support/clobber.js";

import { choiceCache, withAriaOwnerIndex } from "./aria-owner.js";
import { holdsSensitiveField } from "./choice-withholding.js";
import { extractDomTree } from "./dom-extractor.js";

/**
 * A sensitive field's choice is its value, and a popup's selected option says
 * what it is. These pin the DOM producer's half of the rule; the native
 * producers' halves are in the browser package's native-tree tests and the
 * extension's native-core tests.
 */
describe("the choice a sensitive field holds", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  /** Each option's name and its `selected` state, in document order. */
  const selectedOf = (
    html: string,
    options: { redactInput?: boolean } = {},
  ): Array<[string, unknown]> => {
    document.body.innerHTML = html;
    return [...extractDomTree(document.body, options).nodes.values()]
      .filter((n) => n.a11y.role === "option")
      .map((n) => [n.a11y.name, n.a11y.states["selected"]]);
  };

  const months = (attrs: string) =>
    `<label for="m">Expiry month</label>` +
    `<input id="m" role="combobox" aria-expanded="true" ${attrs}>` +
    `<ul role="listbox" id="lb" aria-label="Months">` +
    `<li role="option" aria-selected="false">01</li>` +
    `<li role="option" aria-selected="true">03</li></ul>`;

  it("is withheld in the popup a sensitive combobox controls", () => {
    expect(
      selectedOf(months('autocomplete="cc-exp-month" aria-controls="lb"')),
    ).toEqual([
      ["01", undefined],
      ["03", undefined],
    ]);
  });

  it("is withheld in the popup a sensitive combobox owns", () => {
    expect(
      selectedOf(months('autocomplete="cc-exp-month" aria-owns="lb"')),
    ).toEqual([
      ["01", undefined],
      ["03", undefined],
    ]);
  });

  it("is withheld below a controlled wrapper, not only on its direct children", () => {
    expect(
      selectedOf(
        `<input role="combobox" aria-label="Card" autocomplete="cc-number" aria-controls="pop">` +
          `<div id="pop"><div><ul role="listbox" aria-label="Cards">` +
          `<li role="option" aria-selected="true">Visa ending 1111</li></ul></div></div>`,
      ),
    ).toEqual([["Visa ending 1111", undefined]]);
  });

  it("is withheld when one of several aria-controls ids names the popup", () => {
    expect(
      selectedOf(
        months('autocomplete="cc-exp-month" aria-controls="other  lb"'),
      ),
    ).toEqual([
      ["01", undefined],
      ["03", undefined],
    ]);
  });

  it("is withheld in the popup an ARIA 1.1 combobox around a sensitive field controls or owns", () => {
    // The wrapper carries the relation; the field inside has none of its own.
    for (const relation of ["aria-controls", "aria-owns"]) {
      expect(
        selectedOf(
          `<div role="combobox" ${relation}="lb" aria-expanded="true">` +
            `<input aria-label="Expiry month" autocomplete="cc-exp-month"></div>` +
            `<ul role="listbox" id="lb" aria-label="Months">` +
            `<li role="option" aria-selected="true">03</li></ul>`,
        ),
        relation,
      ).toEqual([["03", undefined]]);
    }
    // …and an ordinary field in the same wrapper keeps the popup's choice.
    expect(
      selectedOf(
        `<div role="combobox" aria-controls="lb" aria-expanded="true">` +
          `<input aria-label="Color"></div>` +
          `<ul role="listbox" id="lb" aria-label="Colors">` +
          `<li role="option" aria-selected="true">Red</li></ul>`,
      ),
    ).toEqual([["Red", true]]);
  });

  it("is withheld in a listbox an ARIA 1.1 wrapper holds, with no relation", () => {
    // ARIA 1.1 lets a combobox own its listbox as a child. The native
    // producers withhold this one too: Chromium gives the textbox inside such
    // a wrapper a `controls` relation to the listbox of its own (measured,
    // Chrome 153), pinned by the CLI e2e suite.
    expect(
      selectedOf(
        `<div role="combobox" aria-expanded="true">` +
          `<input aria-label="Expiry month" autocomplete="cc-exp-month">` +
          `<ul role="listbox" aria-label="Months">` +
          `<li role="option" aria-selected="true">03</li></ul></div>`,
      ),
    ).toEqual([["03", undefined]]);
  });

  it("is withheld for a wrapper whose sensitive field sits in its shadow root", () => {
    document.body.innerHTML =
      `<x-combo role="combobox" aria-controls="lb" aria-expanded="true"></x-combo>` +
      `<ul role="listbox" id="lb" aria-label="Cards">` +
      `<li role="option" aria-selected="true">Visa 1111</li></ul>`;
    document
      .querySelector("x-combo")!
      .attachShadow({ mode: "open" }).innerHTML =
      `<input aria-label="Card" autocomplete="cc-number">`;
    const states = [...extractDomTree(document.body).nodes.values()]
      .filter((n) => n.a11y.role === "option")
      .map((n) => n.a11y.states["selected"]);
    expect(states).toEqual([undefined]);
  });

  it("reads a wrapper's role as the tree does, past an unknown token", () => {
    expect(
      selectedOf(
        `<div role="x-combo combobox" aria-controls="lb" aria-expanded="true">` +
          `<input aria-label="Year" autocomplete="cc-exp-year"></div>` +
          `<ul role="listbox" id="lb" aria-label="Years">` +
          `<li role="option" aria-selected="true">2029</li></ul>`,
      ),
    ).toEqual([["2029", undefined]]);
  });

  it("is kept in an ordinary combobox's popup", () => {
    expect(selectedOf(months('aria-controls="lb"'))).toEqual([
      ["01", false],
      ["03", true],
    ]);
  });

  it("is kept when only an ordinary field controls the popup", () => {
    // A sensitive field elsewhere on the page names nothing here.
    expect(
      selectedOf(
        `<input type="password" aria-label="PIN" aria-controls="elsewhere">` +
          months('aria-controls="lb"'),
      ),
    ).toEqual([
      ["01", false],
      ["03", true],
    ]);
  });

  it("is withheld on a sensitive select's option even with an authored aria-selected", () => {
    // aria-selected wins over selectedness, as in Chromium, so the select's
    // own rule never saw it; the shared one does.
    expect(
      selectedOf(
        `<select autocomplete="cc-exp-month" aria-label="Month">` +
          `<option aria-selected="true">11</option><option selected>12</option></select>`,
      ),
    ).toEqual([
      ["11", undefined],
      ["12", undefined],
    ]);
  });

  it("is withheld inside a shadow root, where the combobox and its popup share an id scope", () => {
    document.body.innerHTML = `<div id="host"></div>`;
    const root = document.getElementById("host")!.attachShadow({
      mode: "open",
    });
    root.innerHTML = months('autocomplete="cc-exp-month" aria-controls="lb"');
    const states = [...extractDomTree(document.body).nodes.values()]
      .filter((n) => n.a11y.role === "option")
      .map((n) => n.a11y.states["selected"]);
    expect(states).toEqual([undefined, undefined]);
  });

  it("follows aria-controls only within its id scope", () => {
    // The combobox sits in a shadow root and names an id only the light DOM
    // has: an IDREF doesn't cross the boundary, in Chromium or here.
    document.body.innerHTML =
      `<div id="host"></div><ul role="listbox" id="lb" aria-label="Months">` +
      `<li role="option" aria-selected="true">03</li></ul>`;
    const root = document.getElementById("host")!.attachShadow({
      mode: "open",
    });
    root.innerHTML = `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="lb">`;
    const states = [...extractDomTree(document.body).nodes.values()]
      .filter((n) => n.a11y.role === "option")
      .map((n) => n.a11y.states["selected"]);
    expect(states).toEqual([true]);
  });

  it("leaves the field's own value and the popup's names as they were", () => {
    document.body.innerHTML = months(
      'autocomplete="cc-exp-month" aria-controls="lb" value="03"',
    );
    const nodes = [...extractDomTree(document.body).nodes.values()];
    expect(nodes.find((n) => n.a11y.role === "combobox")?.a11y.value).toBe(
      "[redacted]",
    );
    expect(
      nodes.filter((n) => n.a11y.role === "option").map((n) => n.a11y.name),
    ).toEqual(["01", "03"]);
  });

  describe("in a name built around the popup", () => {
    /** Each node's role and name, for the roles given, in document order. */
    const namesOf = (
      html: string,
      roles: string[],
    ): Array<[string, string]> => {
      document.body.innerHTML = html;
      return [...extractDomTree(document.body).nodes.values()]
        .filter((n) => roles.includes(n.a11y.role))
        .map((n) => [n.a11y.role, n.a11y.name]);
    };

    const labelled = (attrs: string, selected: string) =>
      `<label>Expiry month <input role="combobox" aria-expanded="true" ${attrs}>` +
      `<ul role="listbox" id="lb"><li role="option" aria-selected="${selected}">03</li></ul></label>`;

    it("is withheld from a label around the field and its popup", () => {
      expect(
        namesOf(
          labelled('autocomplete="cc-exp-month" aria-controls="lb"', "true"),
          ["combobox"],
        ),
      ).toEqual([["combobox", "[redacted]"]]);
    });

    it("is withheld from a name that references the popup", () => {
      expect(
        namesOf(
          `<span id="lab">Card</span>` +
            `<ul role="listbox" id="lb"><li role="option" aria-selected="true">Visa 1111</li></ul>` +
            `<input role="combobox" autocomplete="cc-number" aria-controls="lb" aria-labelledby="lab lb">`,
          ["combobox"],
        ),
      ).toEqual([["combobox", "[redacted]"]]);
    });

    it("is withheld from a cell around an ARIA 1.1 wrapper's popup", () => {
      expect(
        namesOf(
          `<div role="combobox" aria-controls="lb" aria-expanded="true" aria-label="Wrapper">` +
            `<input aria-label="Card" autocomplete="cc-number"></div>` +
            `<table><tr><td><ul role="listbox" id="lb" aria-label="Cards">` +
            `<li role="option" aria-selected="true">Visa 1111</li></ul></td></tr></table>`,
          ["cell"],
        ),
      ).toEqual([["cell", "[redacted]"]]);
    });

    it("is the popup's alone: a field in a panel the sensitive field controls lends its own", () => {
      // As in the native producers, only a choice container lends the
      // sensitive choice; the country here is the page's to show.
      expect(
        namesOf(
          `<input aria-label="Card" autocomplete="cc-number" aria-controls="p">` +
            `<div id="p"><label><input type="checkbox"> Ship to ` +
            `<select aria-label="Country"><option selected>Spain</option></select></label></div>`,
          ["checkbox"],
        ),
      ).toEqual([["checkbox", "Ship to Spain"]]);
    });

    /** Each option's name and description, in document order. */
    const optionsOf = (html: string): Array<[string, string | undefined]> => {
      document.body.innerHTML = html;
      return [...extractDomTree(document.body).nodes.values()]
        .filter((n) => n.a11y.role === "option")
        .map((n) => [n.a11y.name, n.a11y.description || undefined]);
    };
    const field = (attrs: string) =>
      `<span id="lab">Expiry</span>` +
      `<input role="combobox" aria-expanded="true" aria-controls="lb" ${attrs}>`;

    it("is withheld from a description the chosen option takes from inside the popup", () => {
      // A hidden "selected" span only the chosen option carries.
      const popup =
        `<ul role="listbox" id="lb" aria-label="Months">` +
        `<li role="option" aria-selected="false">01</li>` +
        `<li role="option" aria-selected="true" aria-describedby="d3">03` +
        `<span id="d3" hidden>selected</span></li></ul>`;
      expect(
        optionsOf(
          field('autocomplete="cc-exp-month" aria-label="Month"') + popup,
        ),
      ).toEqual([
        ["01", undefined],
        ["03", undefined],
      ]);
      expect(optionsOf(field('aria-label="Color"') + popup)).toEqual([
        ["01", undefined],
        ["03", "selected"],
      ]);
    });

    it("is withheld from a name read from the chosen option outside the popup", () => {
      const popup =
        `<ul role="listbox" id="lb" aria-label="Months">` +
        `<li role="option" id="o3" aria-selected="true">03</li></ul>`;
      expect(
        namesOf(
          field('autocomplete="cc-exp-month" aria-labelledby="lab o3"') + popup,
          ["combobox"],
        ),
      ).toEqual([["combobox", "[redacted]"]]);
      expect(
        namesOf(field('aria-labelledby="lab o3"') + popup, ["combobox"]),
      ).toEqual([["combobox", "Expiry 03"]]);
    });

    it("keeps an option's name from its own span, but not from a popup inside it", () => {
      // React Aria labels each option by a span inside it. The last span
      // holds a second sensitive field's popup (the field is outside), whose
      // choice it would read.
      expect(
        optionsOf(
          field('autocomplete="cc-exp-month" aria-label="Month"') +
            `<ul role="listbox" id="lb" aria-label="Months">` +
            `<li role="option" aria-selected="false" aria-labelledby="s1"><span id="s1">January</span></li>` +
            `<li role="option" aria-selected="true" aria-labelledby="s3"><span id="s3">March</span></li>` +
            `<li role="option" aria-selected="false" aria-labelledby="s9"><span id="s9">` +
            `<span role="listbox" id="lb2" aria-label="Cards">` +
            `<span role="option" aria-selected="true">Visa 1111</span></span></span></li></ul>` +
            `<input role="combobox" aria-label="Card" autocomplete="cc-number" aria-controls="lb2">`,
        ).map(([name]) => name),
      ).toEqual(["January", "March", "[redacted]", "Visa 1111"]);
    });

    it("is kept when nothing is chosen, or the field is ordinary", () => {
      expect(
        namesOf(
          labelled('autocomplete="cc-exp-month" aria-controls="lb"', "false"),
          ["combobox"],
        ),
      ).toEqual([["combobox", "Expiry month"]]);
      expect(
        namesOf(labelled('aria-controls="lb"', "true"), ["combobox"]),
      ).toEqual([["combobox", "Expiry month 03"]]);
    });
  });

  describe("where the tree places it", () => {
    /** Each node's role, name and description, for the roles given. */
    const readOf = (
      roles: string[],
      root: Element = document.body,
    ): Array<[string, string, string | undefined]> =>
      [...extractDomTree(root).nodes.values()]
        .filter((n) => roles.includes(n.a11y.role))
        .map((n) => [
          n.a11y.role,
          n.a11y.name,
          n.a11y.description || undefined,
        ]);

    it("is withheld for a wrapper whose sensitive field is slotted into it", () => {
      // The field is the host's light child; the slot renders it inside the
      // combobox, as Chromium's flat tree reads it.
      for (const [autocomplete, selected] of [
        ["cc-exp-month", undefined],
        ["off", true],
      ] as const) {
        document.body.innerHTML = `<x-field><input aria-label="Month" autocomplete="${autocomplete}"></x-field>`;
        document.body.firstElementChild!.attachShadow({
          mode: "open",
        }).innerHTML =
          `<div role="combobox" aria-controls="lb" aria-expanded="true"><slot></slot></div>` +
          `<ul role="listbox" id="lb" aria-label="Months"><li role="option" aria-selected="true">03</li></ul>`;
        expect(
          [...extractDomTree(document.body).nodes.values()]
            .filter((n) => n.a11y.role === "option")
            .map((n) => n.a11y.states["selected"]),
          autocomplete,
        ).toEqual([selected]);
      }
    });

    it("is withheld in the popup a sensitive field's aria-activedescendant sits in", () => {
      const page = (attrs: string) =>
        `<input role="combobox" aria-label="Month" aria-expanded="true" aria-activedescendant="o3" ${attrs}>` +
        `<ul role="listbox" id="lb" aria-label="Months">` +
        `<li role="option" aria-selected="false">01</li>` +
        `<li role="option" id="o3" aria-selected="true">03</li></ul>` +
        `<button aria-labelledby="lb"></button>`;
      expect(selectedOf(page('autocomplete="cc-exp-month"'))).toEqual([
        ["01", undefined],
        ["03", undefined],
      ]);
      expect(readOf(["button"])).toEqual([["button", "[redacted]", undefined]]);
      expect(selectedOf(page(""))).toEqual([
        ["01", false],
        ["03", true],
      ]);
      // AccName reads a listbox referenced directly as an embedded control.
      expect(readOf(["button"])).toEqual([["button", "03", undefined]]);
    });

    it("finds the popup aria-activedescendant reaches in another tree scope, whatever asks first", () => {
      // The listbox is the host; its shadow root holds the field and the
      // options. The option's description is read before anything asks
      // about the shadow root's field.
      for (const [autocomplete, description] of [
        ["cc-exp-month", undefined],
        ["off", "chosen"],
      ]) {
        document.body.innerHTML = `<x-list id="xl" role="listbox" aria-label="Months"></x-list>`;
        document
          .getElementById("xl")!
          .attachShadow({ mode: "open" }).innerHTML =
          `<input role="combobox" aria-label="Month" autocomplete="${autocomplete}" aria-activedescendant="o3">` +
          `<div role="option" id="o3" aria-selected="true" aria-description="chosen">03</div>`;
        expect(readOf(["option"]), autocomplete).toEqual([
          ["option", "03", description],
        ]);
      }
    });

    it("is withheld in every popup that carries the id a sensitive field names", () => {
      // A responsive page renders the form twice, a hidden copy first; the
      // page resolves the id to the hidden one, but the visible popup holds
      // the same choice.
      const copy =
        `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="lb">` +
        `<ul role="listbox" id="lb" aria-label="Months"><li role="option" aria-selected="true">07</li></ul>`;
      expect(
        selectedOf(`<div aria-hidden="true">${copy}</div><div>${copy}</div>`),
      ).toEqual([
        ["07", undefined],
        ["07", undefined],
      ]);
    });

    it("is withheld in every popup that carries the active id a sensitive field names", () => {
      const copy =
        `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-activedescendant="o3">` +
        `<ul role="listbox" aria-label="Months"><li role="option" id="o3" aria-selected="true">03</li></ul>`;
      expect(
        selectedOf(`<div aria-hidden="true">${copy}</div><div>${copy}</div>`),
      ).toEqual([
        ["03", undefined],
        ["03", undefined],
      ]);
    });

    it("finds a popup in a closed shadow root a read starts in, by its host", () => {
      // The listbox is the host; the closed root holds the field and the
      // option the field's aria-activedescendant names.
      document.body.innerHTML = `<x-lb role="listbox" aria-label="Months"></x-lb>`;
      const root = document.body.firstElementChild!.attachShadow({
        mode: "closed",
      });
      root.innerHTML =
        `<div id="start"><input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-activedescendant="o3">` +
        `<div role="option" id="o3" aria-selected="true">03</div></div>`;
      expect(
        [...extractDomTree(root.getElementById("start")!).nodes.values()]
          .filter((n) => n.a11y.role === "option")
          .map((n) => n.a11y.states["selected"]),
      ).toEqual([undefined]);
    });

    it("is withheld on a page whose named element shadows documentElement", () => {
      // A document's named elements shadow its own properties: in a browser
      // `<img name="documentElement">` does. jsdom implements no such
      // shadowing, so an own property stands in for it.
      const img = document.createElement("img");
      Object.defineProperty(document, "documentElement", {
        value: img,
        configurable: true,
      });
      try {
        expect(
          selectedOf(months('autocomplete="cc-exp-month" aria-controls="lb"')),
        ).toEqual([
          ["01", undefined],
          ["03", undefined],
        ]);
      } finally {
        delete (document as unknown as Record<string, unknown>)[
          "documentElement"
        ];
      }
    });

    it("withholds names and descriptions too, in a closed root whose host is the popup", () => {
      document.body.innerHTML = `<x-lb role="listbox" aria-label="Months"></x-lb>`;
      const root = document.body.firstElementChild!.attachShadow({
        mode: "closed",
      });
      root.innerHTML =
        `<div id="start"><input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-activedescendant="o3">` +
        `<div role="option" id="o3" aria-selected="true" aria-description="chosen">03</div>` +
        `<button aria-labelledby="o3"></button></div>`;
      expect(
        readOf(["option", "button"], root.getElementById("start")!),
      ).toEqual([
        ["option", "03", undefined],
        ["button", "[redacted]", undefined],
      ]);
    });

    /** A host with a closed root holding `shadow`, its light children `light`. */
    const closedHost = (
      tag: string,
      attrs: string,
      light: string,
      shadow: string,
    ) => {
      document.body.innerHTML = `<${tag} ${attrs}>${light}</${tag}>`;
      const root = document.body.firstElementChild!.attachShadow({
        mode: "closed",
      });
      root.innerHTML = shadow;
      return root;
    };

    it("is withheld in a closed root whose combobox wraps a field slotted in from outside", () => {
      for (const [autocomplete, chosen] of [
        ["cc-exp-month", ["option", "03", undefined]],
        ["off", ["option", "03", "chosen"]],
      ] as const) {
        const root = closedHost(
          "x-combo",
          "",
          `<input aria-label="Month" autocomplete="${autocomplete}">`,
          `<div id="start"><div role="combobox" aria-controls="lb"><slot></slot></div>` +
            `<ul role="listbox" id="lb" aria-label="Months"><li role="option" id="o3" aria-selected="true" aria-description="chosen">03</li></ul></div>`,
        );
        expect(
          readOf(["option"], root.getElementById("start")!),
          autocomplete,
        ).toEqual([chosen]);
      }
    });

    it("is withheld in a listbox slotted into a closed-root combobox that holds the field", () => {
      // The listbox is the document's, so its own page never shows the
      // closed root: the read's start does.
      const root = closedHost(
        "x-combo",
        'role="combobox"',
        `<ul role="listbox" aria-label="Months"><li role="option" aria-selected="true">03</li></ul>`,
        `<div id="start"><input aria-label="Month" autocomplete="cc-exp-month"><slot></slot></div>`,
      );
      expect(
        [...extractDomTree(root.getElementById("start")!).nodes.values()]
          .filter((n) => n.a11y.role === "option")
          .map((n) => n.a11y.states["selected"]),
      ).toEqual([undefined]);
    });

    it("reads a closed root's slot as rendered: an assigned node, not the fallback", () => {
      // The host is the combobox, and its listbox sits in its closed root.
      // The sensitive input is only the slot's fallback; the ordinary one
      // assigned to it is what renders, so the choice is the page's.
      const root = closedHost(
        "x-combo",
        'role="combobox" aria-expanded="true"',
        `<input aria-label="Color">`,
        `<slot><input aria-label="Month" autocomplete="cc-exp-month"></slot>` +
          `<ul role="listbox" id="start" aria-label="Colors"><li role="option" aria-selected="true">Red</li></ul>`,
      );
      expect(
        [...extractDomTree(root.getElementById("start")!).nodes.values()]
          .filter((n) => n.a11y.role === "option")
          .map((n) => n.a11y.states["selected"]),
      ).toEqual([true]);
    });

    it("finds a field in a closed root's form whose control shadows nodeType", () => {
      // `<input name="nodeType">` makes the form's own read the input. A
      // unit check: jsdom's selector engine itself throws on such a form,
      // which a browser's native one does not, so a whole read can't run.
      const root = closedHost(
        "x-combo",
        'role="combobox"',
        "",
        `<form><input name="nodeType" aria-label="Kind"><input aria-label="Month" autocomplete="cc-exp-month"></form>`,
      );
      const host = document.body.firstElementChild!;
      shadow(root.querySelector("form")!, "nodeType");
      expect(
        withAriaOwnerIndex(() => {
          choiceCache()!.closedRoots.set(host, root);
          return holdsSensitiveField(host);
        }),
      ).toBe(true);
    });

    it("is withheld in a subtree that is not in a document, reached by aria-activedescendant", () => {
      const root = document.createElement("div");
      root.innerHTML =
        `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-activedescendant="o3">` +
        `<ul role="listbox" aria-label="Months"><li role="option" id="o3" aria-selected="true">03</li></ul>`;
      expect(
        [...extractDomTree(root).nodes.values()]
          .filter((n) => n.a11y.role === "option")
          .map((n) => n.a11y.states["selected"]),
      ).toEqual([undefined]);
    });

    it.each([
      ["controls", "aria-controls"],
      ["owns", "aria-owns"],
    ])(
      "is withheld in a subtree that is not in a document, in the popup a field %s",
      (_how, attr) => {
        // The field's id references resolve in the subtree, not the page.
        const root = document.createElement("div");
        root.innerHTML =
          `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" ${attr}="lb">` +
          `<ul role="listbox" id="lb" aria-label="Months"><li role="option" aria-selected="true">03</li></ul>`;
        expect(
          [...extractDomTree(root).nodes.values()]
            .filter((n) => n.a11y.role === "option")
            .map((n) => n.a11y.states["selected"]),
        ).toEqual([undefined]);
      },
    );

    it("is withheld from a name or description in a subtree that is not in a document", () => {
      // Its references used to resolve against the page and name nothing.
      // Now that they reach the sensitive option beside them, they withhold it.
      const root = document.createElement("div");
      root.innerHTML =
        `<select aria-label="Year" autocomplete="cc-exp-year">` +
        `<option>2027</option><option id="o" selected>2031</option></select>` +
        `<button aria-labelledby="o"></button><button aria-describedby="o">Pay</button>`;
      expect(readOf(["button"], root)).toEqual([
        ["button", "[redacted]", undefined],
        ["button", "Pay", undefined],
      ]);
    });

    it.each([
      ["attached", true],
      ["not in a document", false],
    ])(
      "is withheld from a name or description that reads an option a sensitive field controls itself, %s",
      (_where, attach) => {
        // No popup holds the choice: the field names the option directly.
        const root = document.createElement("div");
        root.innerHTML =
          `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="o3">` +
          `<ul role="listbox" aria-label="Months"><li role="option" aria-selected="false">01</li>` +
          `<li role="option" id="o3" aria-selected="true">03</li></ul>` +
          `<button aria-labelledby="o3"></button><button aria-describedby="o3">Pay</button>`;
        if (attach) document.body.appendChild(root);
        expect(readOf(["button"], root)).toEqual([
          ["button", "[redacted]", undefined],
          ["button", "Pay", undefined],
        ]);
      },
    );

    it("is withheld from a name read from a part of an option a sensitive field controls itself", () => {
      const root = document.createElement("div");
      root.innerHTML =
        `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="o3">` +
        `<ul role="listbox" aria-label="Months">` +
        `<li role="option" id="o3" aria-selected="true"><span id="o3t">03</span></li></ul>` +
        `<button aria-labelledby="o3t"></button>`;
      document.body.appendChild(root);
      expect(readOf(["button", "option"], root)).toEqual([
        // The option reads its own part: only a reader from outside withholds.
        ["option", "03", undefined],
        ["button", "[redacted]", undefined],
      ]);
    });

    it("is withheld from a mark inside the chosen option labelled by a part beside it", () => {
      // A checkmark labelled by a hidden "chosen" span, present only in the
      // chosen option: the option the field points at both ways.
      const root = document.createElement("div");
      root.innerHTML =
        `<input role="combobox" aria-label="Month" aria-expanded="true" autocomplete="cc-exp-month" aria-controls="o3" aria-activedescendant="o3">` +
        `<ul role="listbox" aria-label="Months">` +
        `<li role="option" id="o1" aria-selected="false">01</li>` +
        `<li role="option" id="o3" aria-selected="true">03<span id="c" style="display:none">chosen</span><span role="img" aria-labelledby="c"></span></li></ul>`;
      document.body.appendChild(root);
      expect(readOf(["img"], root)).toEqual([["img", "[redacted]", undefined]]);
      expect(readOf(["option"], root).map(([, name]) => name)).not.toContain(
        "03 chosen",
      );
    });

    it("is withheld from a group labelled by the chosen option it holds", () => {
      const root = document.createElement("div");
      root.innerHTML =
        `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="o3">` +
        `<div role="group" aria-labelledby="o3"><ul role="listbox" aria-label="Months">` +
        `<li role="option" id="o1" aria-selected="false">01</li>` +
        `<li role="option" id="o3" aria-selected="true">03</li></ul></div>`;
      document.body.appendChild(root);
      expect(readOf(["group"], root)).toEqual([
        ["group", "[redacted]", undefined],
      ]);
    });

    it("is withheld on an option a sensitive field controls itself", () => {
      // Only that option: what it points at is all that is reached.
      expect(
        selectedOf(
          `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="o3">` +
            `<ul role="listbox" aria-label="Months">` +
            `<li role="option" aria-selected="false">01</li>` +
            `<li role="option" id="o3" aria-selected="true">03</li></ul>`,
        ),
      ).toEqual([
        ["01", false],
        ["03", undefined],
      ]);
    });

    it("is withheld from a name or description that reads a sensitive drop-down's option", () => {
      // Its role is combobox, not a choice container: the option is inside
      // the field, whose value its text is.
      const page = (autocomplete: string) =>
        `<select aria-label="Year" autocomplete="${autocomplete}">` +
        `<option>2027</option><option id="o" selected>2031</option></select>` +
        `<button aria-labelledby="o"></button><button aria-describedby="o">Pay</button>`;
      document.body.innerHTML = page("cc-exp-year");
      expect(readOf(["button"])).toEqual([
        ["button", "[redacted]", undefined],
        ["button", "Pay", undefined],
      ]);
      document.body.innerHTML = page("off");
      expect(readOf(["button"])).toEqual([
        ["button", "2031", undefined],
        ["button", "Pay", "2031"],
      ]);
    });

    it("is withheld from a name that reads an option the popup owns", () => {
      const page = (autocomplete: string) =>
        `<input role="combobox" aria-label="Month" autocomplete="${autocomplete}" aria-controls="lb" aria-expanded="true">` +
        `<div role="listbox" id="lb" aria-label="Months" aria-owns="o1 o3"></div>` +
        `<div><div role="option" id="o1" aria-selected="false">01</div>` +
        `<div role="option" id="o3" aria-selected="true">03</div></div>` +
        `<button aria-labelledby="o3"></button>`;
      document.body.innerHTML = page("cc-exp-month");
      expect(readOf(["button"])).toEqual([["button", "[redacted]", undefined]]);
      document.body.innerHTML = page("off");
      expect(readOf(["button"])).toEqual([["button", "03", undefined]]);
    });

    it("is withheld from a name that reads an option a group in the popup owns", () => {
      // Two levels of aria-owns: the listbox holds a group, which owns the
      // chosen option from elsewhere.
      const page = (autocomplete: string) =>
        `<input role="combobox" aria-label="Month" autocomplete="${autocomplete}" aria-controls="lb" aria-expanded="true">` +
        `<div role="listbox" id="lb" aria-label="Months"><div role="group" aria-label="Spring" aria-owns="o3"></div></div>` +
        `<div><div role="option" id="o3" aria-selected="true">03</div></div>` +
        `<button aria-labelledby="o3"></button>`;
      document.body.innerHTML = page("cc-exp-month");
      expect(readOf(["button"])).toEqual([["button", "[redacted]", undefined]]);
      document.body.innerHTML = page("off");
      expect(readOf(["button"])).toEqual([["button", "03", undefined]]);
    });

    it("keeps a name that reads an option a sensitive input owns, while nothing is chosen", () => {
      // Chromium leaves what an <input> owns where it is: the listbox is its
      // popup, not its value, so with no choice made it lends nothing.
      const page = (selected: string) =>
        `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-owns="lb" aria-expanded="true">` +
        `<ul role="listbox" id="lb" aria-label="Months">` +
        `<li role="option" id="o1" aria-selected="${selected}">01</li></ul>` +
        `<button aria-labelledby="o1"></button>`;
      document.body.innerHTML = page("false");
      expect(readOf(["button"])).toEqual([["button", "01", undefined]]);
      document.body.innerHTML = page("true");
      expect(readOf(["button"])).toEqual([["button", "[redacted]", undefined]]);
    });

    it("drops every description in a sensitive popup with a choice, whatever it is built from", () => {
      // A span after the list, aria-description and title each say which
      // option is the chosen one as well as a span inside it would.
      const page = (autocomplete: string, selected: string) =>
        `<input role="combobox" aria-label="Month" autocomplete="${autocomplete}" aria-controls="lb" aria-expanded="true">` +
        `<ul role="listbox" id="lb" aria-label="Months" aria-describedby="hint">` +
        `<li role="option" aria-selected="false">01</li>` +
        `<li role="option" aria-selected="${selected}" aria-describedby="d">02</li>` +
        `<li role="option" aria-selected="false" aria-description="selected">03</li>` +
        `<li role="option" aria-selected="false" title="current choice">04</li></ul>` +
        `<span id="d" hidden>selected</span><span id="hint" hidden>Pick one</span>`;
      document.body.innerHTML = page("cc-exp-month", "true");
      expect(readOf(["listbox", "option"]).map(([, , d]) => d)).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
      // Nothing chosen gives nothing away, and an ordinary field's popup
      // keeps them.
      for (const [autocomplete, selected] of [
        ["cc-exp-month", "false"],
        ["off", "true"],
      ]) {
        document.body.innerHTML = page(autocomplete!, selected!);
        expect(readOf(["listbox", "option"]).map(([, , d]) => d)).toEqual([
          "Pick one",
          undefined,
          "selected",
          "selected",
          "current choice",
        ]);
      }
    });

    it("is withheld in a read that starts inside a closed shadow root", () => {
      // The page's query for sensitive fields can't enter a closed root, so
      // it must not decide for a read that starts in one.
      document.body.innerHTML = `<x-card></x-card>`;
      const root = document.body.firstElementChild!.attachShadow({
        mode: "closed",
      });
      root.innerHTML =
        `<div id="start"><input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="lb">` +
        `<ul role="listbox" id="lb" aria-label="Months"><li role="option" aria-selected="true">03</li></ul></div>`;
      expect(
        [...extractDomTree(root.getElementById("start")!).nodes.values()]
          .filter((n) => n.a11y.role === "option")
          .map((n) => n.a11y.states["selected"]),
      ).toEqual([undefined]);
    });

    it("reads an ordinary list nested in a sensitive popup as the popup's", () => {
      // The grid holds the choice; the list inside it holds none. As in the
      // native producers, what is in it is the grid's: no description, and a
      // reference into it reads the grid's choice.
      const page = (autocomplete: string) =>
        `<input role="combobox" aria-label="Date" autocomplete="${autocomplete}" aria-controls="g" aria-expanded="true">` +
        `<div role="grid" id="g" aria-label="Dates"><div role="row" aria-selected="true">` +
        `<div role="gridcell"><ul role="listbox" aria-label="Slots">` +
        `<li role="option" id="s1" aria-selected="false" aria-description="morning">9:00</li>` +
        `</ul></div></div></div><button aria-labelledby="s1"></button>`;
      document.body.innerHTML = page("cc-exp");
      expect(readOf(["option", "button"])).toEqual([
        ["option", "9:00", undefined],
        ["button", "[redacted]", undefined],
      ]);
      document.body.innerHTML = page("off");
      expect(readOf(["option", "button"])).toEqual([
        ["option", "9:00", "morning"],
        ["button", "9:00", undefined],
      ]);
    });

    it("is withheld in a subtree that is not in a document", () => {
      // The page-wide shortcut has no page to ask, so the climbs decide. (An
      // id reference can't resolve there, so the wrapper holds the listbox.)
      const root = document.createElement("div");
      root.innerHTML =
        `<div role="combobox" aria-expanded="true"><input aria-label="Month" autocomplete="cc-exp-month">` +
        `<ul role="listbox" aria-label="Months"><li role="option" aria-selected="true">03</li></ul></div>`;
      expect(
        [...extractDomTree(root).nodes.values()]
          .filter((n) => n.a11y.role === "option")
          .map((n) => n.a11y.states["selected"]),
      ).toEqual([undefined]);
    });
  });
});

/**
 * A page can mark the chosen item with another state than `selected`: an
 * option's `aria-checked`, a menu's radio item, a radio in a dialog popup, a
 * date picker's pressed day, an option marked current. Each says what the
 * sensitive field holds as well as `selected` would.
 */
describe("a sensitive popup's choice marked by another state", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  /** Each node in `roles`: role, name and states, in document order. */
  const statesOf = (
    html: string,
    roles: string[],
    options: { redactInput?: boolean } = {},
  ): Array<[string, string, Record<string, unknown>]> => {
    document.body.innerHTML = html;
    return [...extractDomTree(document.body, options).nodes.values()]
      .filter((n) => roles.includes(n.a11y.role))
      .map((n) => [n.a11y.role, n.a11y.name, n.a11y.states]);
  };

  /** A combobox with `field` attributes controlling `popup` (id `p`). */
  const page = (field: string, popup: string) =>
    `<input role="combobox" aria-label="Field" aria-expanded="true" aria-controls="p" ${field}>${popup}`;
  const SENSITIVE = 'autocomplete="cc-exp-month"';

  const menu =
    `<div role="menu" id="p" aria-label="Menu">` +
    `<div role="menuitemradio" aria-checked="false">01/30</div>` +
    `<div role="menuitemradio" aria-checked="true">03/31</div>` +
    `<div role="menuitemcheckbox" aria-checked="true">Save</div></div>`;

  it("is withheld from a menu's radio and check items", () => {
    expect(
      statesOf(page(SENSITIVE, menu), ["menuitemradio", "menuitemcheckbox"]),
    ).toEqual([
      ["menuitemradio", "01/30", {}],
      ["menuitemradio", "03/31", {}],
      ["menuitemcheckbox", "Save", {}],
    ]);
  });

  it("is withheld from an option or tree item marked with aria-checked", () => {
    const items = (role: string) =>
      `<div role="${role === "option" ? "listbox" : "tree"}" id="p" aria-label="Months">` +
      `<div role="${role}" aria-checked="false">01</div>` +
      `<div role="${role}" aria-checked="true">03</div></div>`;
    for (const role of ["option", "treeitem"]) {
      const read = statesOf(page(SENSITIVE, items(role)), [role]);
      expect(
        read.map(([, , states]) => "checked" in states),
        role,
      ).toEqual([false, false]);
    }
  });

  it("is withheld from a pressed or current item, wherever it sits in the popup", () => {
    const picker =
      `<div role="grid" id="p" aria-label="Days"><div role="row">` +
      `<div role="gridcell"><button aria-pressed="false">1</button></div>` +
      `<div role="gridcell"><button aria-pressed="true">2</button></div>` +
      `<div role="gridcell" aria-current="date">3</div></div></div>`;
    expect(
      statesOf(page(SENSITIVE, picker), ["button", "gridcell"]).map(
        ([role, name, states]) => [role, name, states],
      ),
    ).toEqual([
      ["gridcell", "1", {}],
      ["button", "1", {}],
      ["gridcell", "2", {}],
      ["button", "2", {}],
      ["gridcell", "3", {}],
    ]);
    const list =
      `<ul role="listbox" id="p" aria-label="Months">` +
      `<li role="option" aria-pressed="true">03</li>` +
      `<li role="option" aria-current="true">04</li>` +
      // Every choice state an item carries goes, not only the first.
      `<li role="option" aria-selected="true" aria-checked="true" aria-pressed="true" aria-current="true" aria-disabled="true">05</li></ul>`;
    expect(statesOf(page(SENSITIVE, list), ["option"])).toEqual([
      ["option", "03", {}],
      ["option", "04", {}],
      ["option", "05", { disabled: true }],
    ]);
  });

  it("is withheld from a radio in a dialog popup, an ARIA or a native one", () => {
    const dialog =
      `<div role="dialog" id="p" aria-label="Pick">` +
      `<div role="radiogroup" aria-label="Months">` +
      `<div role="radio" aria-checked="true" tabindex="0">03</div>` +
      `<label><input type="radio" name="m" checked> 04</label></div>` +
      `<label><input type="checkbox" checked> Remember</label></div>`;
    expect(statesOf(page(SENSITIVE, dialog), ["radio", "checkbox"])).toEqual([
      ["radio", "03", {}],
      ["radio", "04", {}],
      // A checkbox is its own control: it keeps its state.
      ["checkbox", "Remember", { checked: true }],
    ]);
  });

  it("is withheld from the menu a sensitive field's aria-activedescendant sits in", () => {
    // The active item is not the chosen one; the menu is the popup.
    const html =
      `<input role="combobox" aria-label="Field" ${SENSITIVE} aria-expanded="true" aria-activedescendant="i1">` +
      `<div role="menu" aria-label="Menu">` +
      `<div role="menuitemradio" id="i1" aria-checked="false">01</div>` +
      `<div role="menuitemradio" aria-checked="true">03</div></div>`;
    expect(statesOf(html, ["menuitemradio"])).toEqual([
      ["menuitemradio", "01", {}],
      ["menuitemradio", "03", {}],
    ]);
  });

  it("is withheld in the whole grid around a radio group aria-activedescendant points into", () => {
    // The nearest container is the radio group; the grid around it is the
    // popup, and its chosen row sits outside the group.
    const html =
      `<input role="combobox" aria-label="Field" ${SENSITIVE} aria-expanded="true" aria-activedescendant="r1">` +
      `<div role="grid" aria-label="Pick"><div role="row" aria-selected="true"><div role="gridcell">03</div></div>` +
      `<div role="row"><div role="gridcell"><div role="radiogroup" aria-label="Mode">` +
      `<div role="radio" id="r1" aria-checked="false">Exact</div></div></div></div></div>`;
    expect(
      statesOf(html, ["row", "radio"]).map(([role, , states]) => [
        role,
        states,
      ]),
    ).toEqual([
      ["row", {}],
      ["row", {}],
      ["radio", {}],
    ]);
  });

  it("is kept on a data grid's own rows around a sensitive editor, and withheld in the editor's list box", () => {
    // A popup doesn't hold its own field: the grid around the editor is the
    // page's. A field inside its own list box still has it as its popup.
    const grid =
      `<div role="grid" aria-label="Cards"><div role="row" aria-selected="true"><div role="gridcell">Visa</div></div>` +
      `<div role="row"><div role="gridcell">` +
      `<input role="combobox" aria-label="Month" ${SENSITIVE} aria-expanded="true" aria-controls="lb" aria-activedescendant="o3">` +
      `<ul role="listbox" id="lb" aria-label="Months"><li role="option" id="o3" aria-selected="true">03</li></ul>` +
      `</div></div></div>`;
    expect(
      statesOf(grid, ["row", "option"]).map(([r, , st]) => [r, st]),
    ).toEqual([
      ["row", { selected: true }],
      ["row", {}],
      ["option", {}],
    ]);
    const own =
      `<ul role="listbox" aria-label="Months"><li role="option" aria-selected="true">03</li>` +
      `<li><input role="combobox" aria-label="Month" ${SENSITIVE} aria-activedescendant="o4"></li>` +
      `<li role="option" id="o4">04</li></ul>`;
    expect(statesOf(own, ["option"]).map(([, , st]) => st)).toEqual([{}, {}]);
  });

  it("is kept in an ordinary field's popup, and on a checkbox's own state", () => {
    expect(
      statesOf(page("", menu), ["menuitemradio", "menuitemcheckbox"]),
    ).toEqual([
      ["menuitemradio", "01/30", { checked: false }],
      ["menuitemradio", "03/31", { checked: true }],
      ["menuitemcheckbox", "Save", { checked: true }],
    ]);
    const list =
      `<ul role="listbox" id="p" aria-label="Colors">` +
      `<li role="option" aria-checked="true" aria-current="true" aria-pressed="true">Blue</li></ul>`;
    expect(statesOf(page("", list), ["option"])).toEqual([
      ["option", "Blue", { checked: true, current: true, pressed: true }],
    ]);
  });

  it("is withheld from an option in any choice field in strict mode", () => {
    const list =
      `<ul role="listbox" id="p" aria-label="Colors">` +
      `<li role="option" aria-checked="true">Blue</li></ul>`;
    expect(statesOf(page("", list), ["option"], { redactInput: true })).toEqual(
      [["option", "Blue", {}]],
    );
  });

  it("is withheld from the markup the dom facet records", () => {
    document.body.innerHTML = page(SENSITIVE, menu);
    const attrs = [...extractDomTree(document.body).nodes.values()]
      .filter((n) => n.a11y.role === "menuitemradio")
      .map((n) => n.dom?.attributes["aria-checked"]);
    expect(attrs).toEqual([undefined, undefined]);
    document.body.innerHTML = page("", menu);
    expect(
      [...extractDomTree(document.body).nodes.values()]
        .filter((n) => n.a11y.role === "menuitemradio")
        .map((n) => n.dom?.attributes["aria-checked"]),
    ).toEqual(["false", "true"]);
  });

  it("is withheld from a name or description that reads the chosen item", () => {
    const html = (field: string) =>
      page(
        field,
        `<div role="menu" id="p" aria-label="Menu">` +
          `<div role="menuitemradio" aria-checked="false">01/30</div>` +
          `<div role="menuitemradio" id="pick" aria-checked="true" aria-description="current choice">03/31</div></div>`,
      ) + `<button aria-labelledby="pick">x</button>`;
    const read = (field: string) => {
      document.body.innerHTML = html(field);
      return [...extractDomTree(document.body).nodes.values()]
        .filter((n) => ["button", "menuitemradio"].includes(n.a11y.role))
        .map((n) => [n.a11y.role, n.a11y.name, n.a11y.description]);
    };
    expect(read(SENSITIVE)).toEqual([
      ["menuitemradio", "01/30", ""],
      ["menuitemradio", "03/31", ""],
      ["button", "[redacted]", ""],
    ]);
    expect(read("")).toEqual([
      ["menuitemradio", "01/30", ""],
      ["menuitemradio", "03/31", "current choice"],
      ["button", "03/31", ""],
    ]);
  });
});

describe("the items a sensitive popup's choice is made among", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  /** Each focusable node's role, name and `choiceWithheld`, in order. */
  const markedOf = (
    html: string,
    options: { redactInput?: boolean } = {},
  ): Array<[string, string, boolean]> => {
    document.body.innerHTML = html;
    return [...extractDomTree(document.body, options).nodes.values()]
      .filter((n) => n.interaction?.isFocusable)
      .map((n) => [n.a11y.role, n.a11y.name, n.a11y.choiceWithheld === true]);
  };

  /** A roving-tabindex list box `field` controls: 03 is the tab stop. */
  const months = (field: string) =>
    `<input role="combobox" aria-label="Month" aria-expanded="true" aria-controls="lb" ${field}>` +
    `<ul role="listbox" id="lb" aria-label="Months">` +
    `<li role="option" tabindex="-1">01</li>` +
    `<li role="option" tabindex="0" aria-selected="true">03</li></ul>`;

  it("marks each focusable option in a sensitive field's popup", () => {
    expect(markedOf(months('autocomplete="cc-exp-month"'))).toEqual([
      ["combobox", "Month", false],
      ["option", "01", true],
      ["option", "03", true],
    ]);
  });

  it("marks no option of an ordinary popup, except in strict mode", () => {
    expect(markedOf(months(""))).toEqual([
      ["combobox", "Month", false],
      ["option", "01", false],
      ["option", "03", false],
    ]);
    // Strict mode withholds any option's `selected` in a choice field.
    expect(
      markedOf(months(""), { redactInput: true }).map(([r, , m]) => [r, m]),
    ).toEqual([
      ["combobox", false],
      ["option", true],
      ["option", true],
    ]);
  });

  it("marks what sits in a dialog popup's choice container, not its other controls", () => {
    expect(
      markedOf(
        `<input autocomplete="cc-exp" aria-label="Expiry" aria-haspopup="dialog" aria-controls="dlg">` +
          `<div role="dialog" id="dlg" aria-label="Pick a day">` +
          `<button>Next month</button>` +
          `<div role="grid" aria-label="March"><div role="row">` +
          `<div role="gridcell"><button tabindex="-1">30</button></div>` +
          `<div role="gridcell"><button tabindex="0" aria-pressed="true">31</button></div>` +
          `</div></div>` +
          `<div role="radiogroup" aria-label="Card"><input type="radio" aria-label="Visa" checked></div>` +
          `<button>Cancel</button></div>`,
      ),
    ).toEqual([
      ["textbox", "Expiry", false],
      ["button", "Next month", false],
      ["button", "30", true],
      ["button", "31", true],
      ["radio", "Visa", true],
      ["button", "Cancel", false],
    ]);
  });

  it("marks what carries a withheld choice state, in no choice container", () => {
    // A toolbar of pressed buttons and a tab list: no list box or grid, but
    // each item's choice state is withheld, so its stop would say the choice.
    expect(
      markedOf(
        `<input autocomplete="cc-exp" aria-label="Expiry" aria-controls="dlg">` +
          `<div role="dialog" id="dlg" aria-label="Pick">` +
          `<div role="group" aria-label="Months">` +
          `<button tabindex="-1" aria-pressed="false">01</button>` +
          `<button tabindex="0" aria-pressed="true">03</button></div>` +
          `<div role="tablist" aria-label="Years">` +
          `<button role="tab" aria-selected="true">2031</button></div>` +
          `<label><input type="checkbox" checked> Remember</label>` +
          `<button>Cancel</button></div>`,
      ),
    ).toEqual([
      ["textbox", "Expiry", false],
      ["button", "01", true],
      ["button", "03", true],
      ["tab", "2031", true],
      ["checkbox", "Remember", false],
      ["button", "Cancel", false],
    ]);
  });

  it("marks no popup container itself, only its items", () => {
    expect(
      markedOf(
        `<input role="combobox" autocomplete="cc-exp-month" aria-label="Month" aria-activedescendant="m3" aria-controls="lb">` +
          `<ul role="listbox" id="lb" tabindex="0" aria-label="Months">` +
          `<li role="option" id="m3">03</li></ul>`,
      ),
    ).toEqual([
      ["combobox", "Month", false],
      ["listbox", "Months", false],
    ]);
  });

  it("marks no choice container a sensitive field merely sits in", () => {
    // A data grid around the field, its own rows' buttons outside the popup.
    expect(
      markedOf(
        `<div role="grid" aria-label="Cards"><div role="row">` +
          `<div role="gridcell"><button>Visa</button></div>` +
          `<div role="gridcell"><input autocomplete="cc-exp" aria-label="Expiry"></div>` +
          `</div></div>`,
      ),
    ).toEqual([
      ["button", "Visa", false],
      ["textbox", "Expiry", false],
    ]);
    // Its dialog popup in a cell: the grid around it is no container of the
    // popup's, so the dialog's Cancel button keeps its name.
    expect(
      markedOf(
        `<div role="grid" aria-label="Cards"><div role="row"><div role="gridcell">` +
          `<input autocomplete="cc-exp" aria-label="Expiry" aria-controls="dlg">` +
          `<div role="dialog" id="dlg" aria-label="Pick"><button>Cancel</button></div>` +
          `</div></div></div>`,
      ),
    ).toEqual([
      ["textbox", "Expiry", false],
      ["button", "Cancel", false],
    ]);
  });

  it("marks only what can be focused, a stop's candidates", () => {
    document.body.innerHTML = months('autocomplete="cc-exp-month"').replace(
      "</ul>",
      `<li role="option">05</li></ul>`,
    );
    const nodes = [...extractDomTree(document.body).nodes.values()];
    const option = nodes.find((n) => n.a11y.name === "05");
    expect(option?.interaction?.isFocusable).toBe(false);
    expect(option?.a11y.choiceWithheld).toBeUndefined();
  });
});
