---
title: Semantic Navigator — Chrome extension
description: Inspect any website's accessibility tree, the one Chrome gives assistive technology, and its tab order in a Chrome side panel. No setup, no code — open it on any URL, see what assistive tech sees.
---

# Semantic Navigator

<p class="sn-lead">Navigate the web the way your users have to.</p>

Most accessibility problems don't look like problems — until you remove the visual layer. Semantic Navigator replaces the page with its accessibility tree. You can still click, navigate, fill forms, and complete tasks. The structure is all you get.

<div class="sn-actions">
  <a href="https://chromewebstore.google.com/detail/semantic-navigator/gnnepgbbecnlomngfemkadnbeaopleom" class="sn-btn-primary">Add to Chrome</a>
  <a href="https://github.com/real-a11y/real-a11y-dev" class="sn-btn-secondary">View on GitHub</a>
  <span class="sn-meta">Free · open source · MIT license · Chrome 116+</span>
</div>

<figure class="sn-hero">
  <ZoomImage label="Screen curtain screenshot">
    <img
      src="/semantic-navigator-curtain.png"
      alt="A browser with the Semantic Navigator screen curtain turned on: the left half of the window is fully blacked out and labeled “Content hidden — navigate via Semantic Navigator,” while the side panel on the right shows the page's complete accessibility tree — banner, main navigation, breadcrumb, headings, and links and buttons with their roles and accessible names — still fully navigable, with a keyboard-key bar along the bottom."
    />
  </ZoomImage>
  <figcaption>The screen curtain blacks out the page. The accessibility tree stays — and so does every interaction.</figcaption>
</figure>

## The test

**If you can complete the task through the accessibility tree, your users probably can too. If you can't, that's the bug.**

1. **Open the side panel.** Click the extension's icon in the Chrome toolbar. The panel opens next to the page and shows its tree.
2. **Turn on the curtain.** The **Curtain** button in the panel's toolbar blacks out the page. The tree and every interaction stay.
3. **Do a real task through the tree.** Check out, book an appointment, find the error after a failed submit, close the dialog that just opened. Select a row and press `Enter` to act on it.
4. **Stop where you get stuck.** A button you can't find, a control you can't tell the purpose of, an action you can't tell worked: that's the bug your screen reader users hit.

The panel shows the tree screen readers read, not what NVDA, JAWS, VoiceOver or TalkBack say or how they move through a page. Use it to catch missing names, wrong roles and broken tab order early, and test with real screen readers before you ship.

## Chrome's tree

The panel reads Chromium's own accessibility tree, the one Chrome gives assistive technology, over `chrome.debugger`. It sees what a reading of the page from inside it can't, such as a video player's built-in controls. Where Chrome won't let it read a page, with DevTools open on the tab, say, the panel says why.

While it reads, Chrome shows a bar across every window: “Semantic Navigator” started debugging this browser. That's expected. Pressing **Cancel** on the bar stops the panel reading that tab until you press **↻**.

