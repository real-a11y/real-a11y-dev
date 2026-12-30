---
id: R66
suite: regression
scenario: "MCP `open_page` `locale` / `timezoneId` and CLI `--locale` / `--timezone-id` — a page reads in its readers' language and time zone"
area: CLI
type: Automated
priority: P2
status: Active
validFrom: "cli ≥ 0.1.0-beta.18, mcp ≥ 0.1.0-beta.18. On 0.1.0-beta.17 and older the CLI flags are unknown options (exit 2) and MCP drops both parameters without a word, so the page reads in the host's language and time zone: the old behaviour, not a fail."
validUntil: ""
expected: "with fr-FR / Asia/Tokyo the page's own date reads `16 janvier 2026 à 02:30 (Asia/Tokyo, fr-FR)` in the CLI tree and in MCP's tree, and `open_page` prints a `Locale:` and a `Time zone:` line; changing either on an open MCP session rebuilds it; `Mars/Base` or `fr_FR` is refused with an example of what to pass (CLI exit 2) and the open page is kept; either beside `--cdp` exits 2 before connecting"
covers:
  - mcp.tools.open_page.params.locale
  - mcp.tools.open_page.params.timezoneId
  - cli.commands.tree.flags.--locale
  - cli.commands.tree.flags.--timezone-id
notion: ""
---

## Steps

Automated in `packages/cli/e2e/locale.e2e.test.ts` and
`packages/mcp/e2e/locale.e2e.test.ts`, each against a page that formats one
date in the browser and prints the time zone and `navigator.language` it ran
in (the CLI's server also echoes the `Accept-Language` it was sent).

```bash
pnpm --filter @real-a11y-dev/cli build && pnpm --filter @real-a11y-dev/mcp build
pnpm --filter @real-a11y-dev/cli test:e2e e2e/locale.e2e.test.ts
pnpm --filter @real-a11y-dev/mcp test:e2e e2e/locale.e2e.test.ts
```

By hand, with that page served on `http://127.0.0.1:4542/locale.html`:

1. `real-a11y tree http://127.0.0.1:4542/locale.html --locale fr-FR --timezone-id Asia/Tokyo --no-config`
2. The same with `{ "defaults": { "locale": "fr-FR", "timezoneId": "Asia/Tokyo" } }` in `a11y.config.json` and no flags
3. `real-a11y tree http://127.0.0.1:4542/locale.html --timezone-id Mars/Base --no-config`
4. `real-a11y tree http://127.0.0.1:4542/locale.html --cdp http://127.0.0.1:9222 --locale fr-FR`
5. Through MCP: `open_page` with `locale: "fr-FR"`, `timezoneId: "Asia/Tokyo"`, then `get_semantic_tree`
6. `open_page` again with `locale: "de-DE"`, `timezoneId: "Europe/Berlin"`, then `get_semantic_tree`
7. `open_page` with `timezoneId: "Mars/Base"`, then `get_semantic_tree`

## Expected

- **1/2** — `paragraph "Starts 16 janvier 2026 à 02:30 (Asia/Tokyo, fr-FR)"`
- **3** — exit `2`: `Unknown time zone "Mars/Base". Use an IANA time zone
  name such as "Europe/Paris", "Asia/Tokyo", or "America/New_York".`
- **4** — exit `2` before connecting: `--cdp reuses a running browser — it
  can't be combined with --headful, --device, --viewport, --locale, or
  --timezone-id.`
- **5** — the reply has `Locale: fr-FR` and `Time zone: Asia/Tokyo` lines
  after `Title:`; the tree has the French, Tokyo paragraph from 1
- **6** — `paragraph "Starts 15. Januar 2026 um 18:30 (Europe/Berlin, de-DE)"`
- **7** — an error result naming the IANA time zone examples; the tree still
  reads as in 6

## Why this exists

Before this, `open_page` took neither parameter and MCP drops unknown
arguments without an error, so an agent that guessed the names believed the
page had been read as a French reader in Tokyo hears it, and was shown the
host's language and time zone instead. The silent failure to guard: a run that
says it read a localized page and reports the operator's rendering of it.
