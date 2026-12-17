---
id: R59
suite: regression
scenario: "MCP — `exclude` leaves a subtree out of the reads, the checkpoints and the act tools' target, and the result says what went"
area: MCP
type: Automated
priority: P1
status: Active
validFrom: "mcp ≥ 0.1.0-beta.17. On 0.1.0-beta.16 and older no tool declares `exclude`, so a call passing it has it dropped and reads the whole page with no sign of it: the old behaviour, not a fail. The read and the cut are `browser`'s and `core`'s, which are PRIVATE and bundled into the server, so assert against the built bin over stdio."
validUntil: ""
expected: "`exclude` on audit_page / inspect_page / the four views / checkpoint_findings / checkpoint_tree takes every match and all it holds out of the read, and the result opens with an `Excluded: <selector> (<n> elements)` line per selector, `(0 elements)` for one that matched nothing; a call without it, or with an empty list, is unchanged; get_tab_order numbers the stops that are left with no gap; an audit still speaks for the page; diff_findings and diff_tree leave out what their checkpoint did, through an export and an import; diff_checkpoints says when the two sides left out different things; an act tool given the list picks its target from what is left and refuses one inside it without acting; a selector on an element's state, or one that is not CSS, is a tool error naming it on every one of these tools; start_timeline and the diffs declare no `exclude`"
twin: D4
covers:
  - mcp.tools.audit_page.params.exclude
  - mcp.tools.inspect_page.params.exclude
  - mcp.tools.get_semantic_tree.params.exclude
  - mcp.tools.get_heading_outline.params.exclude
  - mcp.tools.get_tab_order.params.exclude
  - mcp.tools.list_elements.params.exclude
  - mcp.tools.checkpoint_findings.params.exclude
  - mcp.tools.checkpoint_tree.params.exclude
  - mcp.tools.click_element.params.exclude
  - mcp.tools.focus_element.params.exclude
  - mcp.tools.type_text.params.exclude
notion: ""
---

## Steps

Serve this page as `http://localhost:<port>/orders` and `open_page` it. Start the
built server (`node packages/mcp/dist/index.js`) and drive it over stdio:

```html
<!doctype html>
<html lang="en">
  <title>Orders</title>
  <body>
    <div id="app">
      <header><a href="/">Home</a></header>
      <main>
        <h1>Orders</h1>
        <button type="button" id="refresh">Refresh</button>
        <ul id="list"><li>Order 1</li></ul>
      </main>
      <footer><a href="/privacy">Privacy</a></footer>
    </div>
    <aside id="dev-overlay" aria-label="Dev tools">
      <h2>Mock responses</h2>
      <button type="button">Switch variant</button>
      <button type="button"></button>
      <button type="button">Refresh</button>
      <input aria-label="Filter requests" />
    </aside>
    <script>
      document.getElementById("refresh").onclick = () => {
        document.getElementById("list").insertAdjacentHTML("beforeend", "<li>Order 2</li>");
        document.getElementById("dev-overlay").insertAdjacentHTML("beforeend", "<p role=note>1 request</p><button></button>");
      };
    </script>
  </body>
</html>
```

`OUT` below is `exclude: ["#dev-overlay"]`.

1. `tools/list`: find every tool whose schema has `exclude`
2. `get_semantic_tree`, then `get_semantic_tree { OUT }`, then
   `get_semantic_tree { exclude: [] }`
3. `get_heading_outline { exclude: ["#dev-overlay", ".gone"] }`, then the same
   with `rootSelector: "main"`
4. `get_tab_order { OUT }` and `list_elements { filter: "button", OUT }`
5. `audit_page`, then `audit_page { OUT }`, then `audit_page { exclude: ["h1"] }`,
   then `inspect_page { OUT }`
6. `checkpoint_findings { name: "base", OUT }` → `export_checkpoint { name:
   "base" }` → `checkpoint_tree { OUT }`
7. `click_element { role: "button", name: "Refresh" }`, then the same with `OUT`
8. `diff_tree`, then `diff_findings { name: "base" }`
9. `import_checkpoint` step 6's export as `base` → `diff_findings { name: "base" }`
10. `checkpoint_findings { name: "whole" }` → `diff_checkpoints { base: "base",
    head: "whole" }`
11. `click_element { role: "button", name: "Switch variant", OUT }`,
    `focus_element` the same, and `type_text { role: "textbox", name: "Filter
    requests", text: "x", OUT }`. Then `click_element { role: "button", name:
    "Nope", OUT }`
12. Each tool from step 1 with `exclude: ["input:checked"]`, then `audit_page`
    and `get_tab_order` with `exclude: ["a["]`
