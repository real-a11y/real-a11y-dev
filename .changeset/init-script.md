---
"@real-a11y-dev/cli": minor
"@real-a11y-dev/mcp": minor
"@real-a11y-dev/testing": patch
---

Run your own script in each page before the page's own scripts load, for state your tests set up before they navigate and a saved session can't carry, such as a `sessionStorage` key a dev-only mock layer reads.

**CLI.** `--init-script <file>` on every browser command, `defaults.initScript` in `a11y.config.json` (resolved from the config's directory), and an `initScript` on a `urls` or `A11Y_PAGES` entry, which runs after the run's script (`null` leaves `defaults.initScript` out of that page). The script runs on every load of the tab the command opens, including a page a step navigates to. Beside `--cdp` only a typed `--init-script` runs, in that tab only: `--cdp` drops `defaults.initScript` with a warning and refuses a page's own `initScript`, so a committed config can't run a script in your own signed-in browser. Pages that run different scripts are read in separate browser sessions.

**MCP.** `REAL_A11Y_MCP_INIT_SCRIPT`, a path the operator sets, runs the script in every page the server opens. It is never a tool parameter.

A missing or unparsable script fails before a browser starts: the CLI exits `2`, and the MCP server refuses to start. A script that throws in the page's top frame leaves the page in its default state, so that page isn't read: the CLI exits `2`, and `open_page` fails, naming the script and what it threw. A page's own `initScript` beside `--session` exits `2`, and a `--session` started with one script refuses a run that brings another. Each script runs in its own function scope, so it leaves anything for the page on `window` or in storage.

No existing output changes, and saved snapshots don't churn: without a script, every page loads as before.

`@real-a11y-dev/testing` bundles the browser session code this adds to, and nothing in its own API or output changes.
