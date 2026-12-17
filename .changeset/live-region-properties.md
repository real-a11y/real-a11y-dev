---
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

Carry a live region's `live`, `atomic` and `relevant`, and a grid, listbox, tablist, tree or treegrid's `multiselectable`, in `a11y.properties` from both producers, and `modal` and `multiline` in `a11y.states` from the DOM producer. The DOM producer read none of them, and Chromium's tree carried `modal` and `multiline` but dropped the rest, so the same page read differently in a jsdom test and in a Playwright run.

- **Live regions:** an authored `aria-live` of `polite` or `assertive` wins, else the role's implicit values (`status` and `<output>` are `polite`, `true`, `additions text`; `alert` is `assertive`, `true`, `additions text`; `log` is `polite`, `false`, `additions text`). `aria-live="off"`, `timer` and `marquee` have none. The keys sit on the region's root only. In a DOM tree an invalid `aria-live` is no live region and an `aria-relevant` with no valid token is `additions text`, where Chromium passes the token through.
- **`multiselectable`:** `true` or `false` on those five roles, `true` for `<select multiple>`.
- **States:** `modal` is now `true` or `false` on every `dialog` and `alertdialog` in a DOM tree, as Chromium sends it, where only `true` was written. `multiline` is `true` on a `<textarea>` or a textbox with `aria-multiline="true"`, and `false` on an `<input>`.

Saved snapshots and tree diffs that compare `a11y.properties` or `a11y.states` will churn: dialogs gain `modal: false`, and native trees gain the new property keys. Printed tree text is unchanged.
