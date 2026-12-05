---
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

The DOM producer now gives a `role="spinbutton"` with no `aria-valuenow` or `aria-valuetext` its implicit value of `0`, as WAI-ARIA 1.2 and Chromium do. A bare spinbutton's `a11y.value` is `"0"`, and a name built around one reads it: `<label><input type="checkbox"> Repeat <div role="spinbutton" tabindex="0" aria-label="n"></div> times</label>` is `"Repeat 0 times"`, not `"Repeat n times"`. `<input type="number">` keeps its own value (empty stays empty), and slider, scrollbar, separator, meter and progressbar still get no invented value. Saved DOM-producer snapshots that hold a bare spinbutton, or a name around one, will churn once. The native producer already reported `0`.
