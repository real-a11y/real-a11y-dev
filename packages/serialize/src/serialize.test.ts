import { extractA11yTree } from "@real-a11y-dev/core";
import { describe, it, expect, afterEach } from "vitest";

import {
  serializeTree,
  serializeOutline,
  serializeTabSequence,
  numberTabStops,
  splitStatesBlock,
} from "./index.js";

describe("serializeTree", () => {
  it("renders roles, accessible names, and heading levels", () => {
    document.body.innerHTML = `
      <main aria-label="Sign-in form">
        <h1>Sign in</h1>
        <button>Go</button>
      </main>`;
    const out = serializeTree(document.body);
    expect(out).toContain('heading "Sign in" (level 1)');
    expect(out).toContain('button "Go"');
  });

  it("drops generic wrappers by default and keeps them with includeGeneric", () => {
    document.body.innerHTML = `<div><button>Save</button></div>`;
    expect(serializeTree(document.body)).not.toContain("generic");
    expect(serializeTree(document.body, { includeGeneric: true })).toContain(
      "generic",
    );
  });

  it("starts the outermost kept node at indent 0", () => {
    // The extractor keeps the root even when it's generic (`<body>`, or a
    // mount wrapper). Dropping it at print time must not leave every line
    // indented by the level it occupied.
    document.body.innerHTML = `<main><h1>Sign in</h1></main>`;
    expect(serializeTree(document.body)).toBe(
      ["main", '  heading "Sign in" (level 1)'].join("\n"),
    );
  });

  it("re-parents children of a dropped NAMED generic", () => {
    // A generic with an accessible name survives extraction, so the serializer
    // is what drops it — and its children must not keep the indent level of a
    // parent that is no longer printed. Before this was fixed, `button "Save"`
    // rendered one level deeper than `heading`, i.e. as the heading's child.
    document.body.innerHTML = `
      <main>
        <h1>Dash</h1>
        <div aria-label="Decor"><button>Save</button></div>
      </main>`;
    expect(serializeTree(document.body)).toBe(
      ["main", '  heading "Dash" (level 1)', '  button "Save"'].join("\n"),
    );
  });

  it("re-parents across a dropped generic in dom mode", () => {
    // `dom` mode does no extraction-time flattening, so every wrapper is a
    // generic the serializer drops — the indent must close up behind each one.
    document.body.innerHTML = `<main><div><span><button>Save</button></span></div></main>`;
    expect(serializeTree(document.body, { mode: "dom" })).toBe(
      ["main", '  button "Save"'].join("\n"),
    );
  });

  it("keeps true nesting intact when generics are included", () => {
    document.body.innerHTML = `<main><div aria-label="Decor"><button>Save</button></div></main>`;
    expect(serializeTree(document.body, { includeGeneric: true })).toBe(
      ["generic", "  main", '    generic "Decor"', '      button "Save"'].join(
        "\n",
      ),
    );
  });

  it("redacts matching substrings in accessible names", () => {
    document.body.innerHTML = `<button aria-label="Saved 2 minutes ago">x</button>`;
    const out = serializeTree(document.body, {
      redact: [/\d+ (seconds?|minutes?|hours?) ago/],
    });
    expect(out).toContain("[REDACTED]");
    expect(out).not.toContain("2 minutes ago");
  });

  it("redacts EVERY occurrence in a name, not just the first", () => {
    // Regression: redactText used a plain `.replace`, which replaces only the
    // FIRST match unless the RegExp is global — so a name with two matches of a
    // (natural, non-global) pattern leaked every occurrence after the first.
    document.body.innerHTML = `<button aria-label="Paid $28.50 then $2.00">x</button>`;
    const out = serializeTree(document.body, { redact: [/\$[\d.]+/] });
    expect(out).toContain("Paid [REDACTED] then [REDACTED]");
    expect(out).not.toContain("$28.50");
    expect(out).not.toContain("$2.00");
  });

  it("respects a pattern that is already global", () => {
    document.body.innerHTML = `<button aria-label="a1 b2 c3">x</button>`;
    const out = serializeTree(document.body, { redact: [/\d/g] });
    expect(out).toContain("a[REDACTED] b[REDACTED] c[REDACTED]");
  });

  it("collapses whitespace and newlines in accessible names", () => {
    // Pages sometimes leave raw newlines/indentation inside a name; the
    // serializer must flatten them so the name stays on one line.
    document.body.innerHTML =
      '<button aria-label="Amazon\n\n\n   Subtotal (2)">x</button>';
    const out = serializeTree(document.body);
    expect(out).toContain('button "Amazon Subtotal (2)"');
  });
});

