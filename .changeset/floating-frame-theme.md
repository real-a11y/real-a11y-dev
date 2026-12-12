---
"@real-a11y-dev/react": patch
---

The floating panel's frame now follows `theme`. `<SemanticNavigator floating />` drew a white frame and a light title bar around the tree whatever `theme` was, so a dark tree (`theme="dark"`, or `"auto"` under a dark OS scheme) sat in a white frame. The frame, its edge, its title bar, the title and the collapse glyph now take the tree's own colours, light or dark, and under `"auto"` they follow `prefers-color-scheme` as the tree does, changing with it while the panel is open.

The light frame changes slightly too: the title is darker (`#111827`, was `#374151`), the title bar is `#f9fafb` (was `#f8f9fa`), and the collapse glyph is `#6b7280`, which raises its contrast against the title bar from 2.41:1 to 4.63:1. Inline mode and the tree itself don't change.
