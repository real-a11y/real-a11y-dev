---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

A click now moves keyboard focus the way a real mouse click does. The press focuses the target, or its nearest focusable ancestor, before the `click` event fires. When nothing under the press can take focus, focus leaves whatever had it and falls to `<body>`. A page that cancels `mousedown`, as a custom select does to keep focus on its trigger, keeps focus where it was. Until now a click step dispatched its pointer events without moving focus, so a click handler reading `document.activeElement` saw `<body>`, and a diff couldn't tell "focus was lost" from "focus never arrived".

- **CLI** `click` and `interact`'s click steps, **MCP** `click_element`, and the **Playwright adapter**'s native-tree `act`: the diff after a click gains a `focus:` line and an `a11y.states.focused` change for the clicked control, and a timeline around a click starts with a focus line for it. Saved `interact` output and timelines that contain clicks will churn exactly there.
- **testing**: `flow().click()` and `dispatch()` with `click` move focus the same way, so `document.activeElement` after the click is the clicked control, and a `flow().expectChanges("…")` string after a click now ends with a `focus:` line (`focus: (none) → button "Add"`). Update string-form expectations and saved diffs that contain a click.
- **inspector**, **react** and the **Storybook addon**: a panel mounted in the page it inspects moves focus on a `click` action only with `focusHostOnActivate: true`. With the default `false`, a `click` still clicks and leaves focus on the panel, as that option promises. The Storybook addon's panel lives outside the story's frame, so its `click` moves focus inside the story like a real click.
