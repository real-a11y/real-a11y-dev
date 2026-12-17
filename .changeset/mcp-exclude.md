---
"@real-a11y-dev/mcp": minor
"@real-a11y-dev/cli": patch
---

`exclude` leaves part of the page out of a read: a dev overlay, a chat widget, a staging banner. `audit_page`, `inspect_page`, `get_semantic_tree`, `get_heading_outline`, `get_tab_order`, `list_elements`, `checkpoint_findings`, `checkpoint_tree`, `click_element`, `focus_element` and `type_text` take it, a list of CSS selectors:

```json
{ "exclude": ["#dev-overlay", ".chat-widget"] }
```

```
Excluded: #dev-overlay (1 element)
Excluded: .chat-widget (0 elements)

h1 Orders
```

- **Every match goes, with everything in it**, and the rest is read as the page. The selector is `document.querySelectorAll`'s, in the page's own document and not inside an `<iframe>` or a shadow root. One that matches nothing says `(0 elements)` and is not an error.
- **The audit is still the page's.** Unlike `rootSelector`, it can say the page has no `<h1>`. A name computed from excluded content is kept, as a screen reader still reads it, and `get_tab_order` numbers the stops that are left with no gaps.
- **Checkpoints remember the list**, through an export and an import. `diff_findings` and `diff_tree` take no `exclude` of their own and leave out what their checkpoint did, so a change in the overlay is never in the diff. `diff_checkpoints` says when the two sides left out different things.
- **An act tool picks its target from what is left**, so a button that shares its name with one in the overlay is no longer ambiguous, and one inside the overlay is refused: `The button named "Switch variant" is inside what exclude leaves out, so it can't be acted on.` Without `exclude` an act tool looks at the whole page, as before.
- **A selector is held to `rootSelector`'s grammar.** `input:checked (1 element)` would say what was chosen, so a selector on an element's state is a tool error, refused before the page is read.

A call without `exclude` answers what it answered before. `start_timeline` takes none: a timeline covers the whole page.

`cli` re-releases the bundled `snapshot` and `browser`, where the wording of its `Excluded:` lines now lives so both say the same; nothing it prints changes.
