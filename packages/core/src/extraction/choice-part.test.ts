import { afterEach, describe, expect, it } from "vitest";

import { getTabSequence } from "../query/tab-sequence.js";

import { withheldChoicePart } from "./choice-part.js";
import { extractDomTree } from "./dom-extractor.js";

/**
 * Where a walk may not start, and what it may not leave out, because whether
 * a withheld choice's one tab stop is in it would say what was chosen. Each
 * case is asked with one option chosen and with the other: the answer may not
 * hang on that, or the refusal itself would say it.
 */
describe("a walk that holds part of a withheld choice", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  const option = (id: string, chosen: boolean) =>
    `<li id="${id}" role="option" tabindex="${chosen ? 0 : -1}"` +
    `${chosen ? ' aria-selected="true"' : ""}><span id="in-${id}">${id}</span></li>`;
  const list = (chosen: string, attrs = 'id="lb"') =>
    `<ul ${attrs} role="listbox" aria-label="Months">` +
    `${option("o1", chosen === "o1")}${option("o2", chosen === "o2")}</ul>`;

  /** Where the walk from `at` splits a choice, the same for both choices. */
  const part = (
    html: (chosen: string) => string,
    at: string,
    options: Parameters<typeof withheldChoicePart>[1] = {},
  ) => {
    const answers = ["o1", "o2"].map((chosen) => {
      document.body.innerHTML = html(chosen);
      return withheldChoicePart(document.querySelector(at)!, options);
    });
    expect(answers[1]).toEqual(answers[0]);
    return answers[0];
  };

  const FIELD = 'role="combobox" autocomplete="cc-exp-month"';
  const controlled = (chosen: string) =>
    `<main id="app"><input id="m" ${FIELD} aria-controls="lb">${list(chosen)}` +
    `<button id="pay">Pay</button></main>`;

  it.each([["#o1"], ["#o2"], ["#in-o2"], ["#o1 ~ li"]])(
    "is one that starts inside the popup, at %s",
    (at) => {
      expect(part(controlled, at)).toEqual({ at: "root" });
    },
  );

  it.each([["body"], ["#app"], ["#lb"], ["#m"], ["#pay"]])(
    "is not one that holds the whole popup or none of it, from %s",
    (at) => {
      expect(part(controlled, at)).toBeNull();
    },
  );

  it("is one that leaves part of the popup out, and says which selector does", () => {
    expect(
      part(controlled, "body", { exclude: ["#pay", "#gone", "#o2"] }),
    ).toEqual({ at: "exclude", selector: "#o2" });
    expect(
      part(controlled, "body", { exclude: ["#pay", "#gone", "#lb"] }),
    ).toBeNull();
  });

  describe("where only the active option links a field to its popup", () => {
    const active = (chosen: string) =>
      `<input ${FIELD} aria-activedescendant="${chosen}">`;

    it("is one inside any option, and not one that holds the only list", () => {
      const html = (chosen: string) => `${active(chosen)}${list(chosen)}`;
      expect(part(html, "#o1")).toEqual({ at: "root" });
      expect(part(html, "#in-o2")).toEqual({ at: "root" });
      expect(part(html, "#lb")).toBeNull();
      expect(part(html, "input")).toBeNull();
    });

    it("is one inside an option no list holds", () => {
      const html = (chosen: string) =>
        `${active(chosen)}<div id="menu">${option("o1", chosen === "o1")}` +
        `${option("o2", chosen === "o2")}</div><p id="after">After</p>`;
      expect(part(html, "#o2")).toEqual({ at: "root" });
      expect(part(html, "#in-o2")).toEqual({ at: "root" });
      expect(part(html, "body", { exclude: ["#in-o1"] })).toEqual({
        at: "exclude",
        selector: "#in-o1",
      });
      expect(part(html, "#menu")).toBeNull();
      expect(part(html, "#after")).toBeNull();
    });

    it("is one that holds one of two lists, either of which may be it", () => {
      const html = (chosen: string) =>
        `${active(chosen)}<div id="both">` +
        `<ul id="a" role="listbox">${option("o1", chosen === "o1")}</ul>` +
        `<ul id="b" role="listbox">${option("o2", chosen === "o2")}</ul></div>`;
      expect(part(html, "#a")).toEqual({ at: "root" });
      expect(part(html, "#b")).toEqual({ at: "root" });
      expect(part(html, "#both")).toBeNull();
      expect(part(html, "body", { exclude: ["#b"] })).toEqual({
        at: "exclude",
        selector: "#b",
      });
      expect(part(html, "body", { exclude: ["#a", "#b"] })).toBeNull();
    });
  });

  it("is not one that holds the whole of a list inside its combobox", () => {
    const around = (link: string) => (chosen: string) =>
      `<div id="w" role="combobox" ${link}><input id="f" ` +
      `autocomplete="cc-exp-month">${list(chosen)}</div><button>Pay</button>`;
    for (const html of [around('aria-controls="lb"'), around("")]) {
      expect(part(html, "#lb")).toBeNull();
      expect(part(html, "#f")).toBeNull();
      expect(part(html, "#w")).toBeNull();
      expect(part(html, "body", { exclude: ["#lb"] })).toBeNull();
      expect(part(html, "#o1")).toEqual({ at: "root" });
      expect(part(html, "body", { exclude: ["#o1"] })).toEqual({
        at: "exclude",
        selector: "#o1",
      });
    }
    // Any list box's choice, in strict mode.
    const ordinary = (chosen: string) =>
      `<div id="w" role="combobox"><input id="f">${list(chosen)}</div>`;
    const strict = { redactInput: true };
    expect(part(ordinary, "#lb", strict)).toBeNull();
    expect(part(ordinary, "#f", strict)).toBeNull();
    expect(part(ordinary, "#o1", strict)).toEqual({ at: "root" });
  });

  it("is not one at the field of a combobox that holds nothing else", () => {
    const bare = () =>
      `<div id="w" role="combobox"><span><input id="f" ` +
      `autocomplete="cc-exp-month"></span></div><button id="pay">Pay</button>`;
    expect(part(bare, "#f")).toBeNull();
    expect(part(bare, "#pay")).toBeNull();
  });

  it("takes the popup a combobox names for the field inside it", () => {
    // ARIA 1.1: the wrapper owns the list, the input has the active option.
    const html = (chosen: string) =>
      `<div role="combobox" aria-owns="lb"><input id="f" ` +
      `autocomplete="cc-exp-month" aria-activedescendant="${chosen}"></div>` +
      `${list(chosen)}<ul id="sizes" role="listbox"><li id="s" role="option">S</li></ul>`;
    expect(part(html, "#lb")).toBeNull();
    expect(part(html, "#sizes")).toBeNull();
    expect(part(html, "#s")).toBeNull();
    expect(part(html, "#o1")).toEqual({ at: "root" });
  });

  it("answers alike wherever the active option is, in the named list or not", () => {
    // `part` asks with o1 active, in the list the field names, and with o2,
    // in one it doesn't: a refusal that told them apart would say which.
    const html = (chosen: string) =>
      `<input ${FIELD} aria-controls="a" aria-activedescendant="${chosen}">` +
      `<ul id="a" role="listbox"><li id="o1" role="option">1</li></ul>` +
      `<ul id="b" role="listbox"><li id="o2" role="option">2</li></ul>` +
      `<ul id="z" role="listbox"><li id="s" role="option">S</li></ul>`;
    expect(part(html, "#z")).toBeNull();
    expect(part(html, "#s")).toBeNull();
    expect(part(html, "#b")).toBeNull();
    expect(part(html, "#a")).toBeNull();
    expect(part(html, "#o1")).toEqual({ at: "root" });
  });

  describe("where the popup is a grid", () => {
    const cell = (id: string, chosen: string, role = ' role="gridcell"') =>
      `<td id="${id}"${role} tabindex="${id === chosen ? 0 : -1}">${id}</td>`;
    const grid = (chosen: string, role?: string) =>
      `<table id="cal" role="grid"><tr>${cell("o1", chosen, role)}` +
      `${cell("o2", chosen, role)}</tr></table>`;
    const SIZES = `<ul id="z" role="listbox"><li id="s" role="option">S</li></ul>`;

    it.each([
      ["cells with a role", undefined],
      ["a table's own cells", ""],
    ])(
      "holds the whole of a named grid of %s, beside another list",
      (_, role) => {
        const html = (chosen: string) =>
          `<input ${FIELD} aria-controls="cal" aria-activedescendant="${chosen}">` +
          `${grid(chosen, role)}${SIZES}`;
        expect(part(html, "#cal")).toBeNull();
        expect(part(html, "#z")).toBeNull();
        expect(part(html, "#s")).toBeNull();
        expect(part(html, "#o1")).toEqual({ at: "root" });
        expect(part(html, "#o2")).toEqual({ at: "root" });
      },
    );

    it.each([
      ["nothing in it", ""],
      [
        "only its headers",
        `<div role="row"><div role="columnheader">Mo</div></div>`,
      ],
    ])(
      "is one inside any list, where the grid the field names has %s",
      (_, rows) => {
        const html = (chosen: string) =>
          `<input ${FIELD} aria-controls="cal" aria-activedescendant="${chosen}">` +
          `<div id="cal" role="grid">${rows}</div>${list(chosen)}`;
        expect(part(html, "#o1")).toEqual({ at: "root" });
        expect(part(html, "#lb")).toEqual({ at: "root" });
      },
    );

    it("is one at a cell in strict mode too", () => {
      const html = (chosen: string) =>
        `<input ${FIELD} aria-controls="cal">${grid(chosen)}`;
      for (const redactInput of [false, true]) {
        expect(part(html, "#o1", { redactInput })).toEqual({ at: "root" });
        expect(part(html, "#cal", { redactInput })).toBeNull();
      }
    });
  });

  it("holds the whole of a named menu of plain items, beside another list", () => {
    const html = (chosen: string) =>
      `<input ${FIELD} aria-controls="menu" aria-activedescendant="${chosen}">` +
      `<div id="menu" role="menu">` +
      ["o1", "o2"]
        .map(
          (id) =>
            `<div id="${id}" role="menuitem" tabindex="${id === chosen ? 0 : -1}">${id}</div>`,
        )
        .join("") +
      `</div><ul id="z" role="listbox"><li id="s" role="option">S</li></ul>`;
    expect(part(html, "#menu")).toBeNull();
    expect(part(html, "#z")).toBeNull();
    expect(part(html, "#o1")).toEqual({ at: "root" });
  });

  it("is one at a dialog's button in strict mode as without it", () => {
    const html = (chosen: string) =>
      `<input ${FIELD} aria-controls="pop"><div id="pop" role="dialog">` +
      ["o1", "o2"]
        .map(
          (id) =>
            `<button id="${id}" aria-pressed="${id === chosen}">${id}</button>`,
        )
        .join("") +
      `</div>`;
    for (const redactInput of [false, true]) {
      expect(part(html, "#o1", { redactInput })).toEqual({ at: "root" });
      expect(part(html, "#pop", { redactInput })).toBeNull();
    }
  });

  it("is one inside any list, where the field names a popup with nothing in it", () => {
    const html = (chosen: string) =>
      `<input ${FIELD} aria-controls="help" aria-activedescendant="${chosen}">` +
      `<div id="help" role="listbox"></div>${list(chosen)}`;
    expect(part(html, "#o1")).toEqual({ at: "root" });
    expect(part(html, "#lb")).toEqual({ at: "root" });
    expect(part(html, "body")).toBeNull();
  });

  it("is read the same where aria-controls names the chosen option itself", () => {
    const html = (chosen: string) =>
      `<input ${FIELD} aria-controls="${chosen}">${list(chosen)}`;
    expect(part(html, "#in-o1")).toEqual({ at: "root" });
    expect(part(html, "#o2")).toEqual({ at: "root" });
    expect(part(html, "#lb")).toBeNull();
  });

  it("is one that holds one of the two lists a field controls", () => {
    const html = (chosen: string) =>
      `<input ${FIELD} aria-controls="a b"><div id="both">` +
      `<ul id="a" role="listbox">${option("o1", chosen === "o1")}</ul>` +
      `<ul id="b" role="listbox">${option("o2", chosen === "o2")}</ul></div>`;
    expect(part(html, "#a")).toEqual({ at: "root" });
    expect(part(html, "#both")).toBeNull();
    expect(part(html, "body", { exclude: ["#a"] })).toEqual({
      at: "exclude",
      selector: "#a",
    });
    expect(part(html, "body", { exclude: ["#a, #b"] })).toBeNull();
  });

  it("is not one that holds one copy of a form the page renders twice", () => {
    const html = (chosen: string) =>
      ["one", "two"]
        .map(
          (id) =>
            `<form id="${id}"><input ${FIELD} aria-controls="lb">${list(chosen)}</form>`,
        )
        .join("");
    expect(part(html, "#two")).toBeNull();
    expect(part(html, "#two li")).toEqual({ at: "root" });
  });

  it("is not one in the rest of the form, beside a closed popup", () => {
    const html = (active: string) => () =>
      `<input ${FIELD} aria-controls="gone" ${active}>` +
      `<select id="country"><option>Spain</option></select>` +
      `<fieldset id="shipping"><input id="fast" type="radio" name="s"></fieldset>` +
      `<ul id="sizes" role="listbox"><li id="s" role="option">S</li></ul>`;
    for (const active of [
      'aria-activedescendant=""',
      'aria-activedescendant="gone-2"',
    ]) {
      expect(part(html(active), "#shipping")).toBeNull();
      expect(part(html(active), "#country")).toBeNull();
      expect(part(html(active), "body", { exclude: ["#fast"] })).toBeNull();
    }
    expect(part(html('aria-activedescendant=""'), "#s")).toBeNull();
  });

  it("is not one at a field whose list is elsewhere, in strict mode either", () => {
    const html = (chosen: string) =>
      `<input id="f" role="combobox" aria-owns="lb">${list(chosen)}`;
    const strict = { redactInput: true };
    expect(part(html, "#f", strict)).toBeNull();
    expect(part(html, "#lb", strict)).toBeNull();
    expect(part(html, "#o1", strict)).toEqual({ at: "root" });
  });

  it("is not one inside another list, on a page that says which is the field's", () => {
    const html = (chosen: string) =>
      `${controlled(chosen)}<ul id="sizes" role="listbox">` +
      `<li id="s" role="option" tabindex="0">S</li></ul>`;
    expect(part(html, "#s")).toBeNull();
    expect(part(html, "#sizes")).toBeNull();
    expect(part(html, "body", { exclude: ["#sizes"] })).toBeNull();
  });

  it("is read in a popup of any role: a dialog's two months", () => {
    const dialog = (chosen: string) =>
      `<input ${FIELD} aria-controls="pop"><div id="pop" role="dialog">` +
      `<div id="a">${chosen === "o1" ? "<button>1</button>" : "1"}</div>` +
      `<div id="b">${chosen === "o2" ? "<button>2</button>" : "2"}</div></div>`;
    expect(part(dialog, "#a")).toEqual({ at: "root" });
    expect(part(dialog, "#pop")).toBeNull();
  });

  it("is read in a combobox around the field, the ARIA 1.1 pattern", () => {
    const wrapper = (chosen: string) =>
      `<div id="w" role="combobox"><input autocomplete="cc-exp-month">` +
      `${list(chosen)}</div>`;
    expect(part(wrapper, "#o1")).toEqual({ at: "root" });
    expect(part(wrapper, "#w")).toBeNull();
  });

  it("holds a part from outside, where the popup owns its options", () => {
    const owned = (chosen: string) =>
      `<input ${FIELD} aria-controls="lb">` +
      `<div id="lb" role="listbox" aria-owns="o1 o2"></div>` +
      `<div id="one">${option("o1", chosen === "o1")}</div>` +
      `<div id="two">${option("o2", chosen === "o2")}</div>`;
    expect(part(owned, "#one")).toEqual({ at: "root" });
    expect(part(owned, "body", { exclude: ["#two"] })).toEqual({
      at: "exclude",
      selector: "#two",
    });
    expect(part(owned, "body")).toBeNull();
  });

  it("is the popup itself, where some of its options sit elsewhere", () => {
    const owned = (attrs: string) => (chosen: string) =>
      `<input ${attrs}><div id="lb" role="listbox" aria-owns="o2">` +
      `${option("o1", chosen === "o1")}</div>` +
      `<div id="two">${option("o2", chosen === "o2")}</div>`;
    const field = owned(`${FIELD} aria-controls="lb"`);
    expect(part(field, "#lb")).toEqual({ at: "root" });
    expect(part(field, "body", { exclude: ["#lb"] })).toEqual({
      at: "exclude",
      selector: "#lb",
    });
    expect(part(field, "body", { exclude: ["#lb", "#two"] })).toBeNull();
    const ordinary = owned("");
    expect(part(ordinary, "#lb")).toBeNull();
    expect(part(ordinary, "#lb", { redactInput: true })).toEqual({
      at: "root",
    });
  });

  it("is an ordinary list box's too in strict mode, and only there", () => {
    const ordinary = (chosen: string) => list(chosen);
    expect(part(ordinary, "#o1")).toBeNull();
    expect(part(ordinary, "#o1", { redactInput: true })).toEqual({
      at: "root",
    });
    expect(part(ordinary, "#lb", { redactInput: true })).toBeNull();

    // An option with no list box, which strict mode withholds too.
    const bare = (chosen: string) =>
      `<div id="cb" role="combobox">${option("o1", chosen === "o1")}` +
      `${option("o2", chosen === "o2")}</div>`;
    expect(part(bare, "#o1")).toBeNull();
    expect(part(bare, "#o1", { redactInput: true })).toEqual({ at: "root" });
    expect(part(bare, "#cb", { redactInput: true })).toBeNull();
  });

  describe("over every way to link a popup, and every shape of one", () => {
    const ORDINARY = "an ordinary field";
    const AROUND_BOTH = "a combobox around its popup too";
    const BUTTONS = "a dialog's buttons";
    const LINKS: Record<string, (chosen: string) => string> = {
      "aria-controls": () => 'aria-controls="pop"',
      "aria-controls and the active option": (chosen) =>
        `aria-controls="pop" aria-activedescendant="${chosen}"`,
      "two ids": () => 'aria-controls="a b"',
      "two ids and the active option": (chosen) =>
        `aria-controls="a b" aria-activedescendant="${chosen}"`,
      "aria-owns": () => 'aria-owns="pop"',
      "the active option alone": (chosen) =>
        `aria-activedescendant="${chosen}"`,
      "the chosen option's id": (chosen) => `aria-controls="${chosen}"`,
      "an id the page doesn't have": (chosen) =>
        `aria-controls="gone" aria-activedescendant="${chosen}"`,
      nothing: () => "",
    };
    const item = (id: string, chosen: string, role = "option") =>
      `<div id="${id}" role="${role}" tabindex="${id === chosen ? 0 : -1}">` +
      `<span>${id}</span></div>`;
    const SHAPES: Record<string, (chosen: string) => string> = {
      "one list": (c) =>
        `<div id="pop" role="listbox">${item("o1", c)}${item("o2", c)}</div>`,
      "two lists in a dialog": (c) =>
        `<div id="pop" role="dialog"><div id="a" role="listbox">${item("o1", c)}` +
        `</div><div id="b" role="listbox">${item("o2", c)}</div></div>`,
      "a list that owns an option outside it": (c) =>
        `<div id="pop" role="listbox" aria-owns="o2">${item("o1", c)}</div>` +
        `<div>${item("o2", c)}</div>`,
      "a grid": (c) =>
        `<div id="pop" role="grid"><div role="row">${item("o1", c, "gridcell")}` +
        `</div><div role="row">${item("o2", c, "gridcell")}</div></div>`,
      "a menu's radio items": (c) =>
        `<div id="pop" role="menu">${item("o1", c, "menuitemradio")}` +
        `${item("o2", c, "menuitemradio")}</div>`,
      [BUTTONS]: (c) =>
        `<div id="pop" role="dialog">${["o1", "o2"]
          .map(
            (id) =>
              `<button id="${id}" aria-pressed="${id === c}" ` +
              `tabindex="${id === c ? 0 : -1}">${id}</button>`,
          )
          .join("")}</div>`,
      "options in no list": (c) =>
        `<div id="pop">${item("o1", c)}${item("o2", c)}</div>`,
    };
    const FIELDS: Record<string, (link: string, popup: string) => string> = {
      "a field": (link, popup) => `<div><input ${FIELD} ${link}>${popup}</div>`,
      "a combobox around its field": (link, popup) =>
        `<div role="combobox" ${link}><input autocomplete="cc-exp-month"></div>` +
        `<div>${popup}</div>`,
      [AROUND_BOTH]: (link, popup) =>
        `<div role="combobox" ${link}><input autocomplete="cc-exp-month">` +
        `${popup}</div>`,
      [ORDINARY]: (link, popup) =>
        `<div><input role="combobox" ${link}>${popup}</div>`,
    };

    /** What a walk says: each stop, as any surface may print it. */
    const walk = (root: Element, exclude: string[], redactInput: boolean) =>
      JSON.stringify(
        getTabSequence(extractDomTree(root, { exclude, redactInput })).map(
          ({ a11y: { relations, ...a11y } }) => ({
            ...a11y,
            // A relation names node ids, which count up across extractions of
            // different pages; which keys a stop has is what it says.
            ...(relations ? { relations: Object.keys(relations) } : {}),
          }),
        ),
      );

    /**
     * Whether the page withholds the choice: a sensitive field that reaches
     * the popup; for an ordinary one, asked about in strict mode, a list box,
     * each a choice of its own.
     */
    const withholds = (field: string, shape: string, link: string) => {
      if (field === ORDINARY) {
        return ["one list", "a list that owns an option outside it"].includes(
          shape,
        );
      }
      if (link === "nothing") return field === AROUND_BOTH;
      // No role says these are a choice: only the field that names them does.
      if (shape === BUTTONS && field !== AROUND_BOTH) {
        return ["aria-controls", "aria-owns"].includes(link);
      }
      if (link === "two ids") return shape === "two lists in a dialog";
      // A cell named by itself is withheld by no read: it is not an option.
      return link !== "the chosen option's id" || shape !== "a grid";
    };

    it.each(
      Object.keys(FIELDS).flatMap((field) =>
        Object.keys(SHAPES)
          .filter((shape) =>
            Object.keys(LINKS).some((link) => withholds(field, shape, link)),
          )
          .map((shape) => [field, shape] as const),
      ),
    )("answers alike whatever is chosen: %s, %s", (field, shape) => {
      const modes = field === ORDINARY ? [true] : [false, true];
      for (const [name, link] of Object.entries(LINKS)) {
        if (!withholds(field, shape, name)) continue;
        for (const redactInput of modes) {
          const asked = ["o1", "o2"].map((chosen) => {
            document.body.innerHTML =
              `${FIELDS[field]!(link(chosen), SHAPES[shape]!(chosen))}` +
              `<button>Pay</button>`;
            const all = Array.from(document.body.querySelectorAll("*"));
            all.forEach((el, n) => el.setAttribute("data-n", String(n)));
            const scopes: [string, Element, string[]][] = [
              ["the whole page", document.body, []],
              ...all.flatMap((el, n): [string, Element, string[]][] => [
                [`from ${n}`, el, []],
                [`without ${n}`, document.body, [`[data-n="${n}"]`]],
              ]),
            ];
            return scopes.map(([scope, root, exclude]) => [
              scope,
              withheldChoicePart(root, { exclude, redactInput }) ??
                walk(root, exclude, redactInput),
            ]);
          });
          expect(asked[1], `${name}, strict ${redactInput}`).toEqual(asked[0]);
        }
      }
    });
  });

  it("throws on a selector that isn't one, as the walk does", () => {
    expect(() =>
      withheldChoicePart(document.body, { exclude: ["a["] }),
    ).toThrow('Invalid exclude: "a[".');
  });
});