describe("serializeOutline", () => {
  it("lists headings and reports when there are none", () => {
    document.body.innerHTML = `<h1>A</h1><h2>B</h2>`;
    const out = serializeOutline(document.body);
    expect(out).toContain("h1 A");
    expect(out).toContain("  h2 B");

    document.body.innerHTML = `<p>no headings here</p>`;
    expect(serializeOutline(document.body)).toBe("(no headings)");
  });

  it("redacts EVERY occurrence in a heading name, not just the first", () => {
    // Regression: `serializeOutline` accepted `redact` but emitted `e.name` raw,
    // so the option was a silent no-op — headings leaked user data / timestamps
    // into what is meant to be a committable, PII-free outline. And once applied,
    // it must (like the tree serializer) mask every match, not just the first.
    document.body.innerHTML = `<h1>Paid $28.50 then $2.00</h1>`;
    const out = serializeOutline(document.body, { redact: [/\$[\d.]+/] });
    expect(out).toContain("h1 Paid [REDACTED] then [REDACTED]");
    expect(out).not.toContain("$28.50");
    expect(out).not.toContain("$2.00");
  });
});

// The visually hidden ("sr-only") pattern is read by screen readers, so both
// snapshots keep it — as Chromium's native tree does. It used to vanish
// because the extractor flags it `dom.isHidden`.
describe("screen-reader-only content in snapshots", () => {
  const SR_ONLY =
    "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)";

  it("keeps a visually hidden heading in the outline", () => {
    document.body.innerHTML = `<h2 style="${SR_ONLY}">Navigation Menu</h2><h1>Title</h1>`;
    expect(serializeOutline(document.body)).toBe(
      "  h2 Navigation Menu\nh1 Title",
    );
  });

  it("keeps it in the tree snapshot, and still drops visibility:hidden", () => {
    document.body.innerHTML = `
      <h2 style="${SR_ONLY}">Navigation Menu</h2>
      <h2 style="visibility:hidden">Invisible</h2>`;
    const out = serializeTree(document.body);
    expect(out).toContain('heading "Navigation Menu" (level 2)');
    expect(out).not.toContain("Invisible");
  });
});

describe("serializeTabSequence", () => {
  it("lists focusable nodes in tab order, one per line, unnumbered", () => {
    document.body.innerHTML = `<a href="#a">Home</a><button>Go</button>`;
    const out = serializeTabSequence(document.body);
    // Exact match locks BOTH the order (link before button) and the format.
    expect(out).toBe('link "Home"\nbutton "Go"');
    // No `NN.` prefix — that renumbered every line on one insertion (the churn
    // this format change removes). Guard against reintroduction.
    expect(out).not.toMatch(/^\d+\.\s/m);
  });

  it("redacts EVERY occurrence in an accessible name, not just the first", () => {
    // Regression: `serializeTabSequence` accepted `redact` but emitted
    // `n.a11y.name` raw, so the option was a silent no-op — the tab-order report
    // leaked user data. And once applied, it must mask every match, not just the
    // first.
    document.body.innerHTML = `<button aria-label="Paid $28.50 then $2.00">x</button>`;
    const out = serializeTabSequence(document.body, { redact: [/\$[\d.]+/] });
    expect(out).toBe('button "Paid [REDACTED] then [REDACTED]"');
    expect(out).not.toContain("$28.50");
    expect(out).not.toContain("$2.00");
  });

  it("withholds a stop that says which choice a sensitive field holds", () => {
    // The one stop of a roving-tabindex list box is its chosen option, though
    // its `selected` is withheld; an ordinary list box's names itself.
    document.body.innerHTML =
      `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-expanded="true" aria-controls="lb">` +
      `<ul role="listbox" id="lb" aria-label="Months">` +
      `<li role="option" tabindex="-1">01</li>` +
      `<li role="option" tabindex="0" aria-selected="true">03</li></ul>` +
      `<ul role="listbox" aria-label="Colors"><li role="option" tabindex="0" aria-selected="true">Red</li></ul>`;
    expect(serializeTabSequence(document.body)).toBe(
      'combobox "Month" {expanded, haspopup=listbox}\noption "[redacted]"\noption "Red" {selected}',
    );
  });

  it("inserting one stop at the top changes exactly one line (no renumber churn)", () => {
    // The finding, encoded: with numbers, prepending a stop renumbered every
    // following line. Unnumbered, the old output is preserved verbatim and only
    // the new line appears — a naive line diff shows one insertion, nothing else.
    document.body.innerHTML = `<a href="#h">Home</a><button>Go</button>`;
    const before = serializeTabSequence(document.body);
    document.body.innerHTML = `<a href="#s">Skip</a><a href="#h">Home</a><button>Go</button>`;
    const after = serializeTabSequence(document.body);
    expect(after).toBe(`link "Skip"\n${before}`);
  });
});

