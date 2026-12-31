---
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/cli": patch
---

The MCP server's startup banner now names the browser and the audit origins on every start, on stderr as before:

- `browser:` is always there, worded like the CLI's `--verbose` line: `<path> (from REAL_A11Y_CHROME_PATH)`, `<path> (Chrome for Testing, from real-a11y install)`, `Playwright <version>'s own Chromium headless shell (no real-a11y install in <cache>)` when nothing is installed (new), `the one already running, attached over REAL_A11Y_MCP_CDP (no binary chosen)` (new, and it never prints the endpoint, which can carry credentials), or `none` with how to add Playwright when it is missing (new).
- `audit origins: <list>`, or `audit origins: any (REAL_A11Y_MCP_ALLOWED_ORIGINS not set)`, is always there too. The pin is enforced with or without a storage state, and the banner used to name it only beside one, so a working pin, a misspelled variable and no pin printed the same thing. Beside a storage state it replaces `audit origins restricted to: …`, and the no-pin warning stays.

The refusal for a page off the pin, in both the MCP server and the CLI, no longer says "under an authenticated session", which wasn't true when the MCP pin was set without one. It now reads `Refusing to audit <origin>: not an allowed audit origin (a redirect may have left the intended site).` A script that matches `not an allowed audit origin` still matches.

`@real-a11y-dev/cli` bundles the shared browser code that changed: its `--verbose` `browser:` line is unchanged, and only the refusal's wording above changes.
