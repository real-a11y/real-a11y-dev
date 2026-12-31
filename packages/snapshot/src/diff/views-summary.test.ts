import { ROLE_FILTER_GROUPS } from "@real-a11y-dev/core";
import { describe, expect, it } from "vitest";

import { diffViews, stripTabIndex } from "./views-diff.js";
import {
  summarizeViews,
  VIEW_CHANGE_ORDER,
  type RawViews,
  type ViewChange,
} from "./views-summary.js";

/** Run raw view texts through the same normalization page-diff uses, then
 * summarize — the tests exercise the whole path a real diff takes. (diffViews
 * strips the focus marker itself, so the normalize args match pageViews.) */
function summarize(
  base: Partial<RawViews>,
  pr: Partial<RawViews>,
  ignore?: (line: string) => boolean,
  values?: { base?: boolean; pr?: boolean },
): ViewChange[] {
  const b: RawViews = { tree: "", outline: "", tabs: "", ...base };
  const p: RawViews = { tree: "", outline: "", tabs: "", ...pr };
  const views = {
    tree: diffViews(b.tree, p.tree, undefined, ignore),
    outline: diffViews(b.outline, p.outline, undefined, ignore),
    tabs: diffViews(b.tabs, p.tabs, stripTabIndex, ignore),
  };
  return summarizeViews({ views, base: b, pr: p, ignore, values });
}

const messages = (changes: ViewChange[]) => changes.map((c) => c.message);
const kinds = (changes: ViewChange[]) => changes.map((c) => c.kind);

