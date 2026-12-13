---
"@real-a11y-dev/mcp": patch
---

`get_tab_order` and `start_timeline` refuse a `rootSelector` that matches nothing, or is not CSS, in the same words as the reads of Chromium's tree. `get_tab_order` used to answer with Playwright's error, its `page.evaluate:` prefix and the page's stack frames, and nothing on what to pass instead. `start_timeline` told the caller to pass a selector that matches an element even when the one it passed was not CSS at all. All of them now say what was wrong and what to pass, and none of them says "read", since `start_timeline` records:

- `rootSelector "#nope" matched no element on the page. Pass a CSS selector that matches an element in the page's own document (not inside an <iframe> or a shadow root), or omit rootSelector for the whole page.`
- `rootSelector "a[" is not a valid CSS selector. Pass one document.querySelector accepts, such as main or #app, or omit rootSelector for the whole page.`
