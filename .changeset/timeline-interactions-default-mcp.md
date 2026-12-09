---
"@real-a11y-dev/mcp": minor
---

The timeline now includes what was done to the page. `click_element`'s timeline starts with the click the page received (`click     button "Delete draft"`), `type_text`'s with a `type` line naming the field it typed into, never the text, and `stop_timeline` lists clicks, keys that type no text (`press     Escape`) and typing in order with the focus moves and announcements. What `type_text` typed reads `[REDACTED]` in a click or type line's target too. `focus_element` sends no click, key or typing, so its timeline is unchanged. The `start_timeline`, `stop_timeline` and act tool descriptions say so, and an empty act timeline now reads "no click, key or typing reached the page, and no focus move or live-region announcement".