describe("summarizeViews", () => {
  // The landmark set is imported from core — if the group ever changes there,
  // the summary semantics change with it; this pin makes that an explicit
  // decision instead of silent drift.
  it("pins the landmark role set", () => {
    expect([...(ROLE_FILTER_GROUPS["landmark"] ?? [])].sort()).toEqual([
      "banner",
      "complementary",
      "contentinfo",
      "form",
      "main",
      "navigation",
      "region",
      "search",
    ]);
  });

  describe("sentinels", () => {
    it("page losing all focusability is a headline plus the removals", () => {
      const changes = summarize(
        { tabs: '01. link "Home"\n02. button "Go"' },
        { tabs: "(nothing focusable)" },
      );
      expect(changes[0]).toMatchObject({
        kind: "tabs-emptied",
        message:
          "Nothing on this page is keyboard-focusable any more (was 2 tab stops)",
        count: 2,
      });
      expect(
        kinds(changes).filter((k) => k === "focus-stop-removed"),
      ).toHaveLength(2);
    });

    it("gaining the first stop drops the removed-side sentinel silently", () => {
      const changes = summarize(
        { tabs: "(nothing focusable)" },
        { tabs: '01. link "Home"' },
      );
      expect(kinds(changes)).toEqual(["focus-stop-added"]);
    });

    it("page losing all headings is a headline", () => {
      const changes = summarize(
        { outline: "h1 A\nh2 B" },
        { outline: "(no headings)" },
      );
      expect(changes[0]).toMatchObject({
        kind: "headings-emptied",
        message: "This page no longer has any headings (was 2)",
      });
      expect(
        kinds(changes).filter((k) => k === "heading-removed"),
      ).toHaveLength(2);
    });
  });

  describe("headings (outline-authoritative)", () => {
    it("pairs a level change and consumes the tree lines", () => {
      const changes = summarize(
        {
          outline: "h2 Setup",
          tree: 'main\n  heading "Setup" (level 2)',
        },
        {
          outline: "h3 Setup",
          tree: 'main\n  heading "Setup" (level 3)',
        },
      );
      expect(changes).toEqual([
        {
          kind: "heading-level-changed",
          view: "outline",
          message: 'Heading level changed: "Setup" h2 → h3',
          name: "Setup",
          from: "h2",
          to: "h3",
        },
      ]);
    });

    it("level pairing is count-aware for duplicate names", () => {
      const changes = summarize(
        { outline: "h2 A\nh2 A" },
        { outline: "h3 A\nh3 A" },
      );
      expect(changes).toEqual([
        expect.objectContaining({
          kind: "heading-level-changed",
          message: 'Heading level changed: "A" h2 → h3 (×2)',
          count: 2,
        }),
      ]);
    });

    it("pairs by sorted level when one name moved through levels", () => {
      // h2+h3 → h3+h4: the h3 cancels in the multiset; what changed is 2→4.
      const changes = summarize(
        { outline: "h2 Intro\nh3 Intro" },
        { outline: "h3 Intro\nh4 Intro" },
      );
      expect(messages(changes)).toEqual([
        'Heading level changed: "Intro" h2 → h4',
      ]);
    });

    it("an unnamed heading level change reads as (unnamed heading)", () => {
      // An unnamed heading serializes as `h2 ` and trims to `h2`.
      const changes = summarize({ outline: "h2" }, { outline: "h3" });
      expect(messages(changes)).toEqual([
        "Heading level changed: (unnamed heading) h2 → h3",
      ]);
    });

    it("pairs a rename only when it is 1:1 within a level", () => {
      expect(
        summarize({ outline: "h2 Setup" }, { outline: "h2 Set up" }),
      ).toEqual([
        {
          kind: "heading-renamed",
          view: "outline",
          message: 'Heading renamed (h2): "Setup" → "Set up"',
          from: "Setup",
          to: "Set up",
        },
      ]);
    });

    it("refuses ambiguous rename pairing (2 removed, 1 added)", () => {
      const changes = summarize({ outline: "h2 A\nh2 B" }, { outline: "h2 C" });
      expect(kinds(changes).sort()).toEqual([
        "heading-added",
        "heading-removed",
        "heading-removed",
      ]);
    });

    it("rename + relevel in one edit degrades to add/remove, never guesses", () => {
      const changes = summarize(
        { outline: "h2 Setup" },
        { outline: "h3 Set-up guide" },
      );
      expect(kinds(changes).sort()).toEqual([
        "heading-added",
        "heading-removed",
      ]);
      expect(messages(changes).sort()).toEqual([
        'Heading added: h3 "Set-up guide"',
        'Heading removed: h2 "Setup"',
      ]);
    });

    it("handles levels outside 1-6 (aria-level)", () => {
      const changes = summarize({ outline: "" }, { outline: "h7 Deep" });
      expect(messages(changes)).toEqual(['Heading added: h7 "Deep"']);
    });

    it("detects a pure heading reorder (invisible to the multiset diff)", () => {
      const changes = summarize(
        { outline: "h1 A\nh2 B\nh2 C" },
        { outline: "h1 A\nh2 C\nh2 B" },
      );
      expect(changes).toEqual([
        {
          kind: "heading-order-changed",
          view: "outline",
          message: "Heading order changed (same headings, different order)",
        },
      ]);
    });

    it("does not report reorder when the outline also changed", () => {
      const changes = summarize(
        { outline: "h1 A\nh2 B" },
        { outline: "h2 B\nh1 D" },
      );
      expect(kinds(changes)).not.toContain("heading-order-changed");
    });
  });

  describe("landmarks", () => {
    it("reports additions with the accessible name", () => {
      expect(summarize({}, { tree: 'navigation "Footer"' })).toEqual([
        {
          kind: "landmark-added",
          view: "tree",
          message: 'New landmark: navigation "Footer"',
          role: "navigation",
          name: "Footer",
        },
      ]);
    });

    it("an unnamed landmark reads as (unnamed)", () => {
      expect(messages(summarize({}, { tree: "banner" }))).toEqual([
        "New landmark: banner (unnamed)",
      ]);
    });

    it("removing main carries the consequence clause", () => {
      expect(messages(summarize({ tree: "main" }, {}))).toEqual([
        'Landmark removed: main — skip-to-content and "jump to main" navigation may break',
      ]);
    });

    it("pairs a 1:1 rename", () => {
      const changes = summarize(
        { tree: 'navigation "Site"' },
        { tree: 'navigation "Primary"' },
      );
      expect(changes).toEqual([
        {
          kind: "landmark-renamed",
          view: "tree",
          message: 'Landmark renamed: navigation "Site" → "Primary"',
          role: "navigation",
          from: "Site",
          to: "Primary",
        },
      ]);
    });

    it("refuses ambiguous landmark rename (2 removed, 1 added)", () => {
      const changes = summarize(
        { tree: 'navigation "A"\nnavigation "B"' },
        { tree: 'navigation "C"' },
      );
      expect(kinds(changes).sort()).toEqual([
        "landmark-added",
        "landmark-removed",
        "landmark-removed",
      ]);
    });

    it("refuses a landmark rename when one side's line repeats", () => {
      const changes = summarize(
        { tree: 'navigation "A"\nnavigation "A"' },
        { tree: 'navigation "B"' },
      );
      expect(changes).toEqual([
        expect.objectContaining({
          kind: "landmark-removed",
          message: 'Landmark removed: navigation "A" (×2)',
          count: 2,
        }),
        expect.objectContaining({
          kind: "landmark-added",
          message: 'New landmark: navigation "B"',
        }),
      ]);
    });

    it("pairs only landmark roles in the tree stage", () => {
      const changes = summarize(
        { tree: 'main\n  menuitem "Old"' },
        { tree: 'main\n  menuitem "New"' },
      );
      expect(kinds(changes).sort()).toEqual([
        "interactive-added",
        "interactive-removed",
      ]);
    });
  });

  describe("tab stops", () => {
    it("an added stop carries its position from the raw PR counter", () => {
      const changes = summarize(
        { tabs: '01. link "Home"\n02. link "Docs"' },
        { tabs: '01. link "Home"\n02. link "New"\n03. link "Docs"' },
      );
      expect(changes).toEqual([
        {
          kind: "focus-stop-added",
          view: "tabs",
          message: 'Keyboard tab stop added: link "New" (now stop 2 of 3)',
          role: "link",
          name: "New",
          position: 2,
          of: 3,
        },
      ]);
    });

    it("a removed stop still in the PR tree warns it lost focusability", () => {
      const tree = 'main\n  link "Home"\n  button "Close"';
      const changes = summarize(
        { tabs: '01. link "Home"\n02. button "Close"', tree },
        { tabs: '01. link "Home"', tree },
      );
      expect(messages(changes)).toEqual([
        'Keyboard tab stop removed: button "Close" (was stop 2 of 2)' +
          " — still on the page but no longer keyboard-focusable (check this is intentional)",
      ]);
    });

    it("a removed stop gone from the PR tree reads as removed element", () => {
      const changes = summarize(
        {
          tabs: '01. link "Home"\n02. button "Close"',
          tree: 'main\n  link "Home"\n  button "Close"',
        },
        { tabs: '01. link "Home"', tree: 'main\n  link "Home"' },
      );
      expect(messages(changes)).toEqual([
        'Keyboard tab stop removed: button "Close" (was stop 2 of 2)' +
          " (element removed from the page)",
      ]);
    });

    it("omits the position and coalesces when duplicates are ambiguous", () => {
      const changes = summarize(
        { tabs: '01. link "Home"' },
        { tabs: '01. link "Home"\n02. link "More"\n03. link "More"' },
      );
      expect(changes).toEqual([
        expect.objectContaining({
          kind: "focus-stop-added",
          message: 'Keyboard tab stop added: link "More" (×2)',
          count: 2,
        }),
      ]);
      expect(changes[0].position).toBeUndefined();
    });

    it("pairs a 1:1 rename on the same role", () => {
      const changes = summarize(
        { tabs: '01. button "Send"' },
        { tabs: '01. button "Submit"' },
      );
      expect(changes).toEqual([
        {
          kind: "focus-stop-renamed",
          view: "tabs",
          message: 'Tab stop renamed: button "Send" → "Submit"',
          role: "button",
          from: "Send",
          to: "Submit",
        },
      ]);
    });

    it("refuses a tab-stop rename when one side's line repeats", () => {
      const changes = summarize(
        { tabs: '01. button "Send"\n02. button "Send"' },
        { tabs: '01. button "Submit"' },
      );
      expect(kinds(changes).sort()).toEqual([
        "focus-stop-added",
        "focus-stop-removed",
      ]);
    });

    it("refuses a tab-stop rename when either side is unnamed", () => {
      for (const [base, pr] of [
        ["01. button", '01. button "Submit"'],
        ['01. button "Send"', "01. button"],
      ]) {
        expect(kinds(summarize({ tabs: base }, { tabs: pr })).sort()).toEqual([
          "focus-stop-added",
          "focus-stop-removed",
        ]);
      }
    });

    it("parses 3-digit positions past stop 99", () => {
      const base = Array.from(
        { length: 100 },
        (_, i) => `${String(i + 1).padStart(2, "0")}. link "L${i + 1}"`,
      ).join("\n");
      const changes = summarize(
        { tabs: base },
        { tabs: `${base}\n101. link "Tail"` },
      );
      expect(messages(changes)).toEqual([
        'Keyboard tab stop added: link "Tail" (now stop 101 of 101)',
      ]);
    });

    it("a focusable generic (tabindex div) reads with no accessible name", () => {
      const changes = summarize({}, { tabs: "01. generic" });
      expect(messages(changes)).toEqual([
        "Keyboard tab stop added: generic (no accessible name) (now stop 1 of 1)",
      ]);
    });

    it("detects a pure reorder — today's total blind spot", () => {
      const changes = summarize(
        { tabs: '01. link "A"\n02. link "B"\n03. link "C"' },
        { tabs: '01. link "B"\n02. link "A"\n03. link "C"' },
      );
      expect(changes).toEqual([
        {
          kind: "tab-order-reordered",
          view: "tabs",
          message: "Keyboard tab order changed: 1 stop moved (same 3 stops)",
          count: 1,
          of: 3,
        },
      ]);
    });

    it("does not report reorder when stops also changed", () => {
      const changes = summarize(
        { tabs: '01. link "A"\n02. link "B"' },
        { tabs: '01. link "B"\n02. link "A"\n03. link "C"' },
      );
      expect(kinds(changes)).toEqual(["focus-stop-added"]);
    });

    it("N identical removed stops coalesce to ONE statement (no tree leak)", () => {
      // Two duplicate focusable stops removed: the tabs statement must consume
      // BOTH matching tree lines, or the leftover re-reports as interactive.
      const changes = summarize(
        {
          tree: 'main\n  link "Home"\n  link "Details"\n  link "Details"',
          tabs: '01. link "Home"\n02. link "Details"\n03. link "Details"',
        },
        { tree: 'main\n  link "Home"', tabs: '01. link "Home"' },
      );
      expect(changes).toEqual([
        expect.objectContaining({
          kind: "focus-stop-removed",
          message:
            'Keyboard tab stop removed: link "Details" (element removed from the page) (×2)',
          count: 2,
        }),
      ]);
      expect(kinds(changes)).not.toContain("interactive-removed");
    });

    it("position stays ≤ total when --ignore-view-line drops an earlier stop", () => {
      // "5 mins ago" is ignored, so "Home" is effectively the only stop — its
      // position must be 1 of 1, never the raw counter's 2 (of 1).
      const ignore = (line: string) => /mins ago/.test(line);
      const changes = summarize(
        {
          tabs: '01. link "5 mins ago"\n02. link "Home"',
          tree: 'main\n  link "5 mins ago"\n  link "Home"',
        },
        { tabs: '01. link "5 mins ago"', tree: 'main\n  link "5 mins ago"' },
        ignore,
      );
      expect(changes).toEqual([
        expect.objectContaining({
          kind: "focus-stop-removed",
          message:
            'Keyboard tab stop removed: link "Home" (was stop 1 of 1) (element removed from the page)',
          position: 1,
          of: 1,
        }),
      ]);
    });
  });

  describe("focus (markFocus [focused] marker)", () => {
    it("a pure focus move is ONE focus-changed statement, no add/remove churn", () => {
      const changes = summarize(
        { tree: 'main\n  button "A" [focused]\n  button "B"' },
        { tree: 'main\n  button "A"\n  button "B" [focused]' },
      );
      // The buttons are unchanged once the marker is stripped — the only signal
      // is that focus moved. No phantom interactive-added/removed.
      expect(kinds(changes)).toEqual(["focus-changed"]);
      expect(messages(changes)).toEqual([
        'Focused element changed: button "A" → button "B"',
      ]);
    });

    it("reports focus appearing (nothing → element)", () => {
      const changes = summarize(
        { tree: 'main\n  textbox "Email"' },
        { tree: 'main\n  textbox "Email" [focused]' },
      );
      expect(kinds(changes)).toEqual(["focus-changed"]);
      expect(changes[0]).toMatchObject({
        kind: "focus-changed",
        message:
          'Focus now starts on textbox "Email" (nothing was focused before)',
        to: 'textbox "Email"',
      });
      expect(changes[0].from).toBeUndefined();
    });

    it("reports focus vanishing (element → nothing)", () => {
      const changes = summarize(
        { tree: 'main\n  textbox "Email" [focused]' },
        { tree: 'main\n  textbox "Email"' },
      );
      expect(changes[0]).toMatchObject({
        kind: "focus-changed",
        message: 'Focus no longer starts anywhere (was textbox "Email")',
        from: 'textbox "Email"',
      });
      expect(changes[0].to).toBeUndefined();
    });

    it("says nothing when the same element stays focused", () => {
      const changes = summarize(
        { tree: 'main\n  textbox "Email" [focused]\n  button "Go"' },
        { tree: 'main\n  textbox "Email" [focused]\n  button "Go"' },
      );
      expect(changes).toEqual([]);
    });

    it("ignores the marker in the tab view too (no focus-stop churn)", () => {
      const changes = summarize(
        {
          tree: 'link "Home" [focused]\nbutton "Go"',
          tabs: '01. link "Home" [focused]\n02. button "Go"',
        },
        {
          tree: 'link "Home"\nbutton "Go" [focused]',
          tabs: '01. link "Home"\n02. button "Go" [focused]',
        },
      );
      expect(kinds(changes)).toEqual(["focus-changed"]);
    });

    it("composes with a real structural change (focus moved onto a new element)", () => {
      const changes = summarize(
        { tree: 'main\n  button "A" [focused]' },
        { tree: 'main\n  button "A"\n  button "New" [focused]' },
      );
      expect(kinds(changes).sort()).toEqual(
        ["focus-changed", "interactive-added"].sort(),
      );
    });

    it("honors --ignore-view-line despite the marker (no phantom on an ignored, focus-only change)", () => {
      // End-anchored ignore matches the UNMARKED line; a focus move onto that
      // line must not resurface it — the marker is stripped before the ignore
      // test, so both sides drop symmetrically and focus is suppressed too.
      const ignore = (l: string) => /^searchbox "Search"$/.test(l);
      const changes = summarize(
        { tree: 'main\n  searchbox "Search"' },
        { tree: 'main\n  searchbox "Search" [focused]' },
        ignore,
      );
      expect(changes).toEqual([]);
    });

    it("does not emit a nonsensical heading statement when a heading name ends in the marker text", () => {
      // Pathological: a heading whose accessible name is literally
      // "Draft [focused]" collides with the stripped marker on the unquoted
      // outline line. The equal-level / same-name guards keep it from producing
      // a phantom "h2 -> h2" level change or an "X -> X" rename.
      const changes = summarize(
        {
          tree: 'heading "Draft [focused]" (level 2)',
          outline: "h2 Draft [focused]",
        },
        {
          tree: 'heading "Draft [focused]" (level 2) [focused]',
          outline: "h2 Draft [focused] [focused]",
        },
      );
      expect(kinds(changes)).toContain("focus-changed");
      expect(kinds(changes)).not.toContain("heading-level-changed");
      expect(kinds(changes)).not.toContain("heading-renamed");
      // The tree cancels cleanly (quote-shielded), so focus is reported right.
      expect(messages(changes)).toContain(
        'Focus now starts on heading "Draft [focused]" (level 2) (nothing was focused before)',
      );
    });
  });

  describe("cross-view dedup", () => {
    it("one new focusable element yields ONE statement (tabs wins)", () => {
      const changes = summarize(
        { tree: "main", tabs: "(nothing focusable)" },
        { tree: 'main\n  link "New"', tabs: '01. link "New"' },
      );
      expect(kinds(changes)).toEqual(["focus-stop-added"]);
    });

    it("a heading change consumes its tree lines (no rollup)", () => {
      const changes = summarize(
        { outline: "h2 A", tree: 'heading "A" (level 2)' },
        { outline: "h3 A", tree: 'heading "A" (level 3)' },
      );
      expect(kinds(changes)).toEqual(["heading-level-changed"]);
    });

    it("a level suffix on a non-heading role never becomes a heading kind", () => {
      // <h2 role="tab"> serializes as `tab "x" (level 2)` in the tree and is
      // absent from the outline.
      const changes = summarize({ tree: 'tab "x" (level 2)' }, {});
      expect(changes).toEqual([
        expect.objectContaining({
          kind: "interactive-removed",
          message: 'Interactive element removed: tab "x"',
          role: "tab",
        }),
      ]);
    });

    it("a non-interactive role with a level suffix rides to the rollup", () => {
      const changes = summarize({ tree: 'cell "x" (level 2)' }, {});
      expect(kinds(changes)).toEqual(["other"]);
    });
  });

  describe("interactive elements outside the tab order", () => {
    it("reports composite-widget children the tabs view can't see", () => {
      const changes = summarize({}, { tree: 'menuitem "Export as PDF"' });
      expect(messages(changes)).toEqual([
        'Interactive element added: menuitem "Export as PDF"',
      ]);
    });
  });

  describe("states blocks ({…})", () => {
    it("a tab stop whose states changed is ONE statement, its tree line consumed", () => {
      const changes = summarize(
        {
          tree: 'form "Sign up"\n  checkbox "Subscribe" {checked=false}',
          tabs: '01. checkbox "Subscribe" {checked=false}',
        },
        {
          tree: 'form "Sign up"\n  checkbox "Subscribe" {checked}',
          tabs: '01. checkbox "Subscribe" {checked}',
        },
      );
      expect(changes).toEqual([
        {
          kind: "state-changed",
          view: "tabs",
          message:
            'States changed: checkbox "Subscribe": checked=false → checked',
          role: "checkbox",
          name: "Subscribe",
          from: "checked=false",
          to: "checked",
        },
      ]);
    });

    it("pairs a tree-only element, and reads a missing block as (none)", () => {
      const changes = summarize(
        { tree: 'listbox "Country"\n  option "Spain"' },
        { tree: 'listbox "Country"\n  option "Spain" {selected}' },
      );
      expect(changes).toEqual([
        {
          kind: "state-changed",
          view: "tree",
          message: 'States changed: option "Spain": (none) → selected',
          role: "option",
          name: "Spain",
          from: "",
          to: "selected",
        },
      ]);
    });

    it("an old baseline against text that prints blocks reads as state changes, not churn", () => {
      const changes = summarize(
        {
          tree: 'checkbox "Subscribe"\nbutton "Menu"',
          tabs: '01. checkbox "Subscribe"\n02. button "Menu"',
        },
        {
          tree: 'checkbox "Subscribe" {checked}\nbutton "Menu" {expanded=false, haspopup=menu}',
          tabs: '01. checkbox "Subscribe" {checked}\n02. button "Menu" {expanded=false, haspopup=menu}',
        },
      );
      expect(kinds(changes)).toEqual(["state-changed", "state-changed"]);
      expect(messages(changes)).toEqual([
        'States changed: button "Menu": (none) → expanded=false, haspopup=menu',
        'States changed: checkbox "Subscribe": (none) → checked',
      ]);
    });

    it("finds the stop's tree line under a level suffix the tabs view lacks", () => {
      const changes = summarize(
        {
          tree: 'tree "Files"\n  treeitem "Docs" (level 2) {expanded=false}',
          tabs: '01. treeitem "Docs" {expanded=false}',
        },
        {
          tree: 'tree "Files"\n  treeitem "Docs" (level 2) {expanded}',
          tabs: '01. treeitem "Docs" {expanded}',
        },
      );
      expect(kinds(changes)).toEqual(["state-changed"]);
      expect(changes[0]).toMatchObject({ view: "tabs", to: "expanded" });
    });

    it("coalesces identical changes to one statement (×N)", () => {
      const changes = summarize(
        { tree: 'checkbox "A"\ncheckbox "A"' },
        { tree: 'checkbox "A" {disabled}\ncheckbox "A" {disabled}' },
      );
      expect(changes).toEqual([
        expect.objectContaining({
          kind: "state-changed",
          message: 'States changed: checkbox "A": (none) → disabled (×2)',
          count: 2,
        }),
      ]);
    });

    it("a rename that also changed states reports both, with the block kept out of the names", () => {
      const changes = summarize(
        { tabs: '01. checkbox "Subscribe" {checked=false}' },
        { tabs: '01. checkbox "Newsletter" {checked}' },
      );
      expect(messages(changes)).toEqual([
        'Tab stop renamed: checkbox "Subscribe" → "Newsletter"',
        'States changed: checkbox "Newsletter": checked=false → checked',
      ]);
      // The state change is the tab stop's, so it is about the tab view.
      expect(changes.map((c) => c.view)).toEqual(["tabs", "tabs"]);
    });

    it("same-name stops that changed differently are one statement, not lost focusability", () => {
      const changes = summarize(
        {
          tree: 'checkbox "A" {checked}\ncheckbox "A" {checked=false}',
          tabs: '01. checkbox "A" {checked}\n02. checkbox "A" {checked=false}',
        },
        {
          tree: 'checkbox "A" {checked=mixed}\ncheckbox "A" {checked=mixed}',
          tabs: '01. checkbox "A" {checked=mixed}\n02. checkbox "A" {checked=mixed}',
        },
      );
      expect(changes).toEqual([
        {
          kind: "state-changed",
          view: "tabs",
          message:
            'States changed: checkbox "A": checked=false; checked → checked=mixed (×2)',
          role: "checkbox",
          name: "A",
          count: 2,
        },
      ]);
    });

    it("consumes the stop's tree line even when its block differs from the tab line's", () => {
      const changes = summarize(
        {
          tree: 'checkbox "A" {checked=false, description="x"}',
          tabs: '01. checkbox "A" {checked=false}',
        },
        {
          tree: 'checkbox "A" {checked, description="x"}',
          tabs: '01. checkbox "A" {checked}',
        },
      );
      expect(kinds(changes)).toEqual(["state-changed"]);
    });

    it("a focused element whose states changed did not move focus", () => {
      const changes = summarize(
        { tree: 'button "Menu" {expanded=false} [focused]' },
        { tree: 'button "Menu" {expanded} [focused]' },
      );
      expect(kinds(changes)).toEqual(["state-changed"]);
    });

    it("same-name elements that only traded states did not move, and say which states changed", () => {
      const changes = summarize(
        {
          tree: 'list\n  checkbox "A" {checked=false}\n  checkbox "A" {checked}',
          tabs: 'checkbox "A" {checked=false}\ncheckbox "A" {checked}',
        },
        {
          tree: 'list\n  checkbox "A" {checked}\n  checkbox "A" {checked=false}',
          tabs: 'checkbox "A" {checked}\ncheckbox "A" {checked=false}',
        },
      );
      expect(messages(changes)).toEqual([
        'States changed: checkbox "A": checked → checked=false',
        'States changed: checkbox "A": checked=false → checked',
      ]);
    });

    it("leaves a tree whose order changed to the other stages, not to state swaps", () => {
      const changes = summarize(
        { tree: 'link "A" {current=page}\nlink "B"' },
        { tree: 'link "B"\nlink "A"' },
      );
      // Same lines would pair by multiset; here one block changed AND the
      // order did, so the swap pass stays out and the pairing reports it.
      expect(kinds(changes)).toEqual(["state-changed"]);
    });

    it("a stop that moved still reads as a reorder when its block came along", () => {
      const changes = summarize(
        { tabs: 'link "A" {current=page}\nlink "B"' },
        { tabs: 'link "B"\nlink "A" {current=page}' },
      );
      expect(kinds(changes)).toEqual(["tab-order-reordered"]);
    });

    it("a heading level change that also changed its block reports both", () => {
      const changes = summarize(
        {
          tree: 'heading "A" (level 2) {description="x"}',
          outline: "h2 A",
        },
        {
          tree: 'heading "A" (level 3) {description="y"}',
          outline: "h3 A",
        },
      );
      expect(messages(changes)).toEqual([
        'Heading level changed: "A" h2 → h3',
        'States changed: heading "A" (level 3): description="x" → description="y"',
      ]);
    });

    it("a tab stop renamed with a new block reports both", () => {
      const changes = summarize(
        {
          tree: 'button "Save" {pressed=false}',
          tabs: 'button "Save" {pressed=false}',
        },
        {
          tree: 'button "Save draft" {pressed}',
          tabs: 'button "Save draft" {pressed}',
        },
      );
      expect(messages(changes)).toEqual([
        'Tab stop renamed: button "Save" → "Save draft"',
        'States changed: button "Save draft": pressed=false → pressed',
      ]);
    });

    it("a landmark renamed with a new block reports both", () => {
      const changes = summarize(
        { tree: 'navigation "Main" {description="x"}' },
        { tree: 'navigation "Primary" {description="y"}' },
      );
      expect(kinds(changes).sort()).toEqual([
        "landmark-renamed",
        "state-changed",
      ]);
    });

    it("lines that differ only in their block add up to one statement", () => {
      const changes = summarize(
        { tree: "main" },
        {
          tree: [
            "main",
            'navigation "Main" {description="x"}',
            'navigation "Main"',
            'checkbox "Select row" {checked}',
            'checkbox "Select row" {checked=false}',
            'checkbox "Select row" {checked=false}',
          ].join("\n"),
        },
      );
      expect(messages(changes)).toEqual([
        'New landmark: navigation "Main" (×2)',
        'Interactive element added: checkbox "Select row" (×3)',
      ]);
    });

    it("names the element by role, name and level, and an unnamed non-control as (unnamed)", () => {
      const changes = summarize(
        { tree: 'treeitem "Docs" (level 2) {expanded=false}\nrow' },
        { tree: 'treeitem "Docs" (level 2) {expanded}\nrow {selected}' },
      );
      expect(messages(changes)).toEqual([
        "States changed: row (unnamed): (none) → selected",
        'States changed: treeitem "Docs" (level 2): expanded=false → expanded',
      ]);
    });

    it("removed repeated headings take all their tree lines, not one", () => {
      const changes = summarize(
        {
          tree: 'heading "A" (level 2)\nheading "A" (level 2)\nheading "A" (level 2)',
          outline: "h2 A\nh2 A\nh2 A",
        },
        { tree: "", outline: "" },
      );
      expect(kinds(changes)).not.toContain("other");
    });

    it("a heading level change consumes its tree line whatever its block", () => {
      const changes = summarize(
        {
          tree: 'heading "A" (level 2) {description="x"}',
          outline: "h2 A",
        },
        {
          tree: 'heading "A" (level 3) {description="x"}',
          outline: "h3 A",
        },
      );
      expect(kinds(changes)).toEqual(["heading-level-changed"]);
    });

    it("refuses an ambiguous pairing (2 removed, 1 added)", () => {
      const changes = summarize(
        { tree: 'checkbox "A" {checked}\ncheckbox "A" {checked=false}' },
        { tree: 'checkbox "A" {checked=mixed}' },
      );
      expect(kinds(changes)).not.toContain("state-changed");
      expect(kinds(changes)).toContain("interactive-removed");
      expect(kinds(changes)).toContain("interactive-added");
    });
  });

  describe("live regions", () => {
    // The tree text as both producers print it: a region's own line carries a
    // quoted string only when its text sits on it (Chromium promotes a leaf's
    // text; the DOM producer prints the same), so `log` or an `alert` holding
    // a list prints bare, with its content on child lines.
    const page = (extra: string) =>
      `main\n  heading "Order" (level 1)\n  button "Place order"${extra}`;

    it("names a status message that appears, with its text", () => {
      const changes = summarize(
        { tree: page("") },
        { tree: page('\n  status "Order placed."') },
      );
      expect(changes).toEqual([
        {
          kind: "live-region-added",
          view: "tree",
          message: 'Status message added: "Order placed."',
          role: "status",
          text: "Order placed.",
        },
      ]);
    });

    it("names each live role in its own words", () => {
      const changes = summarize(
        { tree: page("") },
        {
          tree: page(
            '\n  alert "Payment failed."\n  log\n  timer "1:00"\n  marquee "Sale"',
          ),
        },
      );
      expect(messages(changes)).toEqual([
        'Alert added: "Payment failed."',
        "Log added: (no text on its line)",
        'Marquee added: "Sale"',
        'Timer added: "1:00"',
      ]);
      expect(changes.find((c) => c.role === "log")).not.toHaveProperty("text");
    });

    it("names a message that goes away", () => {
      const changes = summarize(
        { tree: page('\n  status "Order placed."') },
        { tree: page("") },
      );
      expect(changes).toEqual([
        {
          kind: "live-region-removed",
          view: "tree",
          message: 'Status message removed: "Order placed."',
          role: "status",
          text: "Order placed.",
        },
      ]);
    });

    it("pairs a region whose text changed, when it is the only one of its role that did", () => {
      const changes = summarize(
        { tree: page("\n  status") },
        { tree: page('\n  status "Order placed."') },
      );
      expect(changes).toEqual([
        {
          kind: "live-region-changed",
          view: "tree",
          message:
            'Status message changed: (no text on its line) → "Order placed."',
          role: "status",
          from: "",
          to: "Order placed.",
        },
      ]);
    });

    it("does not guess which of several regions became which", () => {
      const changes = summarize(
        { tree: page('\n  status "Saving…"\n  status "Draft"') },
        { tree: page('\n  status "Saved."\n  status "Published"') },
      );
      expect(kinds(changes)).toEqual([
        "live-region-removed",
        "live-region-removed",
        "live-region-added",
        "live-region-added",
      ]);
    });

    it("coalesces identical regions with a count", () => {
      const changes = summarize(
        { tree: page("") },
        { tree: page('\n  alert "Required"\n  alert "Required"') },
      );
      expect(changes).toEqual([
        {
          kind: "live-region-added",
          view: "tree",
          message: 'Alert added: "Required" (×2)',
          role: "alert",
          text: "Required",
          count: 2,
        },
      ]);
    });

    it("leaves content inside a region to the rollup, which still counts it", () => {
      // A multiset line carries no position, so a paragraph can't be pinned
      // to the log it joined without guessing.
      const changes = summarize(
        { tree: 'log\n  paragraph "Hi"' },
        { tree: 'log\n  paragraph "Hi"\n  paragraph "Hello there"' },
      );
      expect(kinds(changes)).toEqual(["other"]);
    });

    it("leaves alertdialog and plain generics alone", () => {
      const changes = summarize(
        { tree: "main" },
        { tree: 'main\n  alertdialog "Delete?"\n  generic "Saved"' },
      );
      expect(kinds(changes)).toEqual(["other"]);
    });

    const bothValues = { base: true, pr: true };

    it("reads a region's text without the value a values-mode line prints", () => {
      const changes = summarize(
        { tree: "main" },
        { tree: 'main\n  status "Total" = "3"' },
        undefined,
        bothValues,
      );
      expect(changes).toEqual([
        {
          kind: "live-region-added",
          view: "tree",
          message: 'Status message added: "Total"',
          role: "status",
          text: "Total",
        },
      ]);
    });

    it('keeps a trailing ` = "…"` as text on a side captured without values', () => {
      // Names are not escaped, so without values it can only be the text.
      const changes = summarize(
        { tree: 'status "Formula: "total" = "4"' },
        { tree: 'status "Formula: "total" = "5"' },
      );
      expect(changes).toEqual([
        {
          kind: "live-region-changed",
          view: "tree",
          message:
            'Status message changed: "Formula: "total" = "4" → "Formula: "total" = "5"',
          role: "status",
          from: 'Formula: "total" = "4',
          to: 'Formula: "total" = "5',
        },
      ]);
    });

    it("leaves a region whose value alone changed to the rollup", () => {
      // Not a message that went away and came back.
      for (const [before, after] of [
        ['status = "1"', 'status = "2"'],
        ['status "Total" = "1"', 'status "Total" = "2"'],
      ]) {
        const changes = summarize(
          { tree: before },
          { tree: after },
          undefined,
          bothValues,
        );
        expect(kinds(changes)).toEqual(["other"]);
        expect(changes[0]).toMatchObject({ added: 1, removed: 1 });
      }
    });

    it("leaves a value-only change to the rollup when another region of the role appears", () => {
      const changes = summarize(
        { tree: 'main\n  log "Chat" = "Draft"' },
        { tree: 'main\n  log "Chat" = "Sent"\n  log "Activity"' },
        undefined,
        bothValues,
      );
      expect(kinds(changes)).toEqual(["live-region-added", "other"]);
      expect(changes[0]).toMatchObject({ text: "Activity" });
      expect(changes[1]).toMatchObject({ added: 1, removed: 1 });
    });

    it("reports a state change that came with the text change", () => {
      const changes = summarize(
        { tree: 'status "Saving…" {busy}' },
        { tree: 'status "Saved."' },
      );
      expect(kinds(changes)).toEqual(["live-region-changed", "state-changed"]);
    });

    it("reports a state-only change on a region as a state change", () => {
      const changes = summarize(
        { tree: 'status "Saved" {busy}' },
        { tree: 'status "Saved"' },
      );
      expect(kinds(changes)).toEqual(["state-changed"]);
    });
  });

  describe("line grammar hazards", () => {
    it("parses names with embedded unescaped quotes", () => {
      const changes = summarize({}, { tabs: '01. link "say "hi""' });
      expect(changes[0]).toMatchObject({
        role: "link",
        name: 'say "hi"',
      });
    });

    it("a literal (level N) inside a quoted name is not a level suffix", () => {
      const changes = summarize({}, { tree: 'paragraph "see (level 2)"' });
      expect(kinds(changes)).toEqual(["other"]);
      expect(changes[0].message).toContain("paragraph ×1");
    });

    it("the volatile timestamp line is dropped by the ignore predicate", () => {
      const ignore = (line: string) => /^time "/.test(line);
      const changes = summarize(
        { tree: 'main\n  time "Last updated: yesterday"' },
        { tree: 'main\n  time "Last updated: today"' },
        ignore,
      );
      expect(changes).toEqual([]);
    });

    it("without the ignore predicate the volatile line is visible, honest noise", () => {
      const changes = summarize(
        { tree: 'main\n  time "Last updated: yesterday"' },
        { tree: 'main\n  time "Last updated: today"' },
      );
      expect(kinds(changes)).toEqual(["other"]);
    });
  });

  describe("totality rollup", () => {
    it("compresses a mass content edit into one calm sentence", () => {
      const changes = summarize(
        { tree: "listitem\nlistitem" },
        {
          tree: [
            "listitem",
            "listitem",
            "listitem",
            "listitem",
            "listitem",
            'paragraph "Added keyboard shortcuts reference"',
            'paragraph "Fixed focus ring"',
          ].join("\n"),
        },
      );
      expect(changes).toEqual([
        {
          kind: "other",
          view: "tree",
          message:
            "Other content changed: 5 added / 0 removed lines (listitem ×3, paragraph ×2) — expand the raw diff below",
          added: 5,
          removed: 0,
        },
      ]);
    });

    it("caps the histogram at 4 roles", () => {
      const changes = summarize(
        {},
        { tree: "cell\nrow\nlistitem\nparagraph\nfigure" },
      );
      expect(changes[0].message).toContain("+1 other role)");
    });

    it("is total: any non-empty view diff yields at least one statement", () => {
      // A grab-bag of lines no taxonomy stage claims.
      const cases: Array<Partial<RawViews>> = [
        { tree: 'article "Post"' },
        { tree: "separator" },
        { outline: "not-an-outline-line" },
      ];
      for (const pr of cases) {
        expect(summarize({}, pr).length).toBeGreaterThan(0);
      }
    });
  });

  describe("determinism and ordering", () => {
    it("orders by kind importance, then message codepoint", () => {
      const changes = summarize(
        {
          tree: 'main\n  navigation "Old"\n  heading "Setup" (level 2)',
          outline: "h2 Setup",
          tabs: '01. button "Close"',
        },
        {
          tree: 'heading "Setup" (level 3)\nlistitem',
          outline: "h3 Setup",
          tabs: "(nothing focusable)",
        },
      );
      const ranks = changes.map((c) => VIEW_CHANGE_ORDER.indexOf(c.kind));
      expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
      expect(changes[0].kind).toBe("tabs-emptied");
      expect(changes.at(-1)?.kind).toBe("other");
    });

    it("is deterministic: double-run byte-equal", () => {
      const run = () =>
        summarize(
          {
            tree: 'navigation "A"\nheading "B" (level 2)\nlistitem',
            outline: "h2 B",
            tabs: '01. link "X"\n02. link "Y"',
          },
          {
            tree: 'navigation "Z"\nheading "B" (level 4)',
            outline: "h4 B",
            tabs: '01. link "Y"\n02. link "X"',
          },
        );
      expect(JSON.stringify(run())).toBe(JSON.stringify(run()));
    });
  });
});
