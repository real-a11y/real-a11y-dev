---
id: D4
suite: dogfood
scenario: "MCP from the registry via npx — agent-style session against https://real-a11y.dev"
area: MCP
type: Automated
priority: P0
status: Active
validFrom: "mcp ≥ 0.1.0-beta.1 via npx on the `beta` tag. Tool list: 20 from mcp 0.1.0-beta.2 (act tools); 19 from the producer migration (#258) — `compare_producers` removed, `get_tab_order` kept; **20** from mcp ≥ 0.1.0-beta.3, which adds `list_sessions`. Assert names. Step 5's named `generic` lines from mcp ≥ 0.1.0-beta.9. Step 3 with no Playwright installed beforehand from mcp ≥ 0.1.0-beta.10; earlier releases fail it, the known defect. Step 5's states block and its `states: false` from mcp ≥ 0.1.0-beta.14. Step 6's scoped read and its `exclude` from mcp ≥ 0.1.0-beta.17."
validUntil: ""
expected: "npx starts the published server; tools/list matches the documented set EXACTLY (assert the names, not the count); perception + audit tools return real data for the live site"
twin:
  - R8
  - R9
  - R43
  - R57
  - R59
covers:
  - packages.@real-a11y-dev/mcp
  - mcp.tools.open_page
  - mcp.tools.audit_page
  - mcp.tools.audit_page.params.rootSelector
  - mcp.tools.inspect_page
  - mcp.tools.get_semantic_tree
  - mcp.tools.get_semantic_tree.params.rootSelector
  - mcp.tools.get_heading_outline
  - mcp.tools.get_heading_outline.params.exclude
  - mcp.tools.list_elements
  - mcp.tools.get_tab_order
  - mcp.tools.checkpoint_findings
  - mcp.tools.diff_findings
  - mcp.tools.close_browser
notion: "https://app.notion.com/p/3aa1c354b0b581df9b83fd598e5e8b4c"
---

## Steps

Point a real MCP client (Claude Code, Claude Desktop, Cursor) at the **published** server via
`npx` — no local checkout, no build step:

```json
{ "command": "npx", "args": ["-y", "@real-a11y-dev/mcp@beta"] }
```

Run the client somewhere nothing else makes Playwright resolvable: no Playwright in its
working directory or above it, and `NODE_PATH` unset. The agent container sets `NODE_PATH`
to a directory holding a global Playwright, which hid a missing peer through mcp
0.1.0-beta.9.

1. Confirm the server starts and handshakes over stdio
2. `tools/list` — compare the sorted names to the documented set
3. `open_page https://real-a11y.dev`
4. `audit_page`, `inspect_page`
5. `get_semantic_tree` — there is one producer now (Chromium's own); a call passing `producer`
   is rejected by the schema. Then `get_semantic_tree { includeGeneric: true }`, and
   `get_semantic_tree { states: false }`
6. `get_heading_outline`, `list_elements`, `get_tab_order`. Then
   `get_semantic_tree { rootSelector: "#VPContent" }` (the site's page body),
   `audit_page { rootSelector: "#VPContent" }`,
   `get_semantic_tree { rootSelector: "#no-such-element" }` and
   `get_semantic_tree { rootSelector: "body:has([aria-checked=true])" }`. Then
   `get_heading_outline { exclude: ["h2", "#no-such-element"] }`
7. `checkpoint_findings` → navigate to another page → `diff_findings`
8. `close_browser`
9. Then, without prompting the agent step by step, ask it something open-ended — _"is this page
   accessible to a screen reader?"_ — and watch which tools it reaches for

## Expected

- **1** — `npx` starts the published server on a machine with nothing installed
- **2** — names match the docs exactly (assert the list, not the count). 20 today;
  `get_tab_order` and `list_sessions` present, `compare_producers` absent
- **3** — `open_page` opens the page with nothing installed beforehand: npx installs the
  Playwright peer with the server. Through mcp 0.1.0-beta.9 the peer was optional, and
  there `open_page` answers `Cannot find package 'playwright'` — the known defect, not a
  new one
- **3–6** — real data for the live site, not empty shells
- **5** — with `includeGeneric`, the tree gains `generic` lines. From mcp ≥ 0.1.0-beta.9, a
  named one is a block of text the page shows, such as a `<div>` of text beside a link, and
  `tools/list` describes the parameter that way; earlier releases print no such line, the old
  behaviour, not a fail. From mcp ≥ 0.1.0-beta.14, a node with states or a description carries
  a `{…}` block after its name (the theme switch reads `switch "Switch to dark theme"
  {checked=false}` or `{checked}`, the version menu `button "v…" {expanded=false,
  haspopup=menu}`), and `get_semantic_tree`'s description in `tools/list` says so. The page
  outline's links carry no description: their `title` only repeats their text. With
  `states: false` no line carries a block. Earlier releases print no block, the old
  behaviour, not a fail
- **6** — from mcp ≥ 0.1.0-beta.17, the two scoped reads open with `Scoped to rootSelector
  "#VPContent": that element and what it holds, not the whole page.` and hold the page body
  alone: the site's top navigation and footer are not in the tree, and no finding is located
  outside `#VPContent`. The third is a tool error naming the selector (`rootSelector
  "#no-such-element" matched no element on the page. …`), never the whole page. The fourth
  is a tool error too, `rootSelector "body:has([aria-checked=true])" uses [aria-checked].`
  and what a selector may name: whether the theme switch is on is the switch's state. On
  0.1.0-beta.16 and earlier all four read the whole page with no sign the selector was
  dropped, the old behaviour, not a fail. The outline opens with `Excluded: h2 (<n>
  elements)`, `n` above 0, and `Excluded: #no-such-element (0 elements)`, and lists no
  `h2`; on 0.1.0-beta.16 and earlier it lists every heading, and prints neither line
- **7** — the diff reports the real delta between two live pages
- **9** — the agent picks a sensible sequence **from the tool descriptions alone**. If it
  flails, calls tools in the wrong order, or gives up, the descriptions are the finding — not
  the agent. From mcp ≥ 0.1.0-beta.6, `audit_page`'s description distinguishes empty-name
  (AT unnamed) from `label-title-only` (axe best-practice; title still is a name).
  From the first mcp release with the fix for #865, it also says how a locator
  crosses an `<iframe>` or a shadow root (the host's locator, then ` >>> `)

## Why this exists

Step 9 is the actual dogfood and the reason this row is post-publish. Everything above it
verifies the server responds; only step 9 tests whether the tools are _usable by an agent that
hasn't been coached_, which is the entire product.

The server `instructions` and each tool's description are the only interface an agent has. They
are shipped text, so they can be wrong in ways no unit test detects — and they're the first
thing that goes stale when tools are added or renamed.

## Notes

Was "the 18 tools" — wrong since the act tools landed, then 20, then 19. **20 today.** The producer
migration (#258) dropped `compare_producers`; `get_tab_order` was predicted to go with it and
survived, so the "back to 18" arithmetic was wrong while the reasoning (assert names, not the
count) was right. Step 5 also loses its `producer: "native"` half — the param is gone and the
schema now rejects it.

Through mcp 0.1.0-beta.9 this row passed in the agent container while the documented
launch failed everywhere else. The peer was optional, so npx never installed Playwright,
and the container's `NODE_PATH` supplied a global one, which `createRequire` honours.
Hence the `NODE_PATH` rule in Steps, and R43 as the pre-publish twin.
