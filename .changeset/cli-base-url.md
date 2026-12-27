---
"@real-a11y-dev/cli": minor
---

`--base-url <url>` and `defaults.baseUrl`: a target with no scheme (`/orders`) resolves against an http(s) base URL, by the URL Standard, as Playwright's `baseURL` does. One `a11y.config.json` of relative routes now runs against any origin — a second checkout, a preview deploy, a CI job on a free port — and `diff` pairs the runs by path as before. A typed `--base-url` wins over `defaults.baseUrl`. It reaches positional URLs, `A11Y_PAGES` entries and config `urls`, on every command that opens a page, `login` included; `diff` rejects it.

Without a base URL nothing changes. With one, a target with no scheme is never a local path, even when a file of that name exists: write a local file as a `file:` URL. A base URL that isn't absolute `http:` or `https:` exits 2 before a browser launches. No existing output changes, and saved snapshots don't churn.
