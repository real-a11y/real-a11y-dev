---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

The `label-title-only` rule now counts a `<label>` or `aria-labelledby` only for the text it lends the field's accessible name, read the way the tree reads it. A label whose only text is `aria-hidden`, such as `<label for="e"><span aria-hidden="true">Email</span></label><input id="e" title="Email">`, labels nothing, so the field is named by its `title` alone and is now reported. Before, the rule read the label's raw text and let it pass. This applies to the DOM-produced trees `collectFindings` and `assertRules` audit, attached or not; the CLI's `audit` and the MCP's `audit_page`, which read Chromium's tree, already judged the label by the computed name. `inspector`, `react` and `storybook-addon` bundle the same core, which gains an internal helper for this, but their output doesn't change.