Chrome's tree is read when the panel opens, when the page navigates, and for a few seconds after you act. For any other change press **↻**, or turn on **Follow page changes** (**⟳**). It has no tab order of its own, because `tabindex` never reaches a native node, so its **TAB** view, next to **A11Y** in its toolbar, lists the tab stops of the extension's own reading of the page, in tab order, as [the TAB view](./reading-the-tab-view.md#how-tab-order-works) of the other panels does: a positive `tabindex` first, then document order. A frame is one stop where Tab enters it, and so is a scroll container that overflows and holds no stop. Neither models shadow roots or focus traps. Showing it reads nothing through Chrome, so the bar doesn't come up for it, and it works on a page Chrome's tree can't read. It takes a moment to read the page as it comes up. Chrome's tree and the other panels' trees never match exactly, by design: see [Two producers](./reading-the-a11y-view.md#two-producers).

The **TIMELINE** view, next to **TAB**, records what a keyboard and screen-reader user meets while you use the page: where focus goes and what live regions announce, beside what you did (a `click`, a `press` of a key that types no text, `type` into a field, never what you typed), one line each, in the order the page met them. A `Space` or `Enter` typed into a field the recorder can't see prints nothing, except inside the closed shadow root of a custom element that takes focus and has a widget role (a `treeitem` hosting a rename field), where it prints: that shows where words and lines broke, never a word. [Lines for what the user did](/packages/testing/flow#lines-for-what-the-user-did) has the rules. Press **● Record**, use the page, then **■ Stop**. It shows what a tree read at one moment can't, such as focus dropping to nothing when the focused element is deleted:

```
focus     button "Delete draft"
press     Enter
click     button "Delete draft"
focus     (none)
announce  status "Draft deleted."
```

Each line is a numbered row on a rail, its mark a circle for a focus move, a diamond for an announcement, red when it is assertive, and a square for what you did. The rest of the row is the line itself, coloured: a `(none)` in amber, with an empty mark, where focus went to nothing; `[hidden]` where it went somewhere assistive tech can't reach; `inserted` where a region arrived holding its text, and `revealed` where one came into view holding it, shown from hidden, which most screen readers announce in neither case. Under the rows, a key says what each of these marks means, for the ones the recording has, and hovering one says it too. Long names wrap rather than run off the panel, and while it records the list keeps the newest line in view, unless you have scrolled back to an earlier one.

**Copy** puts exactly the lines above on the clipboard, the lines [`recordTimeline`](/packages/testing/flow#recording-what-happened-in-between) prints, so a finding pastes straight into a test. **Clear** empties the list, and each **Record** starts a new one. Clicking a focus or announce line outlines its element on the page and scrolls to it, without moving focus, which would record a move of its own. Like the TAB view, it is the extension's own reading of the page, so it reads nothing through Chrome and its names come from this project's accessible-name rules, which can differ from Chrome's tree's. It records the top frame alone, not iframes. A recording covers one page: navigating ends it, and its lines stay until you clear them or record again. The lines live in the side panel's memory and nowhere else, and are gone when it closes.

Up to version 0.1.17, **Settings ▾** could switch the panel to the extension's own in-page tree, with its DOM view. Chrome's tree is the only one now.

## Using the panel

Chrome's tree works the same way as the panel of [`@real-a11y-dev/inspector`](/packages/inspector), [`<SemanticNavigator />`](/packages/react) and the [Storybook addon](/packages/storybook-addon). For what each view shows, see [Reading the tree](/guide/reading-the-a11y-view).

- **Search and role filters.** The search box (`/`) keeps the rows whose role, name, tag, attributes or text match, with the rows above them. **Headings**, **Links**, **Buttons**, **Forms**, **Landmarks** and **Images** each list just those nodes.
- **Selecting a row** outlines its element on the page, scrolls it into view and focuses it if it can take focus. Hovering a row outlines it. The [inspector](/packages/inspector#config) and [`<SemanticNavigator />`](/packages/react#props) do these only if you opt in, with `highlightOnHover`, `scrollHostOnSelect` and `focusHostOnActivate`.
- **Jump chips** link a control to what it controls, such as a menu button and its menu: `→ menu "Options"` and `← button "Options"`. `Alt`+`J` follows one.
- **Modal dialogs.** When the page opens a `<dialog>` with `showModal()`, the tree re-roots to it, as a screen reader gets it. A dialog a library such as Radix opens by hiding the rest of the page with `aria-hidden` leaves the page out of the tree the same way. Either way, when the dialog closes the page comes back with the rows you had opened still open. Any other element with `role="dialog"` stays in place among the rest of the page. The panel doesn't check that focus stays in the dialog or that Escape closes it: try both.
- **Long names** end in an ellipsis. Hover one, or turn on **Settings ▾** → **Show full names**.
- **What changed.** Each time Chrome's tree is read again, the rows new since the read before flash green and the rows that changed flash amber, then keep a coloured edge until the next read. The top row of something new says _new_, a changed row says _changed_, with what changed underlined or outlined, and a collapsed row says what changed under it. What the page added opens. The bar under the tree counts the changes, lists the removed rows, and goes from change to change, as `Alt`+`N` does. A screen reader hears what a read you caused found. The [inspector](/packages/inspector#what-changed), `<SemanticNavigator />` and the [Storybook addon](/packages/storybook-addon#what-changed) mark each update of the page the same way, and the inspector's and `<SemanticNavigator />`'s checkpoint (⎌) marks everything since you pressed it.

Only the extension has these:

- **Focus sync.** Focus moving on the page, by Tab, a click or the page's own script, selects that element's row.
- **Scoping.** Double-click a container row, or press `Ctrl`/`Cmd`+`Enter`, to show only that part of the page. Search, filters and **Copy** follow the scope. The breadcrumb above the tree, or `Esc`, takes you back. In the other panels, scope with the inspector's [`setRoot()`](/packages/inspector#setroot-root) or a different `root` for `<SemanticNavigator />`.
- **The live log.** When a live region (`role="status"`, `"alert"` or `"log"`, or `aria-live`) shows text it hasn't said, its text appears at the bottom of the panel, assertive in red and polite in blue. Use it to check that toasts, validation errors and loading messages are announced. It reads the page by the same rule as the **TIMELINE** view's `announce` lines. It approximates a screen reader: it shows the region's whole text, and doesn't watch iframes.
- **The key bar.** `Esc`, `Tab`, `Shift+Tab`, `Enter`, `Space`, `↓` and `↑` go to whatever has focus on the page, for example to open a combobox and pick an option.
- **Copy ▾** puts the tree on the clipboard as a Markdown report for a bug tracker, headed by the URL, which tree it came from and the scope, with the tab sequence too while the **TAB** view shows. Field values are left out.
- **Frames.** Each iframe's tree sits under its `<iframe>` row, cross-origin frames included.

### Keyboard

| Key | In the tree |
|---|---|
| `↑` / `↓` | Previous / next row |
| `→` / `←` | Expand / collapse the row, or move into it / to its parent |
| `Home` / `End` | First / last row |
| `Enter` | Run the row's action: click, toggle, step a slider up (`Shift`+`Enter` steps down) |
| `Space` | Expand or collapse the row |
| `*` | Expand every sibling of the row |
| `/` | Move to the search box |
| Letters | Jump to the next row whose name starts with what you type |
| `Alt`+`J` / `Alt`+`Shift`+`J` | Follow the row's jump chip / go back |
| `Ctrl`/`Cmd`+`Enter` / `Esc` | Extension only: scope to the row / leave the scope |
| `Alt`+`N` / `Alt`+`Shift`+`N` | Next / previous change |

## Privacy

Everything happens in your browser. The extension makes no network requests and has no account or tracking. It stores its settings and, while its debugger is attached, which tab it's reading. Password, one-time-code and card fields show `[redacted]`, and **Copy** leaves field values out. The [privacy policy](/privacy) lists every permission it asks for and why.

## Troubleshooting

- **"This page can't be inspected."** Chrome doesn't let extensions run on `chrome://` pages, the Chrome Web Store or the PDF viewer. On an ordinary page, reload and press **Try again**.
- **The panel is empty after switching tabs.** That's deliberate. Press **Load tree** or **↻**.
- **Chrome's tree can't read the page.** Usually DevTools is open on that tab: close it, then press **↻**. The **TAB** view still lists the tab order meanwhile.
- **Chrome's tree stopped updating.** **Cancel** on Chrome's bar, or a failed read, pauses it. Press **↻**.

## Install

Install [Semantic Navigator from the Chrome Web Store](https://chromewebstore.google.com/detail/semantic-navigator/gnnepgbbecnlomngfemkadnbeaopleom). Chrome may warn *"Proceed with caution — not trusted by Enhanced Safe Browsing"* on first install. That's its default for any newly listed extension, not a finding about this one: click **Continue to install**.

To build it from source, see the [extension's README](https://github.com/real-a11y/real-a11y-dev/blob/main/packages/extension/README.md#installation-from-source).
