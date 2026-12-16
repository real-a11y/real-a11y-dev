---
id: R54
suite: regression
scenario: "Testing pkg — the Playwright handle's `recordTimeline` records the timeline in a real Chromium page, and keeps what came before a navigation"
area: Testing
type: Automated
priority: P1
status: Active
validFrom: "testing ≥ 0.1.0-beta.25. The recorder is `browser`'s timeline bundle, which is PRIVATE and bundled into `/playwright`, so assert against the published package only."
validUntil: ""
expected: "the delete-draft flow prints focus / click / announce / focus (none) / focus / announce, the jsdom twin's lines (no click line before testing 0.1.0-beta.26); `{ tree: 'dom' }` records the same lines in the page; a link that navigates keeps the lines before it and ends with the navigation note; `redactInput: true` on attach withholds a name built from typed text, and nothing typed reaches a line; a root that matches nothing rejects"
covers:
  - packages.@real-a11y-dev/testing
notion: "https://app.notion.com/p/4241c354b0b5811ebbecf60e58e1166e"
---

## Steps

From the packed tarball in a scratch `@playwright/test` project (Chromium),
serve this page as `/drafts` with `<meta charset="utf-8">`, and a `/next`
holding `<main><h1>Next</h1></main>`:

```html
<main>
  <ul><li id="row">Quarterly report <button id="del">Delete draft</button></li></ul>
  <button id="new">New draft</button>
  <a href="/next">Next page</a>
  <label>Search <input id="q"></label>
  <button aria-labelledby="q">x</button>
  <p role="status" id="status"></p>
</main>
<script>
  document.getElementById("del").addEventListener("click", () => {
    const status = document.getElementById("status");
    status.textContent = "Deleting…";
    setTimeout(() => {
      document.getElementById("row").remove();
      setTimeout(() => {
        document.getElementById("new").focus();
        status.textContent = "Draft deleted.";
      }, 20);
    }, 20);
  });
</script>
```

1. `const a11y = await attach(page)`, `const t = await a11y.recordTimeline("main")`,
   click "Delete draft", wait for "Draft deleted.", then `(await t.stop()).text`
2. Step 1 with `attach(page, { tree: "dom" })` (with `{ tree: "native" }`
   before testing 0.1.0-beta.27, when step 1 read the DOM tree)
3. `recordTimeline("main")`, click "Next page", wait for `/next`, then `stop()`
4. `attach(page, { redactInput: true })`, `recordTimeline()` (with
   `{ interactions: true }` before testing 0.1.0-beta.26), type `hunter2`
   into Search, press Tab, then `stop()`
6. Step 1 with `recordTimeline("main", { interactions: false })`
   (testing ≥ 0.1.0-beta.26)
5. `recordTimeline("#missing")`

## Expected

- **1** — exactly (without the `click` line before testing 0.1.0-beta.26):
  ```
  focus     button "Delete draft"
  click     button "Delete draft"
  announce  status "Deleting…"
  focus     (none)
  focus     button "New draft"
  announce  status "Draft deleted."
  ```
  and `stop()` again resolves to the same object
- **2** — the same lines: the recorder runs in the page whichever tree
  the handle reads
- **3** — `focus     link "Next page"`, `click     link "Next page"` (absent
  before testing 0.1.0-beta.26) and then
  `(a navigation ended the recording; the lines above came before it)`
- **4** — no `hunter2` anywhere; the last line is `focus     button "[redacted]"`,
  with a `type      textbox "Search"` line before it
- **5** — rejects with
  `@real-a11y-dev/testing/playwright: recordTimeline: root selector "#missing" matched no element on the page.`
- **6** — step 1's lines without the `click` line: `{ interactions: false }`
  reaches the page's recorder

## Why this exists

The `/playwright` entry is the only published place this recorder reaches
from Node outside the CLI, and it carries the recorder's in-page bundle as
text inlined at build time. A build that tree-shook it away, or inlined a
path instead, fails only at runtime in a consumer's install, which is what
step 1 against the packed tarball catches. Step 3 only passes if the lines
leave the page as each step settles, rather than at `stop()`.

## Notes

Compare the lines with the jsdom twin, R49, and with the CLI's, R51 (whose
`click` moves no focus, so it prints no `focus button "Delete draft"` line).
Where jsdom and Chromium differ for the same interaction, Chromium is right.
