---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
---

Give native trees the keys Chromium's DevTools protocol never sends: `aria-current` as `a11y.states.current`, and `posinset`, `setsize`, `sort`, `colindex`, `colcount`, `colspan`, `rowindex`, `rowcount`, `rowspan` and `placeholder` in `a11y.properties`. Only the DOM producer carried them, so a native tree (the CLI, the MCP server, and the Playwright adapter's default tree in `testing`) never held the current item, a sort direction, an authored position or a placeholder. WAI-ARIA 1.2 defines each as state or property that the accessibility API carries, and Chromium maps them to the platform APIs. Only its DevTools view leaves them out (probed on Chromium 153 to 159).

The native producer now reads the authored attributes from the page walk each read already makes (no new protocol call), and decodes them with the DOM producer's own code, against the role the native tree prints. It carries what the author wrote, never Chromium's computed position, so a role-gated key follows the role: a `<th>` that Chromium takes for a plain `cell` has no `sort`. `captions` stays DOM-only, because it has no attribute to read. A sensitive popup whose chosen option is marked only by `aria-current` still has its `current` withheld.

What this changes for you:

- **Tree text:** native tree text now prints `{current=page}` (or a bare `current` for `true`) on a node that has it, where the DOM tree already did. A saved native snapshot of a page with `aria-current` (a nav link for the current route) gains that block, and needs re-recording.
- **Tree data:** `a11y.properties` of a native node gains the keys above where the author set them, and `a11y.states.current` appears. Code that read these keys only from a DOM tree now sees them in a native one.
- **Diffs:** `diffTrees` on native trees can show `aria-current` moving on a route change.
- **Contracts:** a contract line `link "Home" {current=page}` now matches the native tree `attach()` builds by default.

`inspector`, `react` and `storybook-addon` build only DOM trees, so their output does not change.

Breaking change judgement (`docs/STABILITY.md`): none. The keys and the `current` state already exist in the DOM producer's output; native trees now carry them too. Committed native snapshots churn, which a patch release may carry, as the earlier slices did.