13. `audit_page { rootSelector: "main", exclude: ["#app"] }` and `get_tab_order`
    with the same
14. Edit step 6's export so its page's `exclude[0].selector` is
    `"option:checked"`, `import_checkpoint` it as `edited`, then
    `diff_findings { name: "edited" }`
15. Open a page whose `<main>` is `<div id="toast"><p>Saved</p></div><div
    id="archive"></div><button onclick="archive.append(toast)">Dismiss</button>`.
    `checkpoint_tree { rootSelector: "#toast", exclude: ["#archive"] }` →
    `click_element { role: "button", name: "Dismiss" }` → `diff_tree`, twice

## Expected

- **1** — eleven tools: `audit_page`, `inspect_page`, `get_semantic_tree`,
  `get_heading_outline`, `get_tab_order`, `list_elements`,
  `checkpoint_findings`, `checkpoint_tree`, `click_element`, `focus_element`,
  `type_text`. On each it is an optional array of strings, and the description
  names it. Not on `diff_findings`, `diff_tree`, `diff_checkpoints` or
  `start_timeline`
- **2** — the second tree opens with `Excluded: #dev-overlay (1 element)` and a
  blank line, and has no `Dev tools`, `Mock responses` or `Switch variant`.
  Every other line is the first tree's. The third result is the first, byte for
  byte
- **3** — `Excluded: #dev-overlay (1 element)`, `Excluded: .gone (0 elements)`,
  a blank line and `h1 Orders`. With the root, the `Scoped to rootSelector
  "main": …` line comes first
- **4** — three stops, `01` to `03`: `Home`, `Refresh`, `Privacy`. One button
- **5** — the first reports the overlay's unnamed button and the two
  `Refresh`es. The second says `No accessibility issues found.` under the
  `Excluded:` line. The third reports `Missing <h1>`, with no `Skipped:` line.
  `inspect_page` prints the `Excluded:` line once, above its sections
- **6** — both captures open with the `Excluded:` line. The export's page has
  `"exclude": [{ "selector": "#dev-overlay", "elements": 1 }]`
- **7** — the first is a tool error listing two candidates. The second says
  `Clicked button "Refresh".` under the `Excluded:` line
- **8** — both open with the `Excluded:` line. `diff_tree` shows `Order 2`
  added, and nothing of `1 request` or the overlay's new button. `diff_findings`
  says `0 new, 0 fixed`
- **9** — the same diff as step 8's
- **10** — `NOTE: different content excluded on each side — the base excluded
  #dev-overlay, this side nothing. …`, above the overlay's findings as NEW
- **11** — three tool errors, `The button named "Switch variant" is inside what
  exclude leaves out, so it can't be acted on. …` and the same for the textbox.
  Nothing is clicked, focused or typed. `Nope` gets the ordinary `No button named
  "Nope"` answer, with no word about `exclude`
- **12** — a tool error from every one of the eleven, `exclude "input:checked"
  uses :checked. An exclude selector says what an element is and where it is,
  never what state it is in: …`, and no tree, finding, stop or action. Then
  `exclude "a[" is not a valid CSS selector. …` from both, with no
  `page.evaluate:` and no stack frames
- **13** — `rootSelector "main" names an element inside what exclude leaves
  out. …` from both
- **14** — the import succeeds. The diff is a tool error that names the
  checkpoint, the selector and `:checked`, and never a diff
- **15** — not an error, and the same answer twice: `The element the checkpoint
  is scoped to (rootSelector "#toast") is now inside what its exclude leaves
  out, so everything the checkpoint holds left the read — there is no tree left
  to diff it with.`

## Why this exists

An agent auditing a page under development reports the dev overlay's headings,
landmarks and unlabeled buttons as the app's, and a `rootSelector` is no way
around it: a scoped audit can't say the page has no `<h1>`.

The loop is where it can go wrong quietly. A checkpoint that forgot its list
would be re-read with the overlay in it, and every finding in there would arrive
as NEW (8, 9). An act tool that looked at another tree than the read did would
find a name ambiguous that the read showed once (7), or click a control the
agent was told is not there (11). And a selector the SDK dropped, or the page
didn't match, must not read as a clean page (2, 3). Nor is a step that moved the
element under test into what was left out a failure of the diff: it is what the
step did (15).

(12) and (14) are the same guard R57 has for `rootSelector`. A count is an
answer: `input:checked (1 element)` says what was chosen, which every read
withholds.

## Notes

`packages/mcp/e2e/exclude.e2e.test.ts` pins one read, the checkpoint round trip
and an act tool in-repo against real Chromium. R58 is the same capability on the
CLI, whose `--exclude` takes any selector: it is the operator's input, not a
model's.
