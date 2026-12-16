---
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

Make the DOM tab sequence match the keys Chromium presses. It listed every radio of a group as its own stop, and left out a focusable control inside `aria-hidden="true"`, which Tab still reaches:

```html
<input type="radio" name="r" /><input type="radio" name="r" checked /><input
  type="radio"
  name="r"
/>
<div aria-hidden="true"><button>hidden but tabbable</button></div>
<button>end</button>
```

- **before:** `radio`, `radio`, `radio`, `button "end"`
- **after:** `radio {checked}`, `button "hidden but tabbable" [aria-hidden]`, `button "end"`

What changes:

- **One stop per radio button group**, as HTML defines it: the same tree, the same form owner and the same `name`, compared case-sensitively. The stop is the group's checked radio, else its first. A radio with no `name` and a `role="radio"` element are never grouped. The DOM producer records the group as `interaction.radioGroup`, an opaque key; where a sensitive field withholds `checked`, the stop falls back to the group's first radio.
- **A ghost stop is listed**: a focusable control inside `aria-hidden="true"` appears at its place and is marked `[aria-hidden]` in `tabSequenceSnapshot`, `real-a11y tabs`, `get_tab_order`, the panels' TAB view and `toHaveTabSequence` (`'button "Close" [aria-hidden]'`). A `visibility: hidden`, `inert`, `display: none` or `tabindex="-1"` control stays out. The DOM producer flags such a node as `interaction.ariaHidden`, and `core`'s new `isGhostStop()` reads it. In Storybook, the TAB view reads the DOM tree, so choosing it re-extracts in `dom` mode.
- **A `visibility: hidden` element** no longer reads `interaction.isFocusable: true` in the DOM view, since Chromium cannot focus it.
- The tree view is unchanged for `aria-hidden` content.

A committed `tabSequenceSnapshot()` or `toHaveTabSequence` fixture for a page with a radio group or an `aria-hidden` focusable control needs re-recording.
