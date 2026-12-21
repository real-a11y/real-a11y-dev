---
id: R64
suite: regression
scenario: "CLI and MCP — an init script puts each page in the state the tests set up before it loads, and a script that fails stops the read"
area: CLI
type: Automated
priority: P1
status: Active
validFrom: "cli ≥ 0.1.0-beta.17, mcp ≥ 0.1.0-beta.17. On older releases `--init-script` is an unknown option, `initScript` an unknown config key (exit 2 naming it), and `REAL_A11Y_MCP_INIT_SCRIPT` is ignored: the old behaviour, not a fail. The script handling is `browser`'s, which is PRIVATE and bundled into both, so assert against the built bins."
validUntil: ""
expected: "`--init-script <file>` (and `defaults.initScript`, resolved from the config's directory) runs before the page's own scripts on every load of the tab the command opens, including a page a step navigates to; a config page's own `initScript` runs after the run's, and `null` leaves `defaults.initScript` out of that page; a missing or unparsable file exits 2 before any browser launches; a script that throws in the top frame exits 2 naming the script and the error, and the page isn't read; a page's own `initScript` beside `--session` or `--cdp` exits 2 naming the page; `--cdp` drops `defaults.initScript` with a stderr warning but runs a typed `--init-script` in its own tab only; a `--session` started with one script refuses a run that brings another; `REAL_A11Y_MCP_INIT_SCRIPT` does the same for every page the MCP server opens, refuses to start on a missing or unparsable file, and fails `open_page` naming the script when it throws"
covers:
  - cli.commands.audit.flags.--init-script
  - cli.commands.snapshot.flags.--init-script
  - cli.commands.inspect.flags.--init-script
  - cli.commands.interact.flags.--init-script
  - env.REAL_A11Y_MCP_INIT_SCRIPT
notion: ""
---

## Steps

Automated in `packages/cli/e2e/init-script.e2e.test.ts`,
`packages/mcp/e2e/init-script.e2e.test.ts` and
`packages/browser/e2e/init-script.e2e.test.ts`: a local server whose pages
render their heading from a flag a script must set before the page's own
script reads it.

```bash
pnpm --filter @real-a11y-dev/cli build && pnpm --filter @real-a11y-dev/mcp build
pnpm --filter @real-a11y-dev/cli test:e2e e2e/init-script.e2e.test.ts
pnpm --filter @real-a11y-dev/mcp test:e2e e2e/init-script.e2e.test.ts
pnpm --filter @real-a11y-dev/browser test:e2e init-script
```

By hand, against an app whose page reads a `sessionStorage` key as it loads,
with `a11y/hide-dev-overlay.js` holding
`sessionStorage.setItem("<key>", "true");`:

1. `real-a11y inspect <url> --init-script a11y/hide-dev-overlay.js`, then the
   same without the flag
2. A config with `"defaults": { "initScript": "a11y/hide-dev-overlay.js" }`
   and two `urls`, one with `"initScript": null`; run
   `real-a11y snapshot --config a11y.config.json --format json`
3. Step 1 with a script that throws (`mockLayer.configure();`), then with a
   path that doesn't exist
4. Start the MCP server with `REAL_A11Y_MCP_INIT_SCRIPT` set to the script and
   call `open_page` then `get_semantic_tree`; restart it with a path that
   doesn't exist

## Expected

- **1** — the tree shows the page in the state the key sets (the overlay
  gone); without the flag, its default state
- **2** — the first page in the script's state, the `null` page in its default
  state, in one report
- **3** — exit `2`: `Init script a11y/broken.js did not run to its end in the
  page: mockLayer is not defined.`, and no tree; for the missing file,
  `init script not found`, before a browser launches
- **4** — the tree in the script's state; with the missing path the server
  prints `failed to start: Error: init script not found:
  REAL_A11Y_MCP_INIT_SCRIPT (…)` and exits `1`

## Why this exists

Apps keep test-only state in `sessionStorage` (a dev mock layer's overlay
switch, which response each mocked request gets), and a saved session carries
cookies and `localStorage` only. Without a way to set it before the page loads,
every CLI run audited the default state, overlay showing, while the team's
tests ran against another. The silent failure to guard is the script that
throws: Chromium keeps loading the page, so without the check the run audits
the default state and exits `0`.
