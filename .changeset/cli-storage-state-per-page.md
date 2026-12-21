---
"@real-a11y-dev/cli": minor
---

A `urls` entry in `a11y.config.json` takes its own `storageState`, so one `audit` or `snapshot` run covers a site's signed-in and signed-out pages: one report, one baseline. The path resolves from the config's directory, as `defaults.storageState` does, and `null` reads the page signed out even when the default sets a session:

```json
{
  "defaults": { "storageState": ".auth/member.json" },
  "urls": [
    { "name": "dashboard", "url": "http://localhost:3000/dashboard" },
    {
      "name": "sign-in",
      "url": "http://localhost:3000/login",
      "storageState": null
    },
    {
      "name": "customer view",
      "url": "http://localhost:3000/account",
      "storageState": ".auth/customer.json"
    }
  ]
}
```

Pages that need different sessions are read in separate browser contexts, one per distinct session, so no cookie one page sets reaches a page read with another. Each context is pinned to the origins of its own pages plus `--audit-origin`. Pages are still reported in list order. An `A11Y_PAGES` entry takes `storageState` too, resolved from the directory the command runs in.

- A typed `--storage-state` overrides every page's own for that run, as a typed `audit --root` overrides a page's `rootSelector`.
- A page's own `storageState` beside `--cdp` or `--session` (including `defaults.session`) exits `2`, naming the page: neither can read a page in a session of the config's choosing.
- A missing or malformed per-page file exits `2` before any browser launches.

Not a breaking change: a config without per-page `storageState` opens the one session it always did, and its output is unchanged, so saved snapshots don't churn.
