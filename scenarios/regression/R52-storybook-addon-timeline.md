---
id: R52
suite: regression
scenario: "Storybook addon — the Semantic Timeline panel lists what a story's play function did, and what you did by hand, in order"
area: Storybook
type: Manual
priority: P2
status: Active
validFrom: "storybook-addon ≥ 0.1.0-beta.25. The rail, its marks, the status light, the key under the rows and step 5's marks ship in 0.1.0-beta.26, as does step 9's order: on 0.1.0-beta.25 the panel shows the same lines as plain text, and step 9 prints `click` before `focus`. The What you did section (step 5's lines, steps 10–13) ships in 0.1.0-beta.27: on 0.1.0-beta.26 and earlier step 5 reads "No play function has run for this story…" over each kind's mark, and nothing you do is listed"
validUntil: ""
expected: "Save Profile's play function prints focus / click / type / press Tab / focus / click / announce, in order, with no typed character, each a row on a rail marked by its kind (circle focus, diamond announce, square click/type/press) whose text is its line; a rerun from Interactions replaces the lines rather than adding to them; a play function that throws says so and keeps the lines up to the error; a story with no play function lists only what you do to it, starting from what to do and each kind's mark; one that calls `mount` itself and throws before it says it threw with nothing recorded; the timeline scrolls from the keyboard in Safari; a rerun with the page out of focus prints the same order; what you do by hand lists below the play function's lines under What you did, with no typed character, nothing recorded while another tab shows and no focus (none) for a click on Storybook's own UI; Clear empties only it; a rerun starts it over"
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
5. Open **Components → Button → Primary**, which has no play function. Click
   an empty part of the story, then press Tab and Enter.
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

10. Close DevTools. On Save Profile, with **Semantic Timeline** selected and
    the play function finished, click the story's **Display name** field,
    type `Grace Hopper`, press Tab, then Enter. Search the panel for
    `Grace Hopper`.
11. Select **Semantic Navigator**, click **Save** in the story, then select
    **Semantic Timeline** again.
12. Click **Clear** in the panel's status bar. Then click **Save** in the
    story.
13. In **Interactions**, rerun the play function.

## Expected

From 0.1.0-beta.27, while the tab shows and no play function plays, the
status reads "Recording what you do on the story…" by a red light, and how
the play function ended moves to its section's heading, beside **Play
function**: "finished" where steps 1 and 6 say "The play function
finished.", and "threw: the lines run up to the error", in amber, where
steps 4 and 6 say it threw. The rows are the same.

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
5. "Recording what you do on the story…", by a red light, over one list
   with no heading: before you click, "Use the story: Tab through it, click,
   type. …" over the five kinds' marks, each with what a line of it says
   ("you clicked something", …), and **Clear** disabled. Then:

   ```
   press     Tab
   focus     button "Save changes"
   press     Enter
   click     button "Save changes"
   ```
6. "The play function threw. The timeline runs up to the error.", over
   "(nothing recorded)": the setup ran before Storybook entered `playing`.
   **What you did** · recording shows below it from 0.1.0-beta.27: what you
   do to the unmounted story is still listed.
   Back on Save Profile, the rerun shows the seven lines again.
7. Focus lands on the timeline (VoiceOver: "Play function timeline, region"),
   and the arrow keys scroll it; VoiceOver reads the lines as a list with
   their count.
8. The seven lines are there: the play function was recorded while the tab
   was hidden.
9. The same seven rows as step 1, in the same order: `focus`, then `click`,
   for "Display name", though the page had no focus.
10. Two sections, each under a heading: **Play function** · finished, with
    the seven rows of step 1, and below it **What you did** · recording. The
    status reads "Recording what you do on the story…". What you did starts
    from where focus was when it began recording, on Save, where the play
    function left it:

    ```
    focus     button "Save"
    focus     textbox "Display name"
    click     textbox "Display name"
    type      textbox "Display name"
    press     Tab
    focus     button "Save"
    press     Enter
    click     button "Save"
    ```

    `Grace Hopper` appears nowhere in the panel.
11. The same eight lines, nothing more: nothing is recorded while another
    tab shows, and leaving the story for Storybook's tabs prints no
    `focus     (none)`.
12. What you did empties back to "Use the story: …" and **Clear** goes
    disabled; the play function's seven rows stay. No `focus     (none)`
    for the click on **Clear**. Then `focus     button "Save"` and
    `click     button "Save"`.
13. The play function's seven rows again, and What you did starts over
    with only `focus     button "Save"`: the lines of step 12 are gone.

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

What you did by hand is recorded only while the tab shows, unlike the play
function, so a regression in the other direction shows up in step 11: lines
for the click made behind another tab. Step 11 and step 12 also guard the
frame boundary: Chromium clears an iframe's focused element when focus moves
to the page around it, so without the addon telling that apart from focus
the story itself lost, every click on Storybook's own UI printed a
`focus     (none)` line, flagged as focus lost, in the first build of this
section. And the recording hands over to a play function and back (step 13)
on the same render phases as step 1, so a Storybook that reorders them shows
up there as a section that never starts again.