describe("serializeTabSequence: ghost stops and radio groups", () => {
  it("marks a focusable control inside aria-hidden, before [focused]", () => {
    document.body.innerHTML = `<div aria-hidden="true"><button id="b">Close</button></div><button>end</button>`;
    expect(serializeTabSequence(document.body)).toBe(
      'button "Close" [aria-hidden]\nbutton "end"',
    );
    (document.getElementById("b") as HTMLElement).focus();
    expect(serializeTabSequence(document.body)).toBe(
      'button "Close" [aria-hidden] [focused]\nbutton "end"',
    );
  });

  it("prints no ghost stop from an a11y-view tree handed in", () => {
    document.body.innerHTML = `<div aria-hidden="true"><button>Close</button></div><button>end</button>`;
    expect(serializeTabSequence(extractA11yTree(document.body))).toBe(
      'button "end"',
    );
  });

  it("stops once per radio group", () => {
    document.body.innerHTML = `<input type="radio" name="r" aria-label="a"><input type="radio" name="r" aria-label="b" checked><button>end</button>`;
    expect(serializeTabSequence(document.body)).toBe(
      'radio "b" {checked}\nbutton "end"',
    );
  });

  it("round-trips a marked line through numberTabStops", () => {
    const marked = 'button "Close" [aria-hidden] [focused]';
    expect(numberTabStops(marked)).toBe(`01. ${marked}`);
    expect(numberTabStops(marked).replace(/^\d+\.\s*/, "")).toBe(marked);
  });
});

describe("numberTabStops", () => {
  it("prefixes each line with a zero-padded NN. ordinal", () => {
    expect(numberTabStops('link "Home"\nbutton "Go"')).toBe(
      '01. link "Home"\n02. button "Go"',
    );
  });

  it("preserves a trailing [focused] marker on the numbered line", () => {
    expect(numberTabStops('link "Home"\nbutton "Go" [focused]')).toBe(
      '01. link "Home"\n02. button "Go" [focused]',
    );
  });

  it("passes the empty string and the (nothing focusable) sentinel through", () => {
    expect(numberTabStops("")).toBe("");
    expect(numberTabStops("(nothing focusable)")).toBe("(nothing focusable)");
  });

  it("keeps aligning past nine stops (width grows, never truncates)", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `button "b${i}"`);
    const out = numberTabStops(lines.join("\n")).split("\n");
    expect(out[0]).toBe('01. button "b0"');
    expect(out[8]).toBe('09. button "b8"');
    expect(out[9]).toBe('10. button "b9"');
    expect(out[99]).toBe('100. button "b99"');
  });
});

