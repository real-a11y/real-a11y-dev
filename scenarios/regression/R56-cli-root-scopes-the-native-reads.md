---
id: R56
suite: regression
scenario: "CLI — `--root` reads one element of Chromium's tree; config routes are read at their own root; `snapshot` and the act commands refuse it by name"
area: CLI
type: Automated
priority: P1
status: Active
validFrom: "cli ≥ 0.1.0-beta.17. On 0.1.0-beta.3 to 0.1.0-beta.16 steps 1 to 6 are refused (`reads Chromium's whole-document accessibility tree, so there is nothing for --root to scope`) and steps 8 to 10 warn that `rootSelector` / `defaults.root` no longer scope and read the whole page: the old behaviour, not a fail. The read and the cut are `browser`'s, which is PRIVATE and bundled into the CLI, so assert against the built bin."
validUntil: ""
expected: "`--root` on audit / inspect / tree / outline / list prints the element's own row and what it holds, each line the whole tree's line; a bare <div> prints what it holds from the margin; findings outside the root leave the report and a scoped report names its root; a selector that matches nothing, or is not CSS, exits 2 naming it and never prints an empty tree; a config route is read at its rootSelector, else defaults.root, by audit and snapshot alike, and the root is part of the page's id; `snapshot --root` and `click --root` exit 2 with the reason"
twin: D2
covers:
  - cli.commands.audit.flags.--root
  - cli.commands.inspect.flags.--root
  - cli.commands.tree.flags.--root
  - cli.commands.outline.flags.--root
  - cli.commands.list.flags.--root
notion: ""
---

## Steps

Serve this page (a local server, so the page has a path to key on) as
`http://localhost:<port>/shop`:

```html
<!doctype html>
<html lang="en">
  <title>Shop</title>
  <header><a href="#home">Home</a><button></button></header>
  <main>
    <h1>Checkout</h1>
    <h3>Payment</h3>
    <form aria-label="Card">
      <label>Name <input /></label>
      <button>Pay</button>
    </form>
  </main>
  <div id="plain">
    <p>Fine print</p>
    <a href="#terms">Terms</a>
  </div>
  <footer><img src="pixel.gif" /></footer>
</html>
```

With no `a11y.config.json` in the directory:

1. `real-a11y tree <url>`, then `real-a11y tree <url> --root main`
2. `real-a11y tree <url> --root "#plain"`, and `--root body`
3. `real-a11y outline <url> --root main` and
   `real-a11y list link <url> --root "#plain"`
4. `real-a11y audit <url>`, then `real-a11y audit <url> --root main`, then the
   second with `--format json`
5. `real-a11y inspect <url> --root footer --fail-on never`
6. `real-a11y tree <url> --root "#nope"`, `real-a11y tree <url> --root "((("`,
   and `real-a11y audit <url> --root "#nope"`
7. `real-a11y snapshot <url> --root main -o out.json` and
   `real-a11y click <url> --role button --name Pay --root main`

Then write this `a11y.config.json`:

```json
{
  "defaults": { "root": "main" },
  "urls": [
    { "name": "fallback", "url": "http://localhost:<port>/shop?v=1" },
    { "name": "own", "url": "http://localhost:<port>/shop?v=2", "rootSelector": "#plain" },
    { "name": "whole", "url": "http://localhost:<port>/shop?v=3", "rootSelector": "body" }
  ]
}
```

8. `real-a11y snapshot -o out.json`, and read each page's `id`, `root`, `tree`
   and findings. Then `real-a11y snapshot --format md`
9. `real-a11y audit --format json`, and compare each finding's `fingerprint`
   with step 8's. Then `real-a11y audit --root footer --format json`
10. `real-a11y tree <url>` (the config is still there), and
    `real-a11y tree <url> --no-config`
11. Give the first entry `"id": "shop"` and no root (`"rootSelector": "body"`),
    snapshot to `base.json`; change its `rootSelector` to `main`, snapshot to
    `pr.json`; `real-a11y diff base.json pr.json`. Then the same pair of
    captures without the `"id"`

## Expected

- **1** — the scoped tree is `main` with `heading "Checkout" (level 1)`,
  `heading "Payment" (level 3)` and `form "Card"` > `textbox "Name"`,
  `button "Pay"` under it. Each line is a line of the whole tree, less the
  indentation of what `main` sat under. No `banner`, no `contentinfo`
