---
id: R15
suite: regression
scenario: "Testing pkg — /playwright entry: attach(), snapshots, assertions, navigation survival, Frame + native tree"
area: Testing
type: Automated
priority: P0
status: Active
validFrom: "testing ≥ 0.1.0-beta.11 (the ./playwright subpath export). Step 8, `treeSnapshot()` on a handle from `attach(page, { tree: "native" })`: any release with the `tree: "native"` option. Step 10 is from the release that dropped `listByRole` from the bundle — on earlier releases `__realA11y__.listByRole` is still present, which is the old surface rather than a failure. `browser` is PRIVATE from this release on, so there is no browser version to pin or install — assert against `@real-a11y-dev/testing` only. Its page-bundle is now INLINED into this package as source text rather than read from disk, so step 10's direct `__realA11y__` reach is unchanged but there is no bundle file beside testing's dist to look for. Step 11 (strict mode on the DOM tree): testing ≥ 0.1.0-beta.23; before it, `attach(page, { redactInput: true })` throws, which is the old surface rather than a failure. Steps 12 and 13, and step 8's `attach(page)` reading Chromium's tree: testing ≥ 0.1.0-beta.27, where the native tree became the default; before it `attach(page)` is the DOM tree, `tabSequenceSnapshot()` on a native handle throws, and Firefox reads the DOM tree, which is the old surface rather than a failure. `tree: "dom"` works on every release."
validUntil: ""
expected: "the DOM tree's attach works on a CSP-strict page; handle survives goto(); Frame attach with tree dom audits iframe content, and without it is refused; bad rootSelector throws; attach(page) reads Chromium's tree, walks the page for the tab sequence and the DOM view only when asked, and is refused outside Chromium; the bundle is also callable directly as __realA11y__ (the Trusted-Types path), and listByRole is no longer among its exports"
twin: D5
covers:
  - packages.@real-a11y-dev/testing
  - packages.@real-a11y-dev/browser
notion: "https://app.notion.com/p/3aa1c354b0b5810ca701c8255a966b30"
---

## Steps

From a scratch project with the packed tarball installed:

```bash
pnpm --filter @real-a11y-dev/testing test:e2e
```

1. `attach(page, { tree: "dom" })` on an ordinary page
2. `attach(page, { tree: "dom" })` on a page with a **strict CSP** (`script-src 'self'`)
3. Snapshot helpers through the handle: tree, outline, tab sequence
4. The assertions through the handle
5. `await page.goto(<another url>)`, then reuse the **same** handle
6. `attach(frame, { tree: "dom" })` on a `Frame` — audit the iframe's own
   content. Then `attach(frame)`, with no `tree` option
7. `attach(page, { rootSelector: '#nope' })`, with and without `tree: "dom"`
8. `treeSnapshot()` on a handle from `attach(page)`, the default, and from
   `attach(page, { tree: "native" })`
9. Type a sentinel into a field, then take every snapshot the handle offers
10. Reach the bundle **directly**, the way a Trusted-Types page has to: evaluate the
    IIFE, then call `globalThis.__realA11y__.treeSnapshot(document.body)` and one
    `assert*` helper without going through `attach()`. Also confirm
    `__realA11y__.listByRole` is **absent**
11. On a page with a `contenteditable` composer whose text names a heading around
    it (`<h2>Draft: <span contenteditable>…</span></h2>`) and a button
    (`aria-labelledby` pointing at it), write a sentinel into the composer, then
    `attach(page, { tree: "dom", redactInput: true })` — the DOM tree — and
    take every snapshot the handle offers, plus one failing `assert*`
12. On a fresh page, `attach(page)`, then `treeSnapshot()` and one `assert*`,
    then `tabSequenceSnapshot()` and `treeSnapshot({ mode: "dom" })`, reading
    `typeof globalThis.__realA11y__` in the page after each
13. In a Firefox and a WebKit project, `attach(page)`, then
    `attach(page, { tree: "dom" })` and its tree snapshot

