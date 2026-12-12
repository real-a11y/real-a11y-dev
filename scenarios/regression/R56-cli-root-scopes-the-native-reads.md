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
expected: "`--root` on audit / inspect / tree / outline / list prints the element's own row and what it holds, each line the whole tree's line; a bare <div> prints what it holds from the margin; findings outside the root leave the report and a scoped report names its root; a selector that matches nothing, or is not CSS, exits 2 naming it and never prints an empty tree; a config route is read at its rootSelector, else defaults.root, by audit and snapshot alike, and the root is part of the page's id; a root with nothing in the tree reads as empty with a warning on stderr, and `html` reads the whole page under the whole page's identity; JUnit and JSON Lines say which root a page was read at; `diff` says when a root change split a page in two; `--update-baseline` writes nothing from a run with a failed page, and `diff` lists a failed capture as not compared, never as a page removed; a root with no <h1> or <main> skips those two checks instead of reporting them, and passes `--fail-on warning`; `snapshot --root` and `click --root` exit 2 with the reason"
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
12. Change the second entry's `rootSelector` to `#gone` and run
    `real-a11y snapshot -o out.json`, then `real-a11y audit`. Put it back
13. `real-a11y tree <url> --root head --no-config`, then
    `real-a11y audit <url> --root head --no-config`
14. `real-a11y audit <url> --root html --no-config --format json`, and
    compare with step 4's whole-page JSON
15. With the config from step 8: `real-a11y snapshot --format junit` and
    `real-a11y snapshot --format jsonl`
16. Remove the config. Run
    `A11Y_PAGES='[{"name":"Shop","url":"<url>","rootSelector":"main"}]' real-a11y audit --format json`
17. With the config from step 8: `real-a11y snapshot --update-baseline`, and
    add a `"note"` to one entry of `.a11y-baseline.json`. Change the first
    entry's `rootSelector` to `#gone` and run `--update-baseline` again
18. Give `<body>` the class `app` in the page. With one entry
    `{ "name": "App", "url": "<url>", "rootSelector": "body.app" }`, snapshot
    to `base.json`. Take the class off `<body>`, snapshot to `pr.json`, and
    run `real-a11y diff base.json pr.json`
19. `real-a11y audit <url> --root "#plain" --fail-on warning --no-config`,
    then the same with `--format json`. With one entry
    `{ "name": "Plain", "url": "<url>", "rootSelector": "#plain" }`, snapshot
    twice, to `base.json` and `pr.json`, and run
    `real-a11y diff base.json pr.json`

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
- **5** — the tree section is `contentinfo` > `img`. Under a `Root: footer`
  line the one finding is `image-alt`; the header's unlabeled button is not
  there. Two `Skipped: Not checked: Missing <h1>` / `<main>` lines follow it,
  each ending `Read the whole page to check.`, and the total is `1 issue`:
  the footer can't say the page lacks an `<h1>` or a `<main>` (19)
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
  one page removed and one added: a page read at a root is a different page
  from the whole document at its URL. It says that is why, in the same two
  places: `… captured at a different root on each side, so the two captures
  are compared as different pages: fallback (body → main)`
- **12** — both exit `2`. The page is an `error` entry whose message is
  `no element matches rootSelector "#gone" on the page`, with a hint that
  names the entry's `rootSelector` and `defaults.root`. Neither says
  `--root`: nobody typed one, and `snapshot` would refuse it
- **13** — `<head>` exists and has nothing in the accessibility tree. The
  tree is empty, exit `0`, and stderr says
  `warning: --root "head" has nothing in the accessibility tree (the element
  is empty, hidden, inert, or behind an open modal dialog), so nothing was
  read.` The audit prints the same warning, `No accessibility issues found.`
  and the two `Skipped:` lines of step 19, and exits `0` at any `--fail-on`:
  the warning is the result
- **14** — the whole page's report: no `root` key, the same findings, and
  every `fingerprint` equal to step 4's whole-page run. `html` names the
  document, so it is not a second identity for the same tree
- **15** — the JUnit suites are `fallback (root: main)`, `own (root: #plain)`
  and `whole`. Each JSON line of a scoped page carries `"root"`; `whole`'s
  lines have no `root` key
- **16** — one page with `"root": "main"` and `heading-order` alone, as
  step 4's scoped run
- **17** — the first run writes the baseline. The second exits `2` with
  `--update-baseline wrote nothing: 1 of 3 pages could not be read`, the
  failed page's name and `no element matches rootSelector "#gone" on the
  page` under it, and no `baseline …: +N new, -N stale` line. The file is
  byte for byte what it was, the note included
- **18** — `base.json`'s page has the id `/shop` and no scope (the selector
  named the document's own `<body>`, so the page was read whole); `pr.json`'s
  is an `error` page with the id `/shop#⟨body.app⟩`. The diff lists one page,
  not compared, with the failure as its reason: no page removed, none added,
  `0 fixed`, and no note about a root or about different routes
- **19** — exit `0`, under `--fail-on warning` too. The report is
  `  Root: #plain`, then
  `  Skipped: Not checked: Missing <h1> — the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.`,
  the same line for `<main>`, and `No accessibility issues found.` The page
  has both, in `<main>`, outside the root. The JSON has `summary.total` `0`,
  no finding, and a `skipped` array of two entries, each with
  `"reason": "scoped"`. The diff of the two captures exits `0` and says
  nothing about either check: no `not compared` line, since neither capture
  could hold the finding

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

(13) to (16) are the quiet failures a review of the first cut found. A root
that exists but holds nothing (hidden, or a mount point not yet rendered)
read as a clean page with no word of why (13). `--root html` printed the
whole tree under a scoped label and a second identity, so a baseline of the
whole page stopped matching its own findings (14). JUnit, SARIF and JSON
Lines never said which root a page was read at, so a root's result read as
the page's (15). And `A11Y_PAGES` dropped `rootSelector` and read the page
whole (16). A root change that splits a page in two (11) had no explanation
on screen but a list of unmatched pages.

(17) and (18) are what a failed page did before a root could fail one. A
root stops matching the day someone renames the element, which makes a failed
page an ordinary event rather than an outage. `--update-baseline` rebuilt the
baseline from a run that could not read the page, dropped every finding
accepted there with its notes, and then exited `2` (17). A selector that used
to name `<body>` keys its failed capture on the selector and its good one on
the route, so the pair never met in a diff: the good capture read as a page
removed with every finding fixed, in the PR that broke the read (18).

(19) is what a scoped audit said about the page it had not read. Two rules
report an absence, a missing `<h1>` and a missing `<main>`, and a tree cut at
`#plain` holds neither while the page has both. The first cut reported them
missing, so every root that was not the page's `<main>` carried two false
findings and failed `--fail-on warning`, an empty root among them (13). They
are skipped now, as they are behind a modal dialog (R5), with the reason on
each skip so a diff can tell the two apart: under a dialog the note is worth
printing every time, and at a root both captures chose it is the steady state.

## Notes

`packages/cli/e2e/root.e2e.test.ts` and the `--root` block of
`config.e2e.test.ts` pin the same answers in-repo against real Chromium: on
`data:` URLs, where a page's id starts from its name rather than its path,
and on a served `/shop` for the ids a route gets.
What a scoped native tree holds (Chromium's own controls, frames, `aria-owns`,
a root behind an open modal) is R55's subject, through the Playwright adapter:
the CLI runs the same read. The testing package's twin of step 19 is R13's
step 12.
