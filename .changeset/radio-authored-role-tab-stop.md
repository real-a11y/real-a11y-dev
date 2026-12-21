---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
---

Fix the DOM tab sequence for a checked native radio that carries an authored role. A `<input type="radio" checked role="button" aria-pressed="true">` records `pressed` rather than `checked`, so the group's tab stop fell to its first radio; Chromium tabs to the checked one. The DOM producer now sets `interaction.radioChecked` on a checked native radio whatever its role, and the tab sequence picks the group's stop by it. It is withheld wherever `checked` is (ADR-0001), so a withheld choice still falls back to the first radio. Serialized ARIA states do not change, so saved snapshots do not churn.
