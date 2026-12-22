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
- **A selector that names nothing is an error**, exit `2` (a failed page in a multi-page `audit` or a `snapshot`), with the selector in the message as you gave it: `--root "#nope"`, or `rootSelector "#nope"` for one from a page list. So is one that is not valid CSS, and a page that keeps replacing the element while it is read.
- **A root with nothing in the tree reads as empty, with a warning.** An element hidden from assistive technology, an inert one, one behind an open modal dialog and an empty one (a mount point read before the app rendered) have nothing to read. The exit code is what it would be, and stderr says `warning: --root "#app" has nothing in the accessibility tree (the element is empty, hidden, inert, or behind an open modal dialog), so nothing was read.`
- **`html`, `:root` and any selector that names the document's own `<body>` or `<html>` read the whole page**, and are reported as the whole page: no root on the report, and the whole page's identity.
- **A scoped report says so.** `audit` and `inspect` print `Root: main` above a page's findings, `--format json` carries `root` on the page (also for `tabs --root`), and `snapshot --format md` prints it under the page's heading. The outputs that name a page on one line put the root beside it, `Checkout (root: main)`: the workflow annotations and step summary, the JUnit suite and its cases, and each SARIF result's message. `--format jsonl` carries a `root` key on a scoped page's lines. A read of the whole document prints what it printed before in every one.

**Config routes are read at their own root again.** `audit` and `snapshot` read each `urls` entry at its `rootSelector`, else at `defaults.root`, else whole. An `A11Y_PAGES` entry takes `rootSelector` too; it was dropped without a word before. Both commands now apply `defaults.root` the same way, including to a URL typed on the command line and to `A11Y_PAGES`, so one route is read at one root by both. A typed `audit --root` overrides both for the run. `snapshot` takes no `--root`: it refuses a typed one, naming `rootSelector` as what scopes it. `inspect`, `tree`, `outline` and `list` take `defaults.root` as their default `--root`. The warnings about a `rootSelector` or `defaults.root` that could not apply are gone.

**A root is part of a page's identity. If your config sets `rootSelector` or `defaults.root`, your next run differs from your last one:**

- The page is read at that element, so findings outside it leave the report.
- Its derived `id` carries the root (`/checkout#⟨form⟩`), and so does the fingerprint of every finding on it. A baseline entry for that page goes stale (`snapshot --update-baseline` rewrites it), and a `diff` against an artifact captured before this release reports the page as removed and added rather than changed. `diff` says when that is why, on stderr and in the report: `a page was captured at a different root on each side, so the two captures are compared as different pages: Checkout (body → form)`. An explicit `id` is kept as written. With one, `diff` joins the two captures and says that what is outside the smaller root reads as added or removed.
- One URL listed twice at two roots is two pages again. It was refused as a duplicate while both entries read the whole document.

**A page that cannot be read no longer costs its baseline or reads as a fix.** A root that stops matching is a new, ordinary way for one page of a run to fail, so two things a failed page did are fixed for every failed page, whatever failed it:

- `snapshot --update-baseline` writes nothing when a page could not be read. It exits `2`, as it did, and now names each page and why: `--update-baseline wrote nothing: 1 of 4 pages could not be read, and a baseline rebuilt without it would drop every finding accepted there, notes included`. It used to rewrite the baseline without that page's entries and their notes, and then exit `2`. A run gated on the baseline (`snapshot --baseline`, `diff --baseline`) no longer reports that page's entries as stale, with advice to prune them.
- `diff` pairs a failed capture with the page's last good one even when the two are keyed on different roots, and reports the page as not compared, with the failure. A `rootSelector` that named the document's own `<body>` is keyed on the route alone, and on the selector once it matches nothing; that pair used to read as one page removed with every finding fixed, and one added.

The act commands (`interact`, `click`, `type`, `focus`) still take no `--root` and still say so, in new words: they act on the whole page, and `--nth` picks between matches.

`diff --format md` escapes its capture notes, which can now name a page and its root.

`mcp` re-releases the bundled engine. `BrowserSession.nativeTree()`, which it re-exports, accepts `rootSelector`, and as of this release its tools take a `rootSelector` of their own.
