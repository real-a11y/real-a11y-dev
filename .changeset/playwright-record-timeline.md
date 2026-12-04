---
"@real-a11y-dev/testing": minor
---

The Playwright adapter's handle gains `recordTimeline(root?, options?)`: the timeline jsdom's `recordTimeline` records (where focus goes, what live regions announce, and with `{ interactions: true }` the keys, clicks and typing that caused it), recorded in a real Chromium page with the same options and lines. `stop()` resolves to the same box; its `.text` is what Playwright's `toMatchSnapshot` takes.

```ts
const a11y = await attach(page);
const timeline = await a11y.recordTimeline("main");
await page.getByRole("button", { name: "Delete draft" }).click();
await expect(page.getByText("Draft deleted.")).toBeVisible();
expect((await timeline.stop()).text).toMatchSnapshot("delete-draft.txt");
```

- `root` is a CSS selector, by default the handle's `rootSelector`. A selector that matches nothing rejects.
- The recorder runs in the page with either tree, `{ tree: "native" }` included, since the order exists only there. It is injected only while a timeline records, never with the audit bundle, and over CDP, so a strict CSP doesn't block it. The handle's `redactInput` carries over, and `redact` patterns apply to the lines.
- A navigation ends the recording without losing it: `stop()` returns what came before and a closing line, `(a navigation ended the recording; the lines above came before it)`. A page that closes, or replaces the root without navigating, ends it with a line of its own.
- It records the page's main frame, so it needs a `Page` in Chromium: a handle attached to a `Frame` rejects, as does a second recording before the first stops.
- `PlaywrightTimeline` and `RecordTimelineOptions` are exported from `@real-a11y-dev/testing/playwright`.
- The `/playwright` entry now carries the recorder's in-page bundle, about 47 kB gzipped as shipped. It runs in Node; nothing of it reaches a page until a timeline records.
