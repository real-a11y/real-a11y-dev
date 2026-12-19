# @real-a11y-dev/storybook-addon

A Storybook panel that shows the semantic tree, heading outline, and tab sequence for every story — updated live while the panel is open (extraction stays idle when another addon tab is active), with what each update changed marked on the tree. A second panel lists what a keyboard or screen-reader user met while the story's play function ran.

Requires **Storybook 9, 10 or 11**. Storybook 9 folded `@storybook/manager-api`
and `@storybook/preview-api` into the `storybook` package, so 8.x is not
supported. The 11 half of the peer range, `^11.0.0-0`, matches every stable 11.x;
the `-0` also admits the 11.0.0 prereleases, but no later prerelease such as
`11.1.0-alpha.2`. CI type-checks, builds and tests the addon against the stable 11
line; nothing in CI renders the panel on 11.

```sh
npm install -D @real-a11y-dev/storybook-addon
```

## Setup

```ts
// .storybook/main.ts
export default {
  addons: ["@real-a11y-dev/storybook-addon"],
};
```

That's it for a classic `.storybook/preview.ts`. A **Semantic Navigator** tab and a **Semantic Timeline** tab appear alongside Controls and A11y for every story.

### CSF Next (`definePreview`)

If your `.storybook/preview.ts` calls `definePreview` — CSF Next, which
Storybook 11 makes the default — Storybook composes only the addons it names,
so name this one there too. Keep it in `main.ts` as well: that is what adds the panel.

```ts
// .storybook/preview.ts
import { realA11y } from "@real-a11y-dev/storybook-addon";
import { definePreview } from "@storybook/react-vite";

export default definePreview({
  addons: [realA11y()],
});
```

Without it the panel stays on "Waiting for story to render…".

## Change marks

The panel marks what each update of the story's tree changed: new and changed rows flash and keep a coloured edge, a bar under the tree counts the changes, and what a click or a key of yours on the story brought is said to a screen reader. Turn it off with a parameter, for every story in `.storybook/preview.ts` or for one:

```ts
export default {
  parameters: { realA11y: { markChanges: false } },
};
```

## Semantic Timeline

A second tab, **Semantic Timeline**, lists what a keyboard or screen-reader user met while the story's play function ran, in the order the page made them: focus moves, live-region announcements, and the play function's own clicks, keys and typing, beside the steps the Interactions panel shows.

```
focus     textbox "Display name"
click     textbox "Display name"
type      textbox "Display name"
press     Tab
focus     button "Save"
click     button "Save"
announce  status "Profile saved"
```

It also lists what you do to the story yourself while the tab shows: Tab through it, click, type, and each focus move and announcement lands beside what you did, in its own section below the play function's. It records once the story's render has finished, its `afterEach` hooks included, and while no play function plays, keeps its lines while you switch tabs, and starts over on a new story or a play function's rerun. **Clear** empties it; the play function's lines stay.

Each line shows as a row on a rail, as in the Chrome extension's TIMELINE view: a circle marks a focus move, a diamond an announcement (red when assertive), and a square a click, typing or key, the play function's or yours. Focus that went to nothing, a node assistive tech can't reach and a region that arrived holding its text stand out, and a key under the rows says what each of those means. A row's text is its line, unchanged.

The lines are in the format `@real-a11y-dev/testing`'s `recordTimeline` snapshots. No line holds a field's value, and no `press`, `click` or `type` line holds a typed character. There is no strict mode yet, so a focused node whose name is built from typed text prints that name, as it does in `recordTimeline`. Each run of the play function, a rerun from the Interactions panel included, starts a fresh timeline. If the play function throws, the timeline runs up to the error. A play function that calls `mount` itself is recorded from the mount on: Storybook signals that it plays only once the story has mounted. Nothing is recorded under a test runner (Vitest browser mode, the Storybook test runner): a test that wants a timeline records one itself with `recordTimeline`.

## Docs

Panel walkthrough, the timeline, story parameters, channel events, and the [Storybook + React 19 recipe](https://real-a11y.dev/recipes/storybook-react-19) at **[real-a11y.dev/packages/storybook-addon](https://real-a11y.dev/packages/storybook-addon)**.

## License

MIT