## Expected

- **2** — works. The bundle is injected in a way a page CSP cannot block; if this
  fails, every CSP-strict site is unusable and most real apps are CSP-strict
- **5** — the handle **survives navigation** and reports the new page, rather than
  silently reporting the old one or throwing
- **6** — audits the iframe's content, not the host's. Without `tree: "dom"`
  it rejects, saying to attach to the page, whose tree holds the frame's
  document, or to pass `{ tree: "dom" }`
- **7** — throws a clear error naming the selector, with either tree. Never a
  silent empty tree, which reads as "clean page"
- **8** — both return Chromium's own tree, the same text, reaching UA-shadow
  media controls
- **9** — the sentinel appears in no snapshot
- **11** — the sentinel appears in no snapshot and no assertion message; the
  heading and the button print `"[redacted]"` in the tree snapshot and the tab
  sequence alike, while the same handle without the option prints the
  sentinel in both names. Strict mode used to be native-only and threw here
- **12** — `"undefined"` until the tab sequence is asked for, then
  `"object"`: the native handle injects nothing until it walks the page. The
  tab sequence and the DOM view each print what a `{ tree: "dom" }` handle on
  the same page prints for them
- **13** — `attach(page)` rejects in both, saying Playwright opens a CDP
  session only in Chromium and to pass `{ tree: "dom" }`. With it, the tree
  snapshot is the DOM tree
- **10** — the direct calls work: `__realA11y__` is a published surface, not an
  internal of `attach()`, and evaluating the IIFE is the documented escape hatch
  where `addScriptTag` is blocked. `listByRole` is gone from it as of
  **browser ≥ 0.1.0-beta.12** — category listing runs in Node now, so the in-page
  copy shipped into every audited page for nobody. On an earlier release it is
  present; that is the old surface, not a fail

## Why this exists

`attach()` is the integration most likely to be adopted by people already running
Playwright, so it meets the widest variety of real pages.

The three failure modes here are all _quiet_:

- **CSP** (2) — fails only on real sites, never on the fixture someone tests with.
- **Navigation survival** (5) — a stale handle reports the previous page as if it
  were current; the test passes and describes nothing.
- **Bad root** (7) — an empty tree with no error is indistinguishable from a perfect
  page. Every assertion passes.

(12) and (13) pin what the native default costs where it can't read. The
tab sequence exists only in the page, so the native handle walks it there,
but no sooner: a handle that never asks leaves the page untouched. And the
native read needs Chromium, which CI's e2e suite is the only engine of, so
the Firefox and WebKit refusal is checked here, against the tarball, or
nowhere in a real browser.

(10) closes a gap this suite had: every other step reaches the bundle _through_
`attach()`, so nothing checked the surface a Trusted-Types page actually has to use.
That let `listByRole` sit in the bundle with no caller across a whole migration —
the export names are resolved dynamically at both call sites (`ra[fn]`), so no type
connected them and no test named them. `packages/browser/src/page-bundle.test.ts`
now pins the list in-repo; this step is the from-the-tarball half, which is where a
bundling or export-map mistake would show up instead.

## Notes

Step 10 added when `listByRole` was dropped from the injected bundle
(browser 0.1.0-beta.12). It had no in-page caller: `real-a11y list` and the MCP's
`list_elements` both run the listing in Node over Chromium's tree, and the only
bundle exports the CLI/MCP still dispatch on are `checkpointTree` and
`diffSinceCheckpoint`. Removal took the bundle 9.96 → 9.59 kB gzipped, back under
the 10 KB budget that had been raised to 11 KB one release earlier to fit its
empty-category text. Six other exports are also uncalled in-repo (`findByRole`,
`findAllByRole`, `getOutline`, `getTabSequence`, `linearize`, `A11yAssertionError`)
but were KEPT — measured: dropping all six saved a further 0.07 kB, because what
stays pulls them in anyway, so seven breaking removals bought nothing.