describe("focus marker (markFocus)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("marks the focused node in the tree by default", () => {
    document.body.innerHTML = `
      <main>
        <label>Email <input id="e" /></label>
        <button>Sign in</button>
      </main>`;
    document.getElementById("e")!.focus();
    const out = serializeTree(document.body);
    expect(out).toContain('textbox "Email" [focused]');
    expect(out).not.toContain('button "Sign in" [focused]');
  });

  it("keeps a focused generic, so the marker shows where focus went", () => {
    // An unnamed `<form tabindex="-1">` (or `<div tabindex="-1">`) is a
    // `generic`, which the tree leaves out by default. A page focuses one
    // after a failed submit; dropping the line would drop the marker too.
    document.body.innerHTML = `
      <main>
        <form id="f" tabindex="-1"><button>Save</button></form>
      </main>`;
    document.getElementById("f")!.focus();
    const out = serializeTree(document.body);
    expect(out).toContain("generic [focused]");
    expect(out).toContain('button "Save"');
    // Without the marker, the generic folds away as before.
    expect(serializeTree(document.body, { markFocus: false })).not.toContain(
      "generic",
    );
  });

  it("omits the marker when nothing is focused", () => {
    document.body.innerHTML = `<main><button>Go</button></main>`;
    expect(serializeTree(document.body)).not.toContain("[focused]");
  });

  it("markFocus:false produces marker-free output even with focus", () => {
    document.body.innerHTML = `<main><input aria-label="Email" id="e" /></main>`;
    document.getElementById("e")!.focus();
    expect(serializeTree(document.body, { markFocus: false })).not.toContain(
      "[focused]",
    );
  });

  it("marks only the focused node among duplicate names", () => {
    document.body.innerHTML = `
      <input aria-label="Email" id="a" />
      <input aria-label="Email" id="b" />`;
    document.getElementById("b")!.focus();
    const out = serializeTree(document.body);
    // Exactly one marker, and it's on the second textbox (document order).
    expect(out.match(/\[focused\]/g)).toHaveLength(1);
    const emailLines = out.split("\n").filter((l) => l.includes('"Email"'));
    expect(emailLines[0]).not.toContain("[focused]");
    expect(emailLines[1]).toContain("[focused]");
  });

  it("keeps the marker after the (level N) suffix on a heading", () => {
    document.body.innerHTML = `<h2 tabindex="-1" id="h">Delete account</h2>`;
    document.getElementById("h")!.focus();
    expect(serializeTree(document.body)).toContain(
      'heading "Delete account" (level 2) [focused]',
    );
  });

  it("marks a focused heading in the outline (modal orientation)", () => {
    document.body.innerHTML = `
      <h1>Dashboard</h1>
      <div role="dialog" aria-label="Confirm">
        <h2 tabindex="-1" id="h">Delete account</h2>
      </div>`;
    document.getElementById("h")!.focus();
    const out = serializeOutline(document.body);
    expect(out).toContain("h2 Delete account [focused]");
    expect(out).not.toContain("h1 Dashboard [focused]");
  });

  it("marks the focused stop in the tab sequence", () => {
    document.body.innerHTML = `<a href="#a">Home</a><button id="g">Go</button>`;
    document.getElementById("g")!.focus();
    const out = serializeTabSequence(document.body);
    expect(out).toContain('button "Go" [focused]');
    expect(out).not.toContain('link "Home" [focused]');
  });
});

describe("values (ADR-0001)", () => {
  const page = () => {
    document.body.innerHTML = `
      <main>
        <h1>Profile</h1>
        <input aria-label="Email" value="jane@x.com">
        <input type="password" aria-label="Password" value="hunter2">
        <select aria-label="Country"><option value="es" selected>Spain</option></select>
        <input aria-label="Quote" value='say "hi" '>
      </main>`;
  };

  it("prints nothing new by default — a committed snapshot stays byte-identical", () => {
    page();
    const out = serializeTree(document.body);
    expect(out).toBe(serializeTree(document.body, { values: false }));
    expect(out).not.toContain(" = ");
    expect(out).not.toContain("jane@x.com");
  });

  it("prints each field's announced value with values on", () => {
    page();
    const out = serializeTree(document.body, { values: true });
    expect(out).toContain('textbox "Email" = "jane@x.com"');
    expect(out).toContain('combobox "Country" = "Spain"'); // the label, not "es"
    expect(out).toContain('heading "Profile" (level 1)'); // no value, unchanged
  });

  it("prints a sensitive field as [redacted], never its value", () => {
    page();
    const out = serializeTree(document.body, { values: true });
    expect(out).toContain('textbox "Password" = "[redacted]"');
    expect(out).not.toContain("hunter2");
  });

  it("JSON-escapes the value, so quotes and trailing spaces stay visible", () => {
    page();
    // Whitespace collapses and trims in the model; the quotes survive, escaped.
    expect(serializeTree(document.body, { values: true })).toContain(
      'textbox "Quote" = "say \\"hi\\""',
    );
  });

  it("applies redact patterns to values as to names", () => {
    page();
    expect(
      serializeTree(document.body, { values: true, redact: [/@x\.com/] }),
    ).toContain('textbox "Email" = "jane[REDACTED]"');
  });

  it("prints a role-less editor holding text when values are on, and folds it away otherwise", () => {
    document.body.innerHTML = `<main><div contenteditable="true">just typed</div></main>`;
    expect(serializeTree(document.body)).not.toContain("generic");
    const out = serializeTree(document.body, { values: true });
    // Unnamed — its text is its value, never its name — and printed once.
    expect(out).toContain('generic = "just typed"');
    expect(out.match(/just typed/g)).toHaveLength(1);
  });

  it("adds values to the tab sequence too, and only when asked", () => {
    page();
    expect(serializeTabSequence(document.body)).not.toContain(" = ");
    expect(serializeTabSequence(document.body, { values: true })).toContain(
      'textbox "Email" = "jane@x.com"',
    );
  });
});

