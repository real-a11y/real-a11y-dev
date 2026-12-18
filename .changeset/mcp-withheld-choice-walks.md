---
"@real-a11y-dev/mcp": patch
---

`get_tab_order` and `start_timeline` refuse a walk that singles out one option of a withheld field, and `get_tab_order` escapes what the page writes.

**A walk that holds part of a withheld choice is refused.** Every read withholds what was chosen in a field such as a card's expiry month. Both of these tools walk the page itself, from the element `rootSelector` names, and a list's one tab stop is its chosen option, so a walk of one option alone answered differently when it was the chosen one. Now it is a tool error, in the same words whichever option is chosen:

```
rootSelector "#month-3" is part of a choice every read withholds: where the tab stop or the focus is would say what was chosen. Pass an element that holds the whole field, its popup included, or omit rootSelector for the whole page.
```

`get_tab_order` refuses an `exclude` that leaves one option out for the same reason. With `REAL_A11Y_REDACT_INPUT=1`, which withholds the choice in every list, both hold for any listbox. **Migration:** pass the popup's own element, or one around everything the choice is made in, such as both lists a field controls. The whole page, and every other element, read as they did.

**A recording is asked about again while it runs.** A page can mount a popup, or link one to its field, after `start_timeline` has asked. The element it started on is checked after each act tool, before `open_page` leaves the page, and when `stop_timeline` reads, whatever its selector matches by then (a recording the page has ended, by a navigation or by replacing that element, is asked nothing more). The recorder asks the same in the page each time focus moves, wherever to, so a list that links itself while a navigation is on its way is found too. A recording whose root came to hold part of a withheld choice meanwhile is dropped: `stop_timeline` answers with a tool error that says so.

**Control and bidi characters in a name are escaped** in `get_tab_order`, as every other read does: a terminal escape in an `aria-label` prints `\u{1B}`, not the character.