- **2** — `#plain` prints `paragraph "Fine print"` and `link "Terms"` from the
  left margin: a bare `<div>` has no line of its own. `--root body` prints the
  whole tree, byte for byte what no `--root` prints
- **3** — the outline is `h1 Checkout` with `h3 Payment` under it; the list is
  the one link, `Terms`, not `Home`
- **4** — the whole-page audit exits `1` with `no-unlabeled-interactive` (the
  header's button), `image-alt` and `heading-order`. The scoped one exits `0`,
  starts with `  Root: main`, and reports `heading-order` alone. Its JSON
  carries `"root": "main"` on the page (the whole-page JSON has no `root`
  key), and the `heading-order` finding's `fingerprint` differs from the
  whole-page run's: a baseline of one never accepts the other
- **5** — the tree section is `contentinfo` > `img`. The findings, under a
  `Root: footer` line, are `image-alt` and the two the footer cannot satisfy,
  a missing `<h1>` and a missing `<main>`; the header's unlabeled button is not
  among them
- **6** — each exits `2` and prints no tree. The first says
  `no element matches --root "#nope" on the page`, the second
  `--root "(((" is not a valid CSS selector`. The audit reports the page as
  failed with the same message, and never `No accessibility issues found.`
- **7** — both exit `2` before a browser opens, with a reason rather than
  "Unknown option". `snapshot`: it reads each page at its own
  `urls[].rootSelector` and can't apply one `--root` across the set. `click`:
  it acts on the whole page, and `--nth` picks between matches
- **8** — no warning on stderr. `fallback` has `"root": "main"`, an `id` ending
  `#⟨main⟩` and step 1's scoped tree; `own` has `"root": "#plain"`, an `id`
  ending `#⟨#plain⟩` and step 2's tree; `whole` has `"root": "body"`, an `id`
  with no suffix and the whole tree. Only `whole` carries the header's
  finding. The markdown prints `` Root: `main` `` under the `fallback` heading
  and no `Root:` line under `whole`
- **9** — the same roots on the same pages, and every fingerprint equal to
  step 8's for that page: one route, one root, one identity, whichever
  command read it. With `--root footer` all three pages report
  `"root": "footer"` and step 5's findings: a typed root overrides each
  page's own for the run
- **10** — the first prints the scoped tree (`defaults.root` is `tree`'s
  default `--root`), the second the whole one
- **11** — with the shared `id` the diff joins the two captures and warns
  `a page was captured at a different root on each side: fallback (body → main)`,
  in the report too (`notes` in `--format json`). Without it the diff reports
  one page removed and one added, and no note: a page read at a root is a
  different page from the whole document at its URL

## Why this exists

The move to Chromium's tree took `--root` away from every command but `tabs`,
because a whole-document read had no subtree to hand back. A config's
`rootSelector` kept loading and was warned about and ignored, so an audit
that had been scoped to a component started reporting the whole page. The
read can now be cut at an element, and this row is the check that the flag
came back as a scope and not as a filter over printed lines.

A scoped read fails quietly in both directions. Too wide, and `--root main`
reports the header's button (4). Empty when it should have failed, and a CI
job that mistyped its selector passes over nothing: (6) must exit `2`, never
`0` with `No accessibility issues found.`

(8) and (9) are the pair that drifts. `audit` and `snapshot` resolve their
pages in one place so that one route gets one root and one identity from
both; a finding accepted in a baseline written by `snapshot` must be the
finding `audit` reports. The root is in the page's id because the two
captures hold different findings: joined silently, everything outside the
smaller root would read as fixed or as new (11).

(7) is deliberate. `snapshot` is a record of its page list, and a `--root`
typed for one run would re-key every page in the artifact. The act commands
target by role and name on the whole page.

## Notes

`packages/cli/e2e/root.e2e.test.ts` and the `--root` block of
`config.e2e.test.ts` pin the same answers in-repo against real Chromium, on
`data:` URLs, where a page's id starts from its name rather than its path.
What a scoped native tree holds (Chromium's own controls, frames, `aria-owns`,
a root behind an open modal) is R55's subject, through the Playwright adapter:
the CLI runs the same read. `heading-order` and `landmark-structure` judge the
tree they are given, so a root with no `<h1>` or `<main>` inside it reports
them missing.