describe("strict mode (redactInput, ADR-0001)", () => {
  const page = () => {
    document.body.innerHTML = `
      <main>
        <h2>Draft: <span contenteditable>secret plan</span></h2>
        <input aria-label="Email" value="jane@x.com">
        <button contenteditable>typed label</button>
      </main>`;
  };

  it("extracts a DOM root in strict mode, for the tree, the outline and the tab sequence alike", () => {
    page();
    const opts = { redactInput: true, values: true };
    for (const out of [
      serializeTree(document.body, opts),
      serializeOutline(document.body, opts),
      serializeTabSequence(document.body, opts),
    ]) {
      expect(out).not.toMatch(/secret plan|jane@x\.com|typed label/);
    }
    expect(serializeTree(document.body, opts)).toContain(
      'heading "[redacted]" (level 2)',
    );
    expect(serializeTabSequence(document.body, opts)).toContain(
      'textbox "Email"\n',
    );
  });

  it("prints a strict tree it was given", () => {
    page();
    const tree = extractA11yTree(document.body, { redactInput: true });
    expect(serializeTree(tree, { redactInput: true })).toContain(
      'heading "[redacted]"',
    );
  });

  it("refuses a tree that wasn't extracted in strict mode, rather than leak its names", () => {
    page();
    const tree = extractA11yTree(document.body);
    for (const serialize of [
      serializeTree,
      serializeOutline,
      serializeTabSequence,
    ]) {
      expect(() => serialize(tree, { redactInput: true })).toThrow(
        /needs a tree extracted in strict mode/,
      );
    }
  });

  it("reads any truthy redactInput as strict mode, for a root and a tree alike", () => {
    // A plain-JS caller passing an environment variable through: the root
    // extracts strictly, as the tree branch already asked for a strict tree.
    page();
    const opts = { redactInput: "1" as unknown as boolean, values: true };
    const out = serializeTree(document.body, opts);
    expect(out).toContain('heading "[redacted]" (level 2)');
    expect(out).not.toMatch(/secret plan|jane@x\.com/);
    expect(() => serializeTree(extractA11yTree(document.body), opts)).toThrow(
      /needs a tree extracted in strict mode/,
    );
  });

  it("leaves the default unchanged", () => {
    page();
    expect(serializeTree(document.body)).toContain(
      'heading "Draft: secret plan" (level 2)',
    );
    expect(serializeTree(document.body, { redactInput: false })).toBe(
      serializeTree(document.body),
    );
  });
});

