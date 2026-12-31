---
title: Reading the A11y View
description: How to interpret the accessibility tree — what a screen reader actually perceives, with roles, names, and ARIA states. Applies across every Real A11y surface.
---

# Reading the A11y View

> The A11y view is the same tree across every Real A11y surface — the [Chrome extension](/guide/chrome-extension), the `<SemanticNavigator />` [React component](/packages/react), the [Storybook addon](/packages/storybook-addon), the [`treeSnapshot()`](/packages/testing/snapshots#treesnapshot-root-options) string from the testing package, the [`real-a11y tree`](/packages/cli) command in the CLI, and the [`get_semantic_tree`](/packages/mcp) tool over MCP. This page applies to all of them.

The A11y view shows you what assistive technology actually perceives — screen readers, voice control software, switch devices, and the browser's own accessibility APIs. Not what you wrote in HTML, but what users with disabilities actually experience when they interact with your page.

It answers the question: **"If someone couldn't see this, what would they hear?"**

This is the most important view.

<ZoomImage label="Visual view" style="max-width: 540px; margin: 1.5rem auto 1rem;">
  <img src="../public/visual-view.svg" alt="Visual view: a website with blue header, teal nav, purple main content, amber aside, and slate footer arranged as a spatial layout." />
</ZoomImage>

<ZoomImage label="A11y tree view" style="max-width: 540px; margin: 0 auto 1.5rem;">
  <img src="../public/a11y-tree-view-panel.svg" alt="A11y tree view: the same sections rearranged as an indented tree — banner, navigation, main with headings, paragraphs, inputs and button, complementary, and contentinfo." />
</ZoomImage>

<p style="color: var(--vp-c-text-3); font-size: 0.9em; margin-top: -0.5rem; text-align: center;">Top: what sighted users see. Bottom: what assistive technology reads. Same content — different structure.</p>

---

## What you see

Each node represents one meaningful element in the accessibility tree. For each one, you'll see:

- **Role** — What kind of thing it is. `button`, `heading`, `textbox`, `listitem`, `dialog`, `navigation`, `region`… This comes from the HTML tag or an explicit `role` attribute.
- **Name** — What it's called. The label that gets announced. This is what makes the difference between hearing *"button"* and hearing *"Submit order"*.
- **State** — What condition it's in. Checked or unchecked. Expanded or collapsed. Disabled. Selected. Required.

---

## How the A11y view differs from the DOM view

The DOM view shows every HTML element. The A11y view filters and transforms:

- **Presentational elements disappear.** A `<div>` used only for layout with no role or text shows up in DOM but not in A11y. Same for `<span>`, empty containers, and elements with `role="presentation"` or `aria-hidden="true"`. A focusable element, or one carrying a global ARIA property, keeps its role — see [How roles are resolved](#how-roles-are-resolved).
- **Semantics win over markup.** A `<div role="navigation">` and a `<nav>` element look different in DOM but both appear as `navigation` in A11y.
- **Names are computed, not just copied.** The name shown is the *result* of the full accessible name algorithm — not just the `aria-label` attribute, but the winner of a priority contest between label elements, `aria-labelledby`, `aria-label`, `title`, and text content.

---

## Two producers

Two different engines can build this tree, and every tree records which one built it in `source.producer`.

| Producer | What it is | Where you meet it |
|---|---|---|
| `dom` | This project's own in-page walk, with its own ARIA role and accessible-name rules | the inspector, `react`, the Storybook addon, `@real-a11y-dev/testing` in jsdom and its Playwright adapter's `tree: "dom"`, and every surface's tab order, the Chrome extension's TAB view included |
| `native` | Chromium's own accessibility tree, read over the DevTools protocol | the CLI, the MCP server, the Chrome extension's tree, and the Playwright adapter's default tree |

They agree on most of a page, but never byte for byte, by design. Chromium names some controls differently (a file input is a `button`; an unlabeled one reads `button ""` in both trees, not Chromium's own "Choose File", except that the DOM tree names one with only a `title` from it), places names differently, and sees content the in-page walk can't reach: the built-in media controls inside `<video>`, and anything inside a closed shadow root (`attachShadow({ mode: "closed" })`), which page script can't read, so the DOM tree shows its host empty (see [Content inside a web component is missing or stale](/guide/troubleshooting#content-inside-a-web-component-is-missing-or-stale)). Where Chromium uses a role token of its own for an element the specs map, the native tree prints the spec's role instead: the WAI-ARIA role where HTML-AAM gives one, and otherwise HTML-AAM's computed role. A `<dl>` is a `list` (not `DescriptionList`), a date, time, month, week, local date-time or color input is `html-input-date`, `html-input-time`, `html-input-month`, `html-input-week`, `html-input-datetime-local` or `html-input-color` (not `Date`, `InputTime`, `DateTime` or `ColorWell`), a table is `table`, `row` and `cell` even where Chromium takes it for layout (not `LayoutTable`), a `<legend>` is `html-legend`, a `<figcaption>` a `caption`, the first `<summary>` of a `<details>` `html-summary` (not `DisclosureTriangle`), an `<iframe>` `html-iframe`, `<math>` `math`, and a root `<svg>` SVG-AAM's `graphics-document`. A `<form>` with no accessible name is no `form` landmark in either tree. Chromium's tokens for the elements inside `<math>` (`MathMLIdentifier`, `MathMLFraction`, …) still print as it names them: no spec this project follows names a role for them. The DOM tree still maps some of these elements differently: a `<figcaption>`, `<summary>` or `<legend>` to `generic`, and an `<iframe>` to `group`. So compare a tree only with one from the same producer. Tab order is the exception that only `dom` can answer: Chromium's tree knows whether a node can take focus, but not the order Tab visits them in.

### Property keys

A node's `a11y.properties` holds descriptive ARIA properties. Each key is the ARIA attribute name without `aria-`, in lowercase, and each value is a string. A key that is missing was not set or does not apply. `valuenow` and `valuetext` are never keys: a value is in `a11y.value`. States such as `checked`, `modal` (`true` or `false` on every dialog) and `multiline` (on a textbox) are in `a11y.states`. The two producers carry these keys today:

| Key | ARIA attribute | Carried by |
|---|---|---|
| `level` | `aria-level` | `both` (headings, tree items, and the rows of a tree grid) |
| `haspopup` | `aria-haspopup` | `both` |
| `roledescription` | `aria-roledescription` | `both` |
| `orientation` | `aria-orientation` | `both` |
| `autocomplete` | `aria-autocomplete` | `both` |
| `keyshortcuts` | `aria-keyshortcuts` | `both` |
| `valuemin`, `valuemax` | `aria-valuemin`, `aria-valuemax` | `both` |
| `live`, `atomic`, `relevant` | `aria-live`, `aria-atomic`, `aria-relevant` | `both` (on a live region's root only, with the role's implicit values: `status` and `<output>` are `polite`, `true`, `additions text`; `alert` is `assertive`, `true`, `additions text`; `log` is `polite`, `false`, `additions text`; none when live is `off`) |
| `multiselectable` | `aria-multiselectable` | `both` (`true` or `false` on a grid, listbox, tablist, tree or treegrid; `true` for `<select multiple>`) |
| `posinset`, `setsize` | `aria-posinset`, `aria-setsize` | `both` (authored integers only; `setsize` `-1` means unknown) |
| `sort` | `aria-sort` | `both` (`ascending`, `descending` or `other`, on a column or row header) |
| `colindex`, `colcount`, `colspan`, `rowindex`, `rowcount`, `rowspan` | `aria-colindex` and its siblings | `both` (authored integers, on the table and grid roles that support each) |
| `placeholder` | `placeholder`, else `aria-placeholder` | `both` (a text field; the HTML attribute wins when it is not empty) |
| `captions` | none (a media element's `<track>`) | `dom` |

Chromium's accessibility tree never sends `posinset`, `setsize`, `sort`, the six `col*` and `row*` keys, `placeholder` or `aria-current` over CDP, not even `aria-sort` on a real column header (probed on Chromium 159). So the native producer reads them from the page walk each read already makes, and decodes them with the DOM producer's own code, against the role the native tree prints: what the author wrote, never Chromium's computed position. A native tree therefore carries `current` in `a11y.states` too, and prints `{current=page}` (or a bare `current` for `true`). A field's `placeholder` key does not print in tree text. Only `captions` stays DOM-only, because it has no attribute to read. Where the two producers give an element different roles, a role-gated key differs with it.

The native tree's `haspopup` was spelled `hasPopup` before this release; rename it in any code that reads a native tree's `a11y.properties`. The printed tree text is unchanged for a native tree, except that a node whose `roledescription` is only whitespace no longer prints one. A DOM tree now prints these keys too: `haspopup`, `roledescription` and the others show in a node's `{…}` block, and a tree item or a tree grid row prints `(level N)`. Two values follow the spec rather than Chromium: an invalid `aria-live` is no live region in a DOM tree (Chromium passes the token through), and an `aria-relevant` with no valid token is `additions text` there (Chromium passes the token through). The one known difference is a `<select>`, whose `haspopup` is `listbox` (its combobox default) in a DOM tree and `menu` in Chromium's.

### Relations

`aria-controls`, `aria-details`, `aria-errormessage`, `aria-flowto` and `aria-activedescendant` point at other elements by `id`. A tree resolves them for you: a node's `a11y.relations` holds, for each of those keys (`controls`, `details`, `errormessage`, `flowto`, `activedescendant`), the ids of the nodes it names, in the order the author wrote them with duplicates kept. `activedescendant` holds at most one id. Both producers carry them.

```ts
const combo = findByRole(tree, "combobox", { name: "Country" });
combo.a11y.relations;
// { controls: ["sn-12"], activedescendant: ["sn-14"] }
```

- **Absent, never empty.** A key is missing when no target resolves, and `relations` is missing when no key is set.
- **Hidden targets are dropped.** A target that is `display:none`, `hidden`, `aria-hidden`, `visibility:hidden` or `inert`, missing, outside the tree you read or in another id scope (a shadow root's ids are its own) names nothing, as in Core-AAM 1.2 §3.6.2.
- **`errormessage` only while invalid.** WAI-ARIA 1.2 says it must not be exposed for an object that is not invalid.
- **Links follow the choice policy.** A link to one item of a withheld choice is dropped, under any key and in strict mode too, since it would single out one option (`aria-activedescendant`, or `aria-controls` naming the chosen option). A link to the popup around the items stays.
- **A referenced `generic` stays.** A `generic` that is the source or a target of a relation it resolves is kept as a row in both producers, as Chromium keeps it. A disclosure button's panel shows as `generic` when nothing else gives it a role.
- **Element reflection is not followed.** Chromium resolves `el.ariaControlsElements = [...]`, which can reach out of a shadow root; the DOM producer, like every reference it resolves, reads the attributes only.

Relations are data, not tree text: the `{…}` block does not print them. A diff does, by role and name: `~ combobox "Country": a11y.relations.activedescendant option "Spain" → option "France"`.

---

## How roles are resolved

A node's role is its element's implicit ARIA role (`<nav>` is `navigation`, a `<div>` is `generic`), replaced by its `role` attribute when it has one. The DOM producer reads that attribute the way Chromium does, so the two producers agree on what the element is.

**The first token Chromium recognises wins.** `role` is a token list: an unknown or abstract token is skipped for the next one, and with none left the element keeps its own role. `<div role="foo button">Save</div>` is `button "Save"`, `<div role="widget">` is a `generic`, and `<button role="foo">` is still a `button`. Tokens are compared ASCII-case-insensitively (`role="BUTTON"` is a button). `directory`, deprecated in ARIA 1.2, is a `list`, and `image`, ARIA 1.3's synonym for `img`, is an `img`, as in Chromium's tree, so role queries, snapshots and the `image-alt` rule see one role, not two.

**`listitem`, `option` and `treeitem` need their container.** Chromium drops each one outside its required context, for the next token or the element's own role:

| Role | Kept inside | Otherwise, for example |
|---|---|---|
| `listitem` | `<ul>`, `<ol>`, `<menu>` (whatever their role), `role="list"`, `role="group"` | `<div role="listitem">` alone is a `generic` |
| `option` | `<select>`, `role="listbox"`, `role="group"` | `<li role="option">` in a list is a `listitem` |
| `treeitem` | `role="tree"`, `role="group"`, through parent `treeitem`s | `<details role="treeitem">` alone is a `group` |

The container may sit behind role-less `div`, `span` or custom-element wrappers, or behind presentational elements, and an `aria-owns` owner with one of those roles counts too. Anything else in between ends the search: `<div role="listbox"><section><div role="option">` is no option. No other role is dropped for its context — a `tab` outside a `tablist` is still a `tab`.

**An `<input>` whose `list` names a `<datalist>` is a `combobox`**, because typing in it offers the datalist's suggestions in a popup. That holds for the text, search, email, tel, url, number, date and time types, as in Chromium's own tree, and the datalist has to be in the input's own document or shadow root. A `list` naming anything else leaves the input a `textbox` (or `searchbox`, or `spinbutton`).

**`presentation` and `none` remove the role, not the content.** The element's children move up to its parent. An `<li>` whose `<ul>`, `<ol>` or `<menu>` carries any role but `list` goes the same way, which is how `<ul role="none">` strips its items as well as itself. Per ARIA's [presentational roles conflict resolution](https://www.w3.org/TR/wai-aria-1.2/#conflict_resolution_presentation_none), the role is ignored on an element that is focusable or carries a global ARIA state or property: `<a href="/about" role="presentation">` is a `link`, and `<h2 role="presentation" aria-label="Q3">` is still a `heading`. `aria-hidden="true"` is different: it removes the element outright.

How the name is computed is its own page: [Accessible Names](/guide/accessible-names).

---

## What to look for

### Interactive elements with no name

This is the single most common issue. An icon-only button, a link with no text, a form input with no visible label — these show up in the A11y view with a role but an empty name.

```
button  (no name)
```

A screen reader user hears: *"button"*. No context. They have to guess what it does, or give up.

**The fix:** Add visible text, an `aria-label`, or link the element to a visible label with `aria-labelledby`. If the button has an icon, the icon needs an `alt` or `aria-label`.

### Everything is `generic`

The `generic` role is what `<div>` and `<span>` get when they have no semantic role. If your A11y tree looks like:

```
generic
  generic
    generic
      button  "Add to cart"
```

…the screen reader has no structural context around that button. No landmarks to jump to, no headings to navigate by. Sighted users can scan visually; screen reader users navigate by structure.

**The fix:** Use landmark elements (`<main>`, `<nav>`, `<header>`, `<aside>`) and semantic elements (`<h1>`–`<h6>`, `<ul>`, `<button>`, `<a>`) to give the tree shape.

### Heading levels that jump

Headings are how screen reader users navigate long pages — they Tab through headings the same way sighted users scan titles. If you jump from an `h1` directly to an `h3`, users navigating by heading lose their place in the hierarchy.

```
heading  "Our Products"  (level 1)
heading  "Featured Items"  (level 3)   ← skipped level 2
```

**The fix:** Heading levels should only increase by one at a time. Use CSS to control visual size — don't pick a heading level based on how big it looks.

### Images with no name

An `<img>` without an `alt` attribute, or with `alt=""` when the image conveys meaning, shows up in the A11y tree with no name. Decorative images should genuinely be decorative — if it communicates content (a product photo, a chart, a badge), it needs a description.

### ARIA states that don't match reality

An accordion `<button>` with `aria-expanded` is good. An `aria-expanded` that never changes when the accordion opens is a bug — the A11y tree will say "collapsed" while the panel is visually open. The A11y view will catch this: look at the state and ask whether it matches what you see on screen.

`aria-expanded` belongs on the control that opens something: a button, link, tab, combobox, menu item, tree item, row or grid cell. On a list box, a radio, a heading or a text field the browser ignores it, so the A11y view shows no state there. If a state you set doesn't show, move it to the trigger. A `<details>` has no state of its own either; its `<summary>` reports whether it is open.

A button that opens a popover with `popovertarget` (or `commandfor` and a popover `command`) needs no `aria-expanded` at all: the browser reports it expanded while the popover shows and collapsed otherwise, and ignores an `aria-expanded` that says something else. The A11y view shows the browser's answer.

### Elements that should be in the tree but aren't

If a custom widget isn't showing up with the right role — or isn't showing up at all — it may be `aria-hidden`, visually hidden but also hidden from AT, or built with markup that doesn't carry semantic meaning. The A11y view makes absences visible.

### A `<header>` or `<footer>` that isn't there

Not every missing node is a bug. A `<header>` or `<footer>` directly under `<body>` is a landmark (`banner` / `contentinfo`). Inside `<main>`, `<article>`, `<aside>`, `<nav>` or `<section>` it isn't: [HTML-AAM](https://w3c.github.io/html-aam/) maps it to `sectionheader` / `sectionfooter` instead, and lets browsers leave it out when it has no name, isn't focusable and carries no other ARIA attribute. The A11y view follows that rule, so this markup:

```html
<main>
  <header><h1>Select-Only Combobox Example</h1></header>
</main>
```

shows the heading straight under `main`:

```
main
  heading  "Select-Only Combobox Example"  (level 1)
```

Give the header a name (`aria-label`, `aria-labelledby` or `title`) and it appears as `sectionheader "…"` with the heading nested inside. The DOM view always shows it.

### An `<aside>` that isn't a landmark

An `<aside>` directly under `<body>` or `<main>` is a `complementary` landmark. Inside `<article>`, `<aside>`, `<nav>` or `<section>` it is one only when it has a name (`aria-label`, `aria-labelledby` or `title`); unnamed, [HTML-AAM](https://w3c.github.io/html-aam/#el-aside) maps it to `generic`, and so does Chromium. So `<article><aside>x</aside></article>` shows no `complementary` node, while `<section><aside aria-label="Related">x</aside></section>` shows `complementary "Related"`. An explicit `role="complementary"` always wins. One known difference: for `<aside title="">` in sectioning content the DOM view follows the spec (`generic`) while Chromium's tree still says `complementary`.

---

## Reading a well-structured tree

A healthy A11y tree looks something like this:

```
banner  "Site header"
  navigation  "Main"
    list
      listitem  →  link  "Home"
      listitem  →  link  "Products"
      listitem  →  link  "About"
main
  heading  "Featured Products"  (level 1)
  list
    listitem  →  article  "Blue Widget"
      heading  "Blue Widget"  (level 2)
      button  "Add to cart"
contentinfo  "Site footer"
```

Landmarks structure the page. Headings create hierarchy. Interactive elements have meaningful names. Nothing generic where something semantic belongs.

---

## Quick sanity checks

Run through these any time you open the A11y view on an unfamiliar component:

1. Do all interactive elements have a name?
2. Is the heading outline logical — one `h1`, no skipped levels?
3. Do landmark regions cover the whole page (no orphaned content outside `main`, `nav`, etc.)?
4. Do ARIA states on collapsibles, dialogs, and toggles match the current visual state?
5. Are there any `generic` containers where a landmark or semantic element belongs?
