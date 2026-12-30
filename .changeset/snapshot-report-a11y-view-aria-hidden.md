---
"@real-a11y-dev/testing": patch
---

The snapshot report's A11Y view no longer lists controls hidden with `aria-hidden` for a recorded `boxedTabSequenceSnapshot` of an element. The record keeps the DOM tree for the TAB and DOM views (so the ghost stop stays, as the text prints it) and now also an a11y tree for the A11Y view. Snapshot text and `.snap` files are unchanged; records written earlier still load and show their one tree in every view.
