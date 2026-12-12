---
"@real-a11y-dev/cli": minor
"@real-a11y-dev/mcp": patch
---

`--root <selector>` is back on the commands that read Chromium's accessibility tree: `audit`, `inspect`, `tree`, `outline` and `list` read one element and what it holds instead of the whole page. Since the move to Chromium's tree they refused the flag (`reads Chromium's whole-document accessibility tree, so there is nothing for --root to scope`), and a config's `rootSelector` and `defaults.root` were warned about and ignored.

```sh
real-a11y tree  http://localhost:3000 --root main
real-a11y audit http://localhost:3000 --root "#checkout"
```

- **Every line of a scoped tree is the whole tree's line.** The page is read whole and cut at the element, so roles, names and withheld values are what an unscoped read prints. The selector is `document.querySelector`'s: the first match in the page's own document. What is inside follows Chromium's tree, so a `<video controls>`'s buttons, an `<iframe>`'s document and what the root owns through `aria-owns` come with it. A bare `<div>` prints what it holds from the left margin.
- **The scope never widens.** An overlay mounted outside the root is not in a scoped read, and behind an open modal dialog the scoped tree is empty, as Chromium's is.
- **A selector that names nothing is an error**, exit `2` (a failed page in a multi-page `audit` or a `snapshot`), with the selector in the message. So is one that is not valid CSS, and a page that keeps replacing the element while it is read.
- **A scoped report says so.** `audit` and `inspect` print `Root: main` above a page's findings, `--format json` carries `root` on the page (also for `tabs --root`), and `snapshot --format md` prints it under the page's heading. A read of the whole document prints what it printed before.

**Config routes are read at their own root again.** `audit` and `snapshot` read each `urls` entry at its `rootSelector`, else at `defaults.root`, else whole. Both commands now apply `defaults.root` the same way, including to a URL typed on the command line and to `A11Y_PAGES`, so one route is read at one root by both. A typed `audit --root` overrides both for the run. `snapshot` takes no `--root`: it refuses a typed one, naming `rootSelector` as what scopes it. `inspect`, `tree`, `outline` and `list` take `defaults.root` as their default `--root`. The warnings about a `rootSelector` or `defaults.root` that could not apply are gone.

**A root is part of a page's identity. If your config sets `rootSelector` or `defaults.root`, your next run differs from your last one:**

- The page is read at that element, so findings outside it leave the report.
- Its derived `id` carries the root (`/checkout#⟨form⟩`), and so does the fingerprint of every finding on it. A baseline entry for that page goes stale (`snapshot --update-baseline` rewrites it), and a `diff` against an artifact captured before this release reports the page as removed and added rather than changed. An explicit `id` is kept as written. With one, `diff` joins the two captures and says `a page was captured at a different root on each side`.
- One URL listed twice at two roots is two pages again. It was refused as a duplicate while both entries read the whole document.

The act commands (`interact`, `click`, `type`, `focus`) still take no `--root` and still say so, in new words: they act on the whole page, and `--nth` picks between matches.

`diff --format md` escapes its capture notes, which can now name a page and its root.

`mcp` re-releases the bundled engine. `BrowserSession.nativeTree()`, which it re-exports, accepts `rootSelector`; no tool takes a root yet, and no tool's output changes.
