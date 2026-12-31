---
id: R66
suite: regression
scenario: "MCP — the startup banner names the browser and the audit origins on every start"
area: MCP
type: Automated
priority: P2
status: Active
validFrom: "mcp ≥ 0.1.0-beta.18. On older releases the banner names the browser only when one was chosen and the origins only beside a storage state: the old behaviour, not a fail."
validUntil: ""
expected: "Every start prints `real-a11y MCP server running on stdio`, then one `browser:` line (a chosen binary and where it came from, Playwright's own Chromium when nothing was installed, `the one already running, attached over REAL_A11Y_MCP_CDP (no binary chosen)` with no endpoint, or `none` when Playwright is missing), then `audit origins: <list>` or `audit origins: any (REAL_A11Y_MCP_ALLOWED_ORIGINS not set)`, with or without a storage state; the pin refuses another origin with no storage state loaded"
covers:
  - env.REAL_A11Y_MCP_ALLOWED_ORIGINS
  - env.REAL_A11Y_MCP_CDP
notion: ""
---

## Steps

Automated in `packages/mcp/e2e/banner.e2e.test.ts` (the built server's stderr,
and a real Chromium for the pin) and `packages/mcp/src/banner.test.ts`.

```bash
pnpm --filter @real-a11y-dev/browser build && pnpm --filter @real-a11y-dev/mcp build
pnpm --filter @real-a11y-dev/mcp test:e2e e2e/banner.e2e.test.ts
```

By hand, with `$EMPTY` an empty directory, closing stdin after the banner:

1. `REAL_A11Y_BROWSERS_DIR=$EMPTY REAL_A11Y_MCP_ALLOWED_ORIGINS=http://127.0.0.1:4542 npx -y @real-a11y-dev/mcp < /dev/null`
2. The same with the variable misspelled `REAL_A11Y_MCP_ALLOWED_ORIGIN`
3. `REAL_A11Y_MCP_CDP=http://user:secret@127.0.0.1:9 npx -y @real-a11y-dev/mcp < /dev/null`

## Expected

- **1** — `browser: Playwright <version>'s own Chromium headless shell (no real-a11y install in $EMPTY)` and `audit origins: http://127.0.0.1:4542`
- **2** — `audit origins: any (REAL_A11Y_MCP_ALLOWED_ORIGINS not set)`
- **3** — `browser: the one already running, attached over REAL_A11Y_MCP_CDP (no binary chosen)`, and `secret` appears nowhere

## Why this exists

The banner is the one place an editor's MCP log shows how the server was set
up. It used to name the pin only beside a storage state, though the pin is
enforced without one, so a working pin, a misspelled variable and no pin at all
printed the same lines, and a pin nobody could see still refused pages. It also
printed no browser line when the server fell back to Playwright's Chromium,
which is the case where a Playwright revision mismatch turns up.
