---
id: R58
suite: regression
scenario: "CLI — `--exclude` and the config's `exclude` leave a subtree out of every read, and the output says what went"
area: CLI
type: Automated
priority: P1
status: Active
validFrom: "cli ≥ 0.1.0-beta.17. On 0.1.0-beta.16 and older `--exclude` is an unknown option and `exclude` an unknown config key: the old behaviour, not a fail. The read and the cut are `browser`'s and `core`'s, which are PRIVATE and bundled into the CLI, so assert against the built bin."
validUntil: ""
expected: "`--exclude` on audit / inspect / tree / outline / list / tabs takes every match and all it holds out of the read; each selector prints an `Excluded: <selector> (<n> elements)` line, `(0 elements)` for one that matched nothing; `tabs` numbers the stops that are left with no gap; an audit still speaks for the page, so a page whose only <h1> was left out is reported as missing one; a name computed from excluded content is kept; a selector that is not CSS exits 2; an act command refuses a target inside an excluded element, saying why; a page's `exclude` adds to `defaults.exclude`, and a typed `--exclude` replaces only the default; `snapshot --exclude` exits 2 with the reason and the artifact records the config's list; `diff` says when the two sides left out different things; this project's own panels are out of `tree` and `tabs` alike, unasked"
twin: D2
covers:
  - cli.commands.audit.flags.--exclude
  - cli.commands.inspect.flags.--exclude
  - cli.commands.tree.flags.--exclude
  - cli.commands.outline.flags.--exclude
  - cli.commands.list.flags.--exclude
  - cli.commands.tabs.flags.--exclude
  - cli.commands.interact.flags.--exclude
  - cli.commands.click.flags.--exclude
  - cli.commands.type.flags.--exclude
  - cli.commands.focus.flags.--exclude
notion: ""
---

## Steps

Serve this page as `http://localhost:<port>/orders`:

```html
<!doctype html>
<html lang="en">
  <title>Orders</title>
  <body>
    <div id="app">
      <header><a href="/">Home</a></header>
      <main>
        <h1>Orders</h1>
        <button type="button" aria-labelledby="mock-title">+</button>
      </main>
      <footer><a href="/privacy">Privacy</a></footer>
    </div>
    <aside id="dev-overlay" aria-label="Dev tools">
      <h2 id="mock-title">Mock responses</h2>
      <button type="button">Switch variant</button>
      <button type="button"></button>
    </aside>
  </body>
</html>
```

With no `a11y.config.json` in the directory:

1. `real-a11y tree <url>`, then the same with `--exclude "#dev-overlay"`
2. `real-a11y outline <url> --exclude "#dev-overlay" --exclude ".gone"`, then
   with `--format json`
3. `real-a11y tabs <url> --exclude "#dev-overlay"`
4. `real-a11y audit <url>`, then the same with `--exclude "#dev-overlay"`
5. `real-a11y audit <url> --exclude h1`
6. `real-a11y tree <url> --exclude "(("` and the same on `tabs`
7. `real-a11y click <url> --role button --name "Switch variant" --exclude "#dev-overlay"`,
   then `--name "Nope"` instead
8. `real-a11y tree <url> --root "#dev-overlay h2" --exclude "#dev-overlay"`
9. `real-a11y snapshot <url> --exclude "#dev-overlay"`

Then, with one entry `{ "name": "Orders", "url": "<url>" }` in
`a11y.config.json`:

10. `real-a11y snapshot -o base.json`. Add `"exclude": ["#dev-overlay"]` to the
    entry and `"defaults": { "exclude": [".gone"] }`, then
    `real-a11y snapshot -o pr.json` and `real-a11y snapshot --format md`
11. `real-a11y diff base.json pr.json`, then `real-a11y diff pr.json pr.json`
12. `real-a11y audit --format json`, then `real-a11y audit --exclude footer --format json`,
    and read each page's `exclude`
13. Replace `id="dev-overlay"` with `data-real-a11y-panel` in the page. Run
    `real-a11y tree <url> --no-config` and `real-a11y tabs <url> --no-config`

## Expected

- **1** — the second tree opens with `Excluded: #dev-overlay (1 element)` and a
  blank line, and has no `Dev tools`, `Switch variant` or heading
  `Mock responses`. The button in `main` is still `button "Mock responses"`:
  its name comes from the overlay, and a screen reader still says it. Every
  other line is the first tree's
- **2** — `Excluded: #dev-overlay (1 element)`, `Excluded: .gone (0 elements)`,
  a blank line and `h1 Orders`, exit `0`. The JSON page has
  `"exclude": [{ "selector": "#dev-overlay", "elements": 1 }, { "selector": ".gone", "elements": 0 }]`
- **3** — three stops, numbered `01` to `03`: `Home`, the button, `Privacy`
- **4** — the first exits `1` on the overlay's unlabeled button. The second
  exits `0` with the `Excluded:` line above `No accessibility issues found.`
- **5** — `Missing <h1>` is reported, and there is no `Skipped:` line: the read
  is the page's, less what was left out
- **6** — both exit `2` with `exclude "((" is not a valid CSS selector`
- **7** — exit `2`: `button "Switch variant" is inside what --exclude leaves
  out`. `Nope` gets the ordinary `no button "Nope" in the page`, with no word
  about `--exclude`
- **8** — exit `2`: the root `names an element inside what exclude leaves out`
- **9** — exit `2` before a browser opens: `snapshot takes no --exclude`, with
  a hint that names `defaults.exclude` and `urls[].exclude`
- **10** — `base.json`'s page has no `exclude`. `pr.json`'s lists `.gone` (0)
  and `#dev-overlay` (1), has no `Dev tools` in its tree, and keeps the `id`.
  The markdown prints an `Excluded:` line for each under the page's heading
- **11** — stderr and the report say `a page was captured with different
  content excluded on each side: Orders (nothing → #dev-overlay, .gone)`. The
  artifact against itself says nothing about it
- **12** — the first lists `.gone` then `#dev-overlay`. The second lists
  `footer` then `#dev-overlay`: the typed flag replaced the default, and the
  page's own list stayed
- **13** — neither prints the panel, and neither prints an `Excluded:` line

## Why this exists

A page under development holds things that are not the page. Before this flag a
dev overlay's headings, landmarks and unlabeled buttons were the app's
findings, and `--root "#app"` was no way around it: a scoped audit can't say
the page has no `<h1>`.

What can go wrong is silence. A read that leaves something out and doesn't say
so reads as a clean page (2, 4), a selector that stopped matching looks like
one that worked (2), and two captures with different lists read as a page that
lost content (11). So the count is on every output, the zero included.

(5) is the difference from `--root`, whose missing-`<h1>` check is skipped
(R56). (13) holds the two producers to one answer: the in-page walk already
left this project's panels out, and Chromium's tree did not.

## Notes

`packages/cli/e2e/exclude.e2e.test.ts` pins the same answers in-repo against
real Chromium, and `packages/browser/e2e/native-exclude.e2e.test.ts` the cut
itself: frames, shadow hosts, `aria-owns`, an excluded open modal, and focus
inside what was left out.
