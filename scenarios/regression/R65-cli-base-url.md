---
id: R65
suite: regression
scenario: "CLI `--base-url` / `defaults.baseUrl` — one config of relative routes runs against any origin, and `diff` pairs the two runs"
area: CLI
type: Automated
priority: P1
status: Active
validFrom: "cli ≥ 0.1.0-beta.18. On 0.1.0-beta.17 and older `--base-url` is an unknown option and `defaults.baseUrl` an unknown key, both exit 2: the old behaviour, not a fail."
validUntil: ""
expected: "a `urls` entry with no scheme resolves against `defaults.baseUrl`, a typed `--base-url` wins, an absolute entry is left alone; two snapshots taken against two base URLs keep each page's `id` and `name` and pair in `diff`; a positional target resolves too; a base URL that isn't absolute http(s) exits 2 before a browser launches; `diff --base-url` exits 2"
covers:
  - cli.commands.snapshot.flags.--base-url
  - cli.commands.audit.flags.--base-url
  - cli.commands.tree.flags.--base-url
notion: ""
---

## Steps

Automated in `packages/cli/e2e/base-url.e2e.test.ts`: two local servers on two
ports, each naming itself in its heading, and one config whose `urls` are
`/orders` and `/cart` with `defaults.baseUrl` set to the first.

```bash
pnpm --filter @real-a11y-dev/cli build
pnpm --filter @real-a11y-dev/cli test:e2e e2e/base-url.e2e.test.ts
```

By hand, against any app served twice (say a base build on 3000 and a PR build
on 4100), with this `a11y.config.json`:

```json
{
  "defaults": { "baseUrl": "http://localhost:3000" },
  "urls": [{ "name": "home", "url": "/" }, "/orders"]
}
```

1. `real-a11y snapshot -o base.json`
2. `real-a11y snapshot --base-url http://localhost:4100 -o pr.json`
3. `real-a11y diff base.json pr.json`
4. `real-a11y tree /orders --base-url http://localhost:4100 --no-config`
5. `real-a11y audit --base-url localhost:4100`
6. `real-a11y diff base.json pr.json --base-url http://localhost:4100`
7. With the config in place, `real-a11y tree a11y.config.json` (a typed path
   that names a file), then `real-a11y tree www.example.com`

## Expected

- **1/2** — each page's `url` in the artifact is on 3000, then on 4100; `id`
  (`/`, `/orders`) and `name` (`home`, `/orders`) are the same in both
- **3** — pages pair by path: no page reads as added or removed
- **4** — the tree of `http://localhost:4100/orders`
- **5** — exit `2`, `--base-url expects an http(s) URL like
  http://localhost:3000 — got "localhost:4100"`, before a browser launches
- **6** — exit `2`, naming `--base-url`: `diff` opens no page
- **7** — both exit `2` before a browser launches: the first names the file
  and its `file:` URL, the second suggests `https://www.example.com` or
  `./www.example.com`

## Why this exists

Before this, every `url` in a config had to be absolute, so a config was tied
to one origin, and a relative one was read as a file path (`no such file:
/orders`, or `C:\orders` on Windows). Comparing a base build with a PR build on
another port meant a second copy of the config, and the copies drift. The
silent failure to guard: a run that reads the wrong origin and exits `0` on a
page nobody meant to test.
