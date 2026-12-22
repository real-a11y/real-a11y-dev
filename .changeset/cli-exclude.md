---
"@real-a11y-dev/cli": minor
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

`--exclude <selector>` leaves part of the page out of a read: a dev overlay, a chat widget, a staging banner. Every match goes, with everything under it, and the rest is read as the page.

```sh
real-a11y audit   http://localhost:3000 --exclude "#dev-overlay"
real-a11y outline http://localhost:3000 --exclude "#dev-overlay" --exclude ".chat-widget"
# Excluded: #dev-overlay (1 element)
# Excluded: .chat-widget (0 elements)
#
# h1 Orders
```

- **It repeats, and takes every match.** The selector is `document.querySelectorAll`'s, in the page's own document and not inside an `<iframe>` or a shadow root. One that is not valid CSS exits `2`.
- **`audit`, `inspect`, `tree`, `outline`, `list`, `tabs`, `interact`, `click`, `type` and `focus` take it.** `tabs` numbers the stops that are left with no gaps; a radio group whose one stop is excluded has none. An act command targets and diffs the page without the element, and refuses a step aimed at a control inside it: `button "Switch variant" is inside what --exclude leaves out`. A click on a row or a menu item, which goes to the first control inside it, skips an excluded one.
- **The audit is still the page's.** Unlike `--root`, it can say the page has no `<h1>`: with the only one inside the overlay, the page is reported as missing it. A name computed from excluded content through `aria-labelledby` is kept, as a screen reader still reads it.
- **The output says what went.** One `Excluded: <selector> (<n> elements)` line per selector in text and markdown, `exclude` on the page in `--format json`, `--format jsonl` and a snapshot artifact, and `Checkout (excluded: #dev-overlay)` in the outputs that name a page on one line. A selector that matches nothing says `(0 elements)` and is not an error. A read asked to leave nothing out prints what it printed before.

**In the config**, `defaults.exclude` is a list for every page, and `urls[].exclude` (or an `A11Y_PAGES` entry's) adds to it for one. A typed `--exclude` replaces `defaults.exclude` for the run, and the page's own list still applies. `snapshot` takes no `--exclude`, and says so: it leaves out what the config names, so two captures of one config leave out the same things. The list is not part of a page's `id`, and `diff` says when the two sides left out different things, on stderr and in the report: `a page was captured with different content excluded on each side: Checkout (nothing → #dev-overlay)`.

**Every read of Chromium's accessibility tree now leaves out this project's own panels** (the React panel, a mounted inspector), as the in-page reads already did. So `real-a11y tree` and `real-a11y tabs` agree on a page that has one open, and so do `mcp`'s tools and the Playwright adapter's `attach(page)`. A committed native snapshot of a page with a panel open loses the panel's lines. `mcp`'s tools take an `exclude` of their own as of this release, and so does `attach()`.

`inspector`, `react` and `storybook-addon` re-release the bundled `core`, whose in-page read can now leave elements out. `inspector` and `react` take an `exclude` of their own as of this release; nothing `storybook-addon` shows changes.
