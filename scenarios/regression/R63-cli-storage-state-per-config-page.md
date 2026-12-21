---
id: R63
suite: regression
scenario: "CLI — a config page's own `storageState` reads it signed in or out in its own browser context, in one run"
area: CLI
type: Automated
priority: P1
status: Active
validFrom: "cli ≥ 0.1.0-beta.17. On 0.1.0-beta.16 and older `storageState` is an unknown key in a `urls` entry and the run exits 2 naming it: the old behaviour, not a fail. The session handling is `browser`'s, which is PRIVATE and bundled into the CLI, so assert against the built bin."
validUntil: ""
expected: "`audit` and `snapshot` read each config page with its own `storageState` (a path resolved from the config's directory) or signed out for `null`, else `defaults.storageState`; pages with different sessions get separate browser contexts and no cookie crosses between them; pages are reported in list order; a typed `--storage-state` overrides every page; a page's own `storageState` beside `--cdp` or `--session` exits 2 naming the page; a missing per-page file exits 2 before any browser launches; an `A11Y_PAGES` entry takes `storageState` too"
covers:
  - cli.commands.audit.flags.--storage-state
  - cli.commands.snapshot.flags.--storage-state
notion: ""
---

## Steps

Automated in `packages/cli/e2e/auth.e2e.test.ts` ("a storageState per config
page"): a local server answers "welcome back" for the member cookie, "customer
view" for the customer cookie and "please sign in" for neither, and sets a
`seen` cookie on every response.

```bash
pnpm --filter @real-a11y-dev/cli build
pnpm --filter @real-a11y-dev/cli test:e2e e2e/auth.e2e.test.ts
```

By hand, against any app with a sign-in, with `.auth/member.json` saved by
`real-a11y login`:

```json
{
  "defaults": { "storageState": ".auth/member.json" },
  "urls": [
    { "name": "dashboard", "url": "https://app.example.com/dashboard" },
    { "name": "sign-in", "url": "https://app.example.com/login", "storageState": null }
  ]
}
```

1. `real-a11y snapshot --config a11y.config.json --format json` and read each
   page's `tree`
2. `real-a11y audit --config a11y.config.json`
3. Step 1 with `--storage-state .auth/member.json` typed
4. Step 1 with `--cdp http://localhost:9222`, then with `--session s`
5. Point one entry's `storageState` at a file that doesn't exist, then run step 2

## Expected

- **1/2** — `dashboard` is the signed-in page and `sign-in` the sign-in form, in
  one report, in list order. A sign-in page read in the member's context is the
  dashboard it redirects to: the failure this row is about
- **3** — every page signed in, `sign-in` included: a typed flag overrides each
  page's own for the run, as a typed `audit --root` overrides `rootSelector`
- **4** — exit `2`, `page "sign-in" sets its own storageState, which --cdp can't
  honour.` (or `--session`), before a page opens
- **5** — exit `2`, `storage state file not found`, naming the file, before any
  browser launches

## Why this exists

Before this, one config couldn't cover a site's signed-out and signed-in pages:
`defaults.storageState` applied to every page, and with a session the sign-in
page redirects to the dashboard. The workaround was two configs and two runs,
with two reports and two baselines, and nothing linked the halves, so half a
site could go unaudited without anyone noticing. The two silent failures to
guard: a page read in the wrong session, which exits `0` on a page nobody meant
to test, and a cookie from one page's session reaching a page read with another.
