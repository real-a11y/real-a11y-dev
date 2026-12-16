---
id: R20
suite: regression
scenario: "React inspector in the example app — mount, mode switching, picker, late-mounted root"
area: React/Inspector
type: Manual
priority: P1
status: Active
validFrom: "react ≥ 0.1.0-beta.11 · inspector ≥ 0.1.0-beta.11. Run via `pnpm --filter @real-a11y-dev/example-react-app dev`"
validUntil: ""
expected: "panel renders in-app; mode prop switches the view; picker works; a root that mounts later still populates"
twin: D7
covers:
  - packages.@real-a11y-dev/react
  - packages.@real-a11y-dev/inspector
notion: "https://app.notion.com/p/3aa1c354b0b581a1a986c736aa69c290"
---

## Steps

```bash
pnpm --filter @real-a11y-dev/example-react-app dev
```

1. Load the app — does the inspector panel render in-page?
2. Switch the `mode` prop across its values; confirm the view changes
3. Change `mode` **at runtime** (not just at mount)
4. Use the element picker: pick an element in the app, land on the right tree node.
   Pick something that reacts before `click` — a dropdown trigger, a focusable input —
   and confirm the app itself does not react: nothing opens and focus does not move
5. Mount a component **after** the panel is already up (behind a toggle or a lazy
   route) — does its subtree appear?
6. Mount the inspector's own root late, after first paint, in both orders:
   - **6a** — the root first, then the navigator;
   - **6b** — the navigator first, with the observed root mounting after it (behind a
     loading state)
7. Change props that feed the navigator and confirm it re-reads
8. Open the browser console throughout
9. Give an element in the app a name far wider than the panel (a long link text): does
   it end in "…" with no sideways scroll, and show in full on hover? Give a button with
   a long name `aria-pressed="true"` and narrow the floating panel to its 260px minimum:
   does PRESSED still show whole? Open the toolbar's **⚙** and turn on **Show full
   names**: does the tree widen and scroll sideways? Change `theme`, which remounts the
   navigator: is it still on? Then pass `defaultShowFullNames` and reload: does the
   panel start that way?
10. Open a menu or a disclosure in the app. Do the button's row and the new rows flash,
    then keep a coloured edge, with _changed_ and _new_ tags, and does the bar under the
    tree count them and list what went? Press `Alt`+`N` in the tree: does it go from
    change to change? With a screen reader on, is "… in the tree" said after the click,
    and nothing as you type in a field that filters a list? Press **⎌**, change several
    things one after another: do they all stay marked until **⎌** is pressed again?
    Then pass `markChanges={false}`: does nothing mark until **⎌**?
11. With `floating`, pass `theme="dark"`, then `theme="light"`, then leave `theme` at
    `"auto"` and switch the OS (or DevTools' Rendering tab) between light and dark. Each
    time, does the frame, its title bar and the title change with the tree?
12. Press **Delete account** to open the confirmation `<dialog>` (`showModal()`). Is
    the floating panel still on top, and do its Collapse button, its rows and Tab all
    reach it? Drag it: does the tree stay put rather than re-read? Close the dialog
    with **Cancel**, then again with `Escape`: does the panel come back, working, each
    time?
13. With `floating`, leave the mouse alone: Tab to **Move panel** and press the arrow
    keys, Shift+arrows and Home; Tab to **Resize panel** and do the same; then click
    each one a few times. In DevTools' device mode with touch, drag the title bar with a
    finger. Does a screen reader name the landmark by the title bar's text, and read
    **Panel contents** as expanded, then collapsed, when you toggle it?

## Expected

- **1** — renders in-app with no extra setup beyond the documented drop-in
- **2/3** — the `mode` prop switches the view, including after mount. A prop honoured
  only on first render is a bug that looks like a working feature
- **4** — the picker resolves to the correct node, and picking does not activate it.
  Before `inspector 0.1.0-beta.12` only the `click` was cancelled, so on a run against
  an earlier release a menu opening here is the known defect, not a new one
- **5/6** — a root or subtree that mounts later still populates. It must not require a
  remount or a manual refresh. Through react 0.1.0-beta.19 the navigator read
  `root.current` while rendering, before a root that mounts after it exists, so on a run
  against one of those releases an empty panel in **6b** is the known defect the beta.19
  dogfood filed, not a new one (twin: D7 step 6). react 0.1.0-beta.20 reads
  the ref after every commit, and a unit test now pins 6b as well
- **7** — live prop changes are reflected
- **8** — no errors, and specifically no hydration warnings
- **9** — from inspector and react 0.1.0-beta.21, a long name never scrolls the panel
  sideways unless **Show full names** is on, and a key state such as PRESSED is never
  cut off: a row too narrow for it scrolls the tree sideways, alone. Earlier releases widen the tree for every long
  name and have no ⚙
- **10** — from inspector and react 0.1.0-beta.23, every update marks what it changed,
  what a click brought is said once and typing is not read out, and **⎌** keeps
  everything since it was pressed marked. Earlier releases mark nothing until **⎌**,
  and then with a `+`/`~` column and a list under the tree
- **11** — from react 0.1.0-beta.27, the frame is dark whenever the tree is, and light
  whenever it is light, with a readable title and collapse glyph in both. Earlier releases
  draw a white frame and title bar around a dark tree
- **12** — from react 0.1.0-beta.27, the example passes the open dialog as
  `container`, so the panel sits inside it, reachable by mouse, keyboard and screen
  reader, and returns to `<body>` when the dialog closes, remounted. Earlier releases
  have no `container`: the dialog makes the panel inert, as the HTML Standard requires
  of everything outside a modal dialog
- **13** — from react 0.1.0-beta.27, arrows move the panel 10px (50px with Shift) and
  Home puts it back in the bottom-right corner; on **Resize panel** the arrows move its
  top-left corner and Home restores the size; a click on **Move panel** sends it to the
  next corner, and on **Resize panel** steps through the starting size, the largest that
  fits and a compact one. A touch drag moves it, and the tree inside still scrolls by
  touch. The landmark is named by `panelTitle`, and the three title-bar buttons are 24 ×
  24 px. Earlier releases move and resize by mouse only, and name the toggle **Collapse
  panel** / **Expand panel** with no expanded state

## Why this exists

The late-mount cases (5, 6) are the realistic ones and the ones that have regressed:
React apps routinely mount the inspector before the content it should inspect exists.
An implementation that reads the tree once at mount looks perfect in a demo where
everything is already rendered, and shows an empty panel in every real app.

Step 3 separates "reads the prop" from "subscribes to the prop" — a distinction
invisible unless you change it after mount.