describe("what a line carries (documented contract)", () => {
  const html = `
    <input type="checkbox" checked aria-label="Subscribe">
    <input type="checkbox" aria-label="Subscribe">
    <button aria-roledescription="slide" aria-describedby="d">x</button>
    <p id="d" hidden>Hint</p>`;

  it("prints a checked and an unchecked checkbox differently", () => {
    document.body.innerHTML = html;
    const boxes = serializeTree(document.body)
      .split("\n")
      .filter((l) => l.includes("checkbox"));
    expect(boxes).toEqual([
      'checkbox "Subscribe" {checked}',
      'checkbox "Subscribe" {checked=false}',
    ]);
  });

  it("prints the description in tree and tab lines", () => {
    document.body.innerHTML = html;
    expect(serializeTree(document.body)).toContain(
      'button "x" {roledescription="slide", description="Hint"}',
    );
    expect(serializeTabSequence(document.body)).toContain(
      'button "x" {roledescription="slide", description="Hint"}',
    );
  });

  it("with states: false, prints no block at all, as before blocks existed", () => {
    document.body.innerHTML = html;
    for (const out of [
      serializeTree(document.body, { states: false }),
      serializeTabSequence(document.body, { states: false }),
    ]) {
      expect(out).toContain('button "x"');
      expect(out).not.toMatch(/[{}]|Hint|checked/);
    }
  });

  it("states: false differs from the default only by each line's block", () => {
    document.body.innerHTML = `
      <h2 aria-describedby="h">Setup</h2><p id="h" hidden>Step one</p>
      <input aria-label="Email" value="a@b.c" required aria-invalid="true">
      <a href="#" aria-current="page">Docs</a>
      <button aria-expanded="false" aria-pressed="mixed">Menu</button>`;
    (document.querySelector("button") as HTMLElement).focus();
    const options = { values: true };
    const withStates = serializeTree(document.body, options).split("\n");
    const without = serializeTree(document.body, {
      ...options,
      states: false,
    }).split("\n");
    const marker = " [focused]";
    expect(
      withStates.map((line) => {
        const focused = line.endsWith(marker);
        const bare = focused ? line.slice(0, -marker.length) : line;
        return splitStatesBlock(bare).line + (focused ? marker : "");
      }),
    ).toEqual(without);
  });

  it("puts the block after the value and the level, before [focused]", () => {
    document.body.innerHTML = `
      <h2 aria-describedby="h">Setup</h2><p id="h" hidden>Step one</p>
      <input aria-label="Email" value="a@b.c" required>`;
    (document.querySelector("input") as HTMLElement).focus();
    const tree = serializeTree(document.body, { values: true });
    expect(tree).toContain(
      'heading "Setup" (level 2) {description="Step one"}',
    );
    expect(tree).toContain('textbox "Email" = "a@b.c" {required} [focused]');
    expect(serializeTabSequence(document.body, { values: true })).toBe(
      'textbox "Email" = "a@b.c" {required} [focused]',
    );
  });

  it("reads each DOM state as the print rules say", () => {
    document.body.innerHTML = `
      <button aria-pressed="true">Bold</button>
      <button aria-expanded="true">Open</button>
      <a href="#" aria-current="true">Here</a>
      <button disabled>Off</button>
      <input aria-label="R" readonly>
      <input aria-label="S" aria-invalid="spelling">
      <input aria-label="F" aria-invalid="false" aria-required="false">
      <div role="listbox" aria-label="L">
        <div role="option" aria-selected="true">A</div>
        <div role="option" aria-selected="false">B</div>
      </div>`;
    const tree = serializeTree(document.body);
    for (const line of [
      'button "Bold" {pressed}',
      'button "Open" {expanded}',
      'link "Here" {current}',
      'button "Off" {disabled}',
      'textbox "R" {readonly}',
      'textbox "S" {invalid}',
      'option "A" {selected}',
    ]) {
      expect(tree).toContain(line);
    }
    expect(tree).toMatch(/^ *textbox "F"$/m);
    expect(tree).toMatch(/^ *option "B"$/m);
  });

  it("redacts a description with the name's patterns", () => {
    document.body.innerHTML = `
      <button aria-describedby="d">Pay</button><p id="d" hidden>Order 1234</p>`;
    expect(serializeTree(document.body, { redact: [/\d+/] })).toContain(
      'button "Pay" {description="Order [REDACTED]"}',
    );
  });

  it("prints no description that strict mode withheld at extraction", () => {
    document.body.innerHTML = `
      <input id="f" aria-label="Card" value="4111 1111">
      <button aria-describedby="f">Pay</button>`;
    expect(serializeTree(document.body)).toContain(
      'button "Pay" {description="4111 1111"}',
    );
    const strict = serializeTree(document.body, { redactInput: true });
    expect(strict).toMatch(/^ *button "Pay"$/m);
    expect(strict).not.toContain("4111");
  });

  it("keeps a generic that carries a state, such as a details summary", () => {
    document.body.innerHTML = `
      <details><summary>Shipping</summary><p>2 days</p></details>
      <details open><summary>Returns</summary><p>30 days</p></details>
      <div title="Just a tip"><button>Go</button></div>`;
    const tree = serializeTree(document.body);
    expect(tree).toContain('generic "Shipping" {expanded=false}');
    expect(tree).toContain('generic "Returns" {expanded}');
    // A generic with only a description stays folded away.
    expect(tree).not.toContain("Just a tip");
    expect(serializeTree(document.body, { states: false })).not.toContain(
      "generic",
    );
  });

  it("keeps the outline free of blocks", () => {
    document.body.innerHTML = `<h1 aria-describedby="d">Top</h1><p id="d" hidden>x</p>`;
    expect(serializeOutline(document.body)).toBe("h1 Top");
  });
});
