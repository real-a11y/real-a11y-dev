---
id: R52
suite: regression
scenario: "Storybook addon — the Semantic Timeline panel lists what a story's play function did, in order"
area: Storybook
type: Manual
priority: P2
status: Active
validFrom: "storybook-addon ≥ 0.1.0-beta.25. The rail, its marks, the status light, the key under the rows and step 5's marks ship in 0.1.0-beta.26, as does step 9's order: on 0.1.0-beta.25 the panel shows the same lines as plain text, and step 9 prints `click` before `focus`"
validUntil: ""
expected: "Save Profile's play function prints focus / click / type / press Tab / focus / click / announce, in order, with no typed character, each a row on a rail marked by its kind (circle focus, diamond announce, square click/type/press) whose text is its line; a rerun from Interactions replaces the lines rather than adding to them; a play function that throws says so and keeps the lines up to the error; a story with no play function says none has run, over each kind's mark; one that calls `mount` itself and throws before it says it threw with nothing recorded; the timeline scrolls from the keyboard in Safari; a rerun with the page out of focus prints the same order"
covers:
  - packages.@real-a11y-dev/storybook-addon
notion: ""
---

## Steps

```bash
pnpm --filter "@real-a11y-dev/example-storybook^..." build
pnpm --filter @real-a11y-dev/example-storybook build-storybook
npx http-server examples/storybook/storybook-static -p 6006
```

1. Open **Patterns → Timeline (play function) → Save Profile** and select the
   **Semantic Timeline** tab in the addons tray, after the play function has
   finished (the Interactions tab shows its steps).
2. Read the lines, and search the panel for the name the play function typed
   (`Ada Lovelace`).
3. In **Interactions**, rerun the play function, then return to **Semantic
   Timeline**.
4. Open **Fails After Typing**.
5. Open **Components → Button → Primary**, which has no play function.
6. Open **Fails Before Mount**, whose play function calls `mount` itself and
   throws first. Then go back to **Save Profile**, and in **Interactions**
   rerun it.
7. In Safari, open Save Profile's **Semantic Timeline** tab, press Tab until
   the timeline has focus, and scroll it with the arrow keys (narrow the
   addon panel first, so the lines overflow).
8. With the **Semantic Navigator** tab selected instead, rerun Save Profile's
   play function, then select **Semantic Timeline**.
9. In Chrome, on Save Profile with **Semantic Timeline** selected, open
   DevTools and click into its Console, so the page loses focus. Rerun the
   play function from there:

   ```js
   __STORYBOOK_ADDONS_CHANNEL__.emit("forceRemount", {
     storyId: "patterns-timeline-play-function--save-profile",
   });
   ```

## Expected

1. The status reads "The play function finished.", by a grey light, over
   seven numbered rows on a rail, whose text, kind column then the rest, is:

   ```
   focus     textbox "Display name"
   click     textbox "Display name"
   type      textbox "Display name"
   press     Tab
   focus     button "Save"
   click     button "Save"
   announce  status "Profile saved"
   ```

   Each row's mark says its kind: a blue circle for `focus`, a diamond for
   `announce`, a square for `click`, `type` and `press`. No row is a button,
   and there is no key under the rows: nothing in it is marked. The panel
   follows the OS's light or dark scheme, as the Semantic Navigator tab does.

2. `Ada Lovelace` appears nowhere in the panel.
3. The same seven lines, once — not fourteen.
4. "The play function threw. The timeline runs up to the error.", by an
   amber light, over the `focus`, `click` and `type` rows for "Display name".
5. "No play function has run for this story…", and no rows: instead, the
   five kinds' marks, each with what a line of it says.
6. "The play function threw. The timeline runs up to the error.", over
   "(nothing recorded)": the setup ran before Storybook entered `playing`.
   Back on Save Profile, the rerun shows the seven lines again.
7. Focus lands on the timeline (VoiceOver: "Play function timeline, region"),
   and the arrow keys scroll it; VoiceOver reads the lines as a list with
   their count.
8. The seven lines are there: the play function was recorded while the tab
   was hidden.
9. The same seven rows as step 1, in the same order: `focus`, then `click`,
   for "Display name", though the page had no focus.

## Why this exists

The play function starts as the story renders, before anyone opens the panel,
so the recording cannot wait for the panel the way the tree's extraction does
— step 8 is the case that breaks if it ever does. Where a play function starts
and ends comes from Storybook's render phases rather than an annotation of the
addon's own, so a Storybook release that renames or reorders them shows up
here as an empty or never-ending timeline (steps 1 and 4). And the lines come
from the same recorder as `recordTimeline` (R49), so a field-value leak in
either shows up in step 2.

Step 9 runs the play function in a page without system focus, as a
Storybook window behind your editor is when a save reruns a story. Chromium
sends such a page no focus event, though `userEvent.type()`'s click moves
focus all the same. A recorder that learns of focus only from those events
prints the click before the focus move it made, which a run with the window
in front never shows.
