---
"@real-a11y-dev/mcp": minor
---

`rootSelector` reads one element instead of the whole page on the tools that read Chromium's accessibility tree: `audit_page`, `inspect_page`, `get_semantic_tree`, `get_heading_outline`, `list_elements`, `checkpoint_findings` and `checkpoint_tree`.

```json
{ "rootSelector": "#checkout" }
```

```
Scoped to rootSelector "#checkout": that element and what it holds, not the whole page.

form "Card"
  textbox "Name"
  button "Pay"
```

**Breaking change: a `rootSelector` these tools used to drop is now applied.** Since the move to Chromium's tree they declared no such parameter, and the SDK drops a parameter a tool does not declare: the call read the whole page, and nothing said the selector had been ignored. A client that still sends one now gets that element's tree and findings, and a tool error when the selector matches nothing. `diff_findings` against an imported artifact that carries a root changes too (under the checkpoints, below).

**Migration:** remove `rootSelector` from every call that means the whole page. A call without it returns byte for byte what it did.

- **Every line of a scoped tree is the whole tree's line.** The page is read whole and cut at the element, so roles, names and withheld values are what an unscoped read prints, `REAL_A11Y_REDACT_INPUT=1` included. The selector is `document.querySelector`'s: the first match in the page's own document, never inside an `<iframe>` or a shadow root. What is inside follows Chromium's tree, so a `<video controls>`'s buttons, an `<iframe>`'s document and what the root owns through `aria-owns` come with it.
- **A scoped result says so.** It opens with the `Scoped to rootSelector "…"` line, so one region's findings never read as the page's. A selector that names the document's own `<body>` or `<html>` is the whole page and prints no such line.
- **A selector that names nothing is refused**, as a tool error that names it and says what to pass: `rootSelector "#nope" matched no element on the page. …`. So is one that is not valid CSS, and a page that keeps replacing the element while it is read. It is never read as the whole page.
- **A root with nothing in the tree reads empty, and says why.** An element hidden from assistive technology, an inert one, one behind an open modal dialog and an empty one open with `Scoped to rootSelector "#toast", which has nothing in the accessibility tree (the element is empty, hidden, inert, or behind an open modal dialog), so nothing was read.`
- **The scope never widens.** An overlay mounted outside the root is not in a scoped read.
- **An audit of one element skips the two checks it can't make.** `audit_page` and `inspect_page` list `Skipped: Not checked: Missing <h1> — the tree was read from one element, …` and the same for `<main>` instead of reporting them, since the page may have both outside the root.
- **The act tools still find their target on the whole page.**

**Checkpoints remember their root, and the diffs read at it.** `diff_findings` and `diff_tree` take no `rootSelector` of their own.

- `checkpoint_findings { rootSelector }` records the root on the page (`root` in an export, and part of the page's `id`, as the CLI's `--root`), so a checkpoint of one region and one of the whole page are two pages. `diff_findings` reads the current page at the checkpoint's root and compares the same element. When no element matches it, the diff is refused rather than answered with `0 new`.
- **This changes `diff_findings` against an imported artifact that carries a root**, the CLI's included. It used to compare that artifact with the whole page and print `NOTE: scope changed`, with every finding outside the root arriving as NEW. It now reads the page at the artifact's root. For the old comparison, save a whole-page checkpoint and pass the two to `diff_checkpoints`, which still compares any two checkpoints and still prints the note.
- `checkpoint_tree { rootSelector }` is back, after 0.1.0-beta.6 removed it, with a different mechanism: it cuts Chromium's tree, where the old one ran an in-page walk. `diff_tree` then compares that same element, so a step's diff is the region's and not everything else the click touched. A root that is hidden until the step shows it works: the checkpoint is of an empty tree and the diff is what appeared. When the step removed the element, `diff_tree` says `The element the checkpoint is scoped to (rootSelector "#promo") is no longer on the page, …`, keeps the checkpoint, and is not an error; a navigation still gets the navigation answer.

A truncated result now names `rootSelector` as a way to read less: ``Pass a `rootSelector` to read one region of the page instead of all of it.`` `get_tab_order` and `start_timeline` keep their own `rootSelector`, which starts an in-page walk at the element and defaults to `body`.
