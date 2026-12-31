# @real-a11y-dev/semantic-navigator-extension

<!--
  Maintained by hand. The extension is `private` and is excluded from
  Changesets (see `ignore` in `.changeset/config.json`), so it gets no
  auto-generated changelog. When you bump the extension's version at
  release time, add the matching entry here. Entries reference the PR that
  landed the change; versions match `package.json`/`public/manifest.json`.

  This file records what reached USERS. Changes confined to the dev-only
  dogfood build (`pnpm build:dogfood`, everything behind the `__DOGFOOD__`
  constant, such as `DogfoodPanel`) get NO entry: that code is
  dead-code-eliminated from the store bundle, so an entry here would describe
  a feature nobody on the listing can reach. Native mode itself ships in the
  store build, so its changes go here like any other.
  Anything that changes the shipped bundle does need an entry, even if it
  also touches dogfood code.
-->

## Unreleased

- The side panel's tree shows `aria-current` and the authored sort, position
  and index of a row: a `current` badge next to the name, and `sort`,
  `posinset`, `setsize` and the `col*`/`row*` badges where a page sets them.
  Chrome's accessibility tree leaves them out, so the panel now reads them
  from the DOM walk each read already makes, with no new permission. A field's
  placeholder stays out of the copied report
  ([#954](https://github.com/real-a11y/real-a11y-dev/pull/954)).
- Internal refactor, no behaviour change: `NativeTreeView`'s prop types and
  its tree walks moved into two sibling modules
  ([#949](https://github.com/real-a11y/real-a11y-dev/pull/949)).
- A click from the side panel moves keyboard focus as a real mouse click does:
  to the clicked control, or its nearest focusable ancestor, before the
  `click` event, and off whatever had focus when nothing under the press can
  take it. A page that cancels `mousedown` keeps focus where it was. Until now
  a click left focus untouched, so the page's click handler saw `<body>` as
  the active element
  ([#939](https://github.com/real-a11y/real-a11y-dev/pull/939)).
- Internal refactor, no behaviour change: the role-filtered list and the TAB
  view handle Enter and type-ahead in two shared helpers
  ([#932](https://github.com/real-a11y/real-a11y-dev/pull/932)).
- Internal refactor, no behaviour change: the follow window takes a read's
  three times as one named object
  ([#938](https://github.com/real-a11y/real-a11y-dev/pull/938)).
- Internal refactor, no behaviour change: the native path's recovery funnel
  takes its log and its booking options as one object
  ([#942](https://github.com/real-a11y/real-a11y-dev/pull/942)).
- Internal: the background script's frame-send helpers moved into their own
  module. No behaviour change
  ([#946](https://github.com/real-a11y/real-a11y-dev/pull/946)).

## 0.1.24

### Patch Changes

- The TAB view and the key bar's Tab stop a radio group on its checked radio
  when that radio carries a role of its own
  (`<input type="radio" checked role="button" aria-pressed="true">`), as
  Chrome's Tab does. They stopped on the group's first radio before. Where a
  sensitive field's choice is withheld, the stop is still the first radio
  ([#917](https://github.com/real-a11y/real-a11y-dev/pull/917)).
- Internal refactor, no behaviour change: the native read builds its field
  stand-ins (`fieldStandIns`) in named helpers
  ([#918](https://github.com/real-a11y/real-a11y-dev/pull/918)).
- Internal refactor, no behaviour change: the content script's focus report
  asks one helper whether a `focusin` is the one a native reveal's arm drops
  ([#914](https://github.com/real-a11y/real-a11y-dev/pull/914)).
- Internal refactor, no behaviour change: the native tree view's toolbar, role
  filter bar and row action buttons moved out of `NativeTreeView.tsx` into
  their own components, to meet the size budget
  ([#916](https://github.com/real-a11y/real-a11y-dev/pull/916)).
- Internal refactor, no behaviour change: the native read's field reads are
  split into named steps and the enrichment that follows them moved out of
  `native-core.ts`, to meet the size budget
  ([#909](https://github.com/real-a11y/real-a11y-dev/pull/909)).
- Internal refactor, no behaviour change: the role-filtered list and the TAB
  view work out where an arrow key, Home or End moves the selection in one
  shared helper
  ([#904](https://github.com/real-a11y/real-a11y-dev/pull/904)).
- Internal refactor, no behaviour change: two steps of the background
  worker's look after unplaced frames moved to `frame-place-requests.ts`
  ([#905](https://github.com/real-a11y/real-a11y-dev/pull/905)).
- Internal, no behaviour change: the bundled panel can leave elements out of
  a live tree (`exclude`), stays quiet about changes inside them, and lists
  over a tree what it was read without. No view of the extension asks for
  it, and Chrome's tree carries no such list
  ([#908](https://github.com/real-a11y/real-a11y-dev/pull/908)).
- The TAB view no longer says where a stop stands in its list when its name is
  withheld: an item in the popup of a password or payment field reads
  `option "[redacted]"` with no `roledescription`, in a copied view too
  ([#902](https://github.com/real-a11y/real-a11y-dev/pull/902)).
- Internal, no behaviour change: the bundled page walk can now say whether a
  modal dialog had hidden the page once a read leaves elements out
  (`exclude`), and the bundled serializers can open a snapshot with what its
  read left out. No view of the extension asks for either
  ([#907](https://github.com/real-a11y/real-a11y-dev/pull/907)).
- The side panel's `aria-controls` chips now come from the tree's resolved
  relations, not a separate read, and a panel a button controls shows as a
  `generic` row even when nothing else gives it a role. Chips behave as
  before otherwise. Chrome's tree also carries `details`, `errormessage`,
  `flowto` and `activedescendant` as data, with no chips for them, and a row's
  change list reports a changed relation. A relation never names an option
  whose choice is withheld for a sensitive field. ([#903](https://github.com/real-a11y/real-a11y-dev/pull/903))
- Chrome's tree now shows a live region's `live`, `atomic` and `relevant`, and
  a list box, tab list, tree or grid's `multiselectable`, as row badges. A
  property whose value is `false` (`multiselectable=false`, `atomic=false`) gets
  no badge, as a false state doesn't
  ([#900](https://github.com/real-a11y/real-a11y-dev/pull/900)).
- Internal refactor, no behaviour change: the background worker's frame
  recovery moved to its own module
  ([#896](https://github.com/real-a11y/real-a11y-dev/pull/896)).
- Internal refactor, no behaviour change: the native tree's normalizer checks
  for a named text run in one helper
  ([#895](https://github.com/real-a11y/real-a11y-dev/pull/895)).
- Internal: the bundled panel's `TreeView` can report the view the user
  picks in its toolbar, for the inspector's new `onViewModeChange`. The side
  panel doesn't use it. No behaviour change
  ([#898](https://github.com/real-a11y/real-a11y-dev/pull/898)).
- Internal: the bundled in-page read can leave elements out of what it returns,
  for the CLI's `--exclude`. The extension never asks it to. No behaviour change
  ([#894](https://github.com/real-a11y/real-a11y-dev/pull/894)).
- The TAB view and the key bar's Tab follow the keys Chromium presses: a radio
  group is one stop, on its checked radio or its first, and a focusable control
  inside `aria-hidden` is a stop, marked `[aria-hidden]`. The content script
  reads the DOM view for them, so the tree it sends while the TAB view shows
  is larger
  ([#881](https://github.com/real-a11y/real-a11y-dev/pull/881)).
- Internal: the bundled engine locates a finding inside a shadow root from its
  host (`#logo >>> a`). The side panel prints no finding locators, so nothing
  it shows changes ([#874](https://github.com/real-a11y/real-a11y-dev/pull/874)).
- Internal refactor, no behaviour change: the bundled DOM observer, which
  keeps the TAB view current, handles a node leaving `<body>` in one method
  ([#873](https://github.com/real-a11y/real-a11y-dev/pull/873)).
- The TIMELINE view marks a live region that came into view already holding
  its text, shown from `hidden`, `display: none`, `visibility: hidden`,
  `inert` or `aria-hidden`: its line ends in `{revealed}`, drawn as
  `{inserted}` is, and the key under the rows says what it means
  ([#880](https://github.com/real-a11y/real-a11y-dev/pull/880)).
- Internal: the page-key matching moved out of `native-core.ts` into its own
  module. No behaviour change
  ([#876](https://github.com/real-a11y/real-a11y-dev/pull/876)).
- Internal: `withheldFields`' markup pass in the native read is simpler, to meet the
  complexity budget; no behaviour change
  ([#877](https://github.com/real-a11y/real-a11y-dev/pull/877)).
- Internal: the bundled engine's tree `source` can record the selector a
  native read was scoped to (`root`), for the Playwright adapter. The side
  panel reads the whole document, so nothing it shows changes
  ([#849](https://github.com/real-a11y/real-a11y-dev/pull/849)).
- Internal: the bundled DOM observer now ignores changes and field input inside
  one of the project's own panels, which extraction already left out of the
  tree, and watches inside a portaled dialog that was already open when it
  started. No behaviour change in the extension: its panel isn't in the page,
  and its content script observes the whole document, where portal watching
  doesn't apply
  ([#848](https://github.com/real-a11y/real-a11y-dev/pull/848)).
- Internal: the page-key numbering stages of the native read moved out of
  `native-core.ts` into their own module; no behaviour change
  ([#846](https://github.com/real-a11y/real-a11y-dev/pull/846)).
- Internal: the bundled panel package's element picker now selects a pick's
  row in the TAB view and the role-filter list. The side panel uses only
  helpers from that package, not its panel, so nothing it shows changes
  ([#844](https://github.com/real-a11y/real-a11y-dev/pull/844)).
- Internal: the bundled engine's in-page walk now gives an open modal
  `dialog` or `alertdialog` the `modal` state, as Chromium does. The side
  panel shows Chromium's own tree, so nothing it shows changes
  ([#839](https://github.com/real-a11y/real-a11y-dev/pull/839)).
- Internal: the in-page walk no longer gives an element that only
  `tabindex="-1"` makes focusable a `click` action. The TAB view lists tab
  stops only, which never held such an element, so nothing the panel shows
  changes ([#842](https://github.com/real-a11y/real-a11y-dev/pull/842)).
- Internal: the `chrome.debugger` frame transport moved out of
  `debugger-session.ts` into its own module; no behaviour change
  ([#828](https://github.com/real-a11y/real-a11y-dev/pull/828)).

## 0.1.23

### Patch Changes

- **The TIMELINE view records what you do on the page**, beside where focus
  goes and what live regions announce: a `click` line for a click, a `press`
  line for a key that types no text, and a `type` line naming the field you
  typed into, never what you typed. Each has a square mark on the rail, and
  Copy carries them, as `recordTimeline` prints them. The live-region line
  at the bottom of the panel is unchanged. ([#825](https://github.com/real-a11y/real-a11y-dev/pull/825))
- Selecting a TAB row for a scrollable `<a>` with no `href` moves focus to it, and one for a form with a control named `focus` no longer mutes focus tracking
  ([#824](https://github.com/real-a11y/real-a11y-dev/pull/824)).
- The TAB view lists a scroll container that overflows and holds no stop of its own, as Chrome's Tab does since Chromium 130, and the key bar's Tab moves focus onto it
  ([#819](https://github.com/real-a11y/real-a11y-dev/pull/819)).
- **No change in the panel.** The shared tree type gains an optional
  `source.document` (the id of the document a native tree was read from),
  which the side panel doesn't set or read. ([#815](https://github.com/real-a11y/real-a11y-dev/pull/815))
- Internal: the timeline recorder, shared with the npm packages, reads where
  focus is at a click or key on a page that sent no focus event, so the
  TIMELINE view's click and key lines (above) come after the focus they moved
  ([#817](https://github.com/real-a11y/real-a11y-dev/pull/817)).
- Internal, no visible change: the native tree read's session, document and
  frame types and its frame limits moved out of `native-core.ts` into their
  own module
  ([#814](https://github.com/real-a11y/real-a11y-dev/pull/814)).
- Chrome's tree withholds a sensitive popup's choice that Chrome folds into an
  option's name: a chosen option marked by an icon labelled "chosen" read
  `option "03 chosen"`, and now reads `[redacted]`, as the icon already did.
  So does a name a sensitive field's value was folded into, such as a button
  holding text labelled by a card field
  ([#811](https://github.com/real-a11y/real-a11y-dev/pull/811)).
- **The TIMELINE view reads at a glance.** Each line is a numbered row on a
  rail, marked with a circle for a focus move and a diamond for an
  announcement (red when assertive), and its text is coloured part by part.
  Focus going to nothing (`(none)`), focus somewhere assistive tech can't
  reach (`[hidden]`) and a region that arrived holding its text (`inserted`)
  stand out, and a key under the rows says what each one in the recording
  means. Long names wrap instead of
  running off the panel, the list keeps the newest line in view while it
  records unless you scroll back, and before the first line it says what it
  records. **Clear** and **Copy** sit with the status line, and Record's and
  Stop's names leave out their `●` / `■`. **Copy** pastes the same lines as
  before
  ([#809](https://github.com/real-a11y/real-a11y-dev/pull/809)).
- Internal, no visible change: the TIMELINE view's rows, and the reader that
  styles a line part by part, moved into the shared UI and line-format
  packages, so the Storybook addon's Semantic Timeline panel shows the same
  rows. A row's marks are now one `data-marks` attribute
  ([#812](https://github.com/real-a11y/real-a11y-dev/pull/812)).
- Internal, no visible change: the bundled core gains a helper the audit's
  `label-title-only` rule uses to read what a field's labels lend its name.
  The extension runs no audit, so nothing it shows changes
  ([#807](https://github.com/real-a11y/real-a11y-dev/pull/807)).
- Chrome's tree withholds a sensitive field's choice when the field points at
  the chosen option itself (`aria-controls` naming the option, not the list
  around it): a button named or described by that option read "03", and now
  reads `[redacted]` with its description dropped, hidden list or not, and
  so does one named by a part of the option. The option keeps its own
  name ([#808](https://github.com/real-a11y/real-a11y-dev/pull/808)).
- Internal: the native read's per-frame numbering moved out of `native/index.ts` into its own module, with no change to behaviour
  ([#805](https://github.com/real-a11y/real-a11y-dev/pull/805)).
- Internal refactor, no behaviour change: the bundled core's live tree, which
  keeps the TAB view current, marks the elements that refer to a changed id
  through one helper. Which stops are re-read, and when, is unchanged
  ([#804](https://github.com/real-a11y/real-a11y-dev/pull/804)).
- Chrome's tree prints the specs' role for the elements Chrome gives a role
  name of its own: a month, week or local date-time input is
  `html-input-month`, `html-input-week` or `html-input-datetime-local` (not
  `DateTime`), a color input `html-input-color` (not `ColorWell`), a layout
  table `table` / `row` / `cell`, a `<legend>` `html-legend`, a
  `<figcaption>` `caption`, a `<summary>` `html-summary`, an `<iframe>`
  (with `role="none"` too) `html-iframe`, `<math>` `math`, a root `<svg>`
  `graphics-document`, and an `<abbr>`, `<ruby>`, `<canvas>`, `<object>` or
  `<embed>` `html-abbr`, `html-ruby`, `html-canvas`, `html-object` or
  `html-embed`
  ([#796](https://github.com/real-a11y/real-a11y-dev/pull/796)).
- Internal, no visible change: the bundled core's in-page walk now records
  `posinset`, `setsize`, `sort`, row and column indexes and `placeholder` on
  the roles that support them. The TAB view and its Copy and Export print
  none of them, so nothing it shows changes
  ([#793](https://github.com/real-a11y/real-a11y-dev/pull/793)).
- The TAB view refreshes a tab stop's name, and the name it lends to a
  heading or cell around it, when a separate `<label for>` naming it is added
  or removed, rather than keeping the old name until the next full read
  ([#791](https://github.com/real-a11y/real-a11y-dev/pull/791)).
- Internal refactor, no behaviour change: the content script's readers of
  focus inside shadow roots moved from `content.ts` into `shadow-focus.ts`
  ([#787](https://github.com/real-a11y/real-a11y-dev/pull/787)).
- Internal, no visible change: the bundled core now resolves ID references
  (`aria-labelledby`, `aria-describedby`, `aria-owns` and the like) within a
  tree that isn't in the document. The extension only walks attached
  pages, so nothing it shows changes
  ([#806](https://github.com/real-a11y/real-a11y-dev/pull/806)).
- Internal, no visible change: the bundled core now resolves a `<label for>`
  within a tree that isn't in the document. The extension only walks attached
  pages, so nothing it shows changes
  ([#792](https://github.com/real-a11y/real-a11y-dev/pull/792)).
- The TAB view names a `<button>` from its `<label>`, ahead of its content,
  as Chrome's tree already does: a `<button role="combobox">` named by
  `<label for>` no longer shows as an unnamed combobox
  ([#785](https://github.com/real-a11y/real-a11y-dev/pull/785)).
- Internal refactor, no behaviour change: `searchNativeTree` in
  `native-search.ts` matches a node's states and properties with one helper,
  and builds each filter's visibility set with another
  ([#779](https://github.com/real-a11y/real-a11y-dev/pull/779)).
- Internal refactor, no behaviour change: the native tree's field-role tables
  moved from `native-core.ts` to `native-withholding.ts`
  ([#780](https://github.com/real-a11y/real-a11y-dev/pull/780)).
- **The TAB view reads a spinbutton's implicit value of 0.** A
  `role="spinbutton"` with no `aria-valuenow` or `aria-valuetext` now gives
  the value `0` in the in-page walk, and lends it to the name around it, as
  Chrome's tree already does
  ([#778](https://github.com/real-a11y/real-a11y-dev/pull/778)).
- **Chrome's tree prints HTML-AAM's roles for a description list, a date
  input and a time input, and drops an unnamed form.** A `<dl>` reads `list`
  (Chrome calls it `DescriptionList`), a date input `html-input-date` (`Date`)
  and a time input `html-input-time` (`InputTime`), as the TAB view already
  did. A `<form>` with no accessible name is no longer shown as a `form`
  landmark (HTML-AAM §3.5.45); a named one still is. Copied and exported
  tree text keeps a focused `generic` line, so `[focused]` shows where focus
  went
  ([#776](https://github.com/real-a11y/real-a11y-dev/pull/776)).

## 0.1.22

### Patch Changes

- **The TAB view's copied and exported text names a stop's popup and role
  description.** The in-page walk now reads `aria-haspopup` and
  `aria-roledescription`, as Chrome's tree already did, so a stop's `{…}`
  block in Copy and Export gains `haspopup=menu` (`haspopup=listbox` for a
  combobox) and `roledescription="…"`. The TAB view's rows are unchanged
  ([#764](https://github.com/real-a11y/real-a11y-dev/pull/764)).
- **Typing reaches the page's document from inside a shadow root.** Typing
  into a field, from the A11Y view or the TAB view, now sends its `input` and
  `beforeinput` events composed, as a browser does for a person's typing, so
  a page listening on the document hears it when the field is inside a shadow
  root. `change` stays uncomposed, as it is natively.
  ([#751](https://github.com/real-a11y/real-a11y-dev/pull/751))
- **The TAB view no longer reads a combobox that can't take focus.** An ARIA
  `role="combobox"` with no `tabindex`, that isn't editable or an `<input>`,
  gives no value and lends nothing to the name around it, as in Chromium
  ([#761](https://github.com/real-a11y/real-a11y-dev/pull/761)).
- **Internal refactor, no behaviour change.** The native dispatch helpers
  (`NativeAction`, `backendNodeIdFrom`, the frame-transport lookup) moved from
  `native/native-core.ts` to `native/native-dispatch-support.ts`
  ([#759](https://github.com/real-a11y/real-a11y-dev/pull/759)).
- **Internal refactor, no behaviour change.** `classifyTabUrl` in
  `native/capability.ts` reads its blocked schemes from two sets and checks
  `about:` pages and the Web Store in helpers
  ([#756](https://github.com/real-a11y/real-a11y-dev/pull/756)).
- **A TIMELINE view, next to A11Y and TAB.** Press **● Record**, use the page,
  and the panel lists where focus went and what live regions announced, one
  line each, in the order the page made them: focus dropping to nothing when
  the focused item is deleted, say. **■ Stop**, **Clear** and **Copy**, which
  puts exactly the lines `@real-a11y-dev/testing`'s `recordTimeline` prints on
  the clipboard. Clicking a line outlines its element on the page without
  moving focus. It records the top frame only, ends when the page navigates,
  and keeps its lines in the side panel's memory alone. No new permission
  ([#745](https://github.com/real-a11y/real-a11y-dev/pull/745)).
- **The TIMELINE view flags a live region that arrived holding its text.**
  Its announce line ends in `{inserted}` (`announce  status "Saved." {inserted}`)
  when the region was put on the page already holding the message, which most
  screen readers don't announce. Not on an `alert`, nor on a region added to a
  live container already on the page, which announces it. The lines Copy puts
  on the clipboard carry it too, as `recordTimeline`'s do
  ([#752](https://github.com/real-a11y/real-a11y-dev/pull/752)).
- **The live log reads announcements by the TIMELINE view's rule.** A region
  is logged when it shows text it hasn't said, as the TIMELINE view's
  `announce` lines are, rather than whenever its whole text differs from what
  it showed last, after a 200 ms wait: an entry the region only re-renders or
  trims no longer logs again
  ([#745](https://github.com/real-a11y/real-a11y-dev/pull/745)).
- **A TIMELINE recording never outlives a panel closed as it starts.**
  Closing the side panel while its **● Record** is still on the way never
  starts the recording, so the page is not left recording with no panel to
  stop it
  ([#757](https://github.com/real-a11y/real-a11y-dev/pull/757)).
- **Internal refactor, no behaviour change.** The read's types and the
  transport-free enrichment helpers move out of `native-core.ts` into
  `native-core-types.ts` and `native-ax-enrichment.ts`
  ([#750](https://github.com/real-a11y/real-a11y-dev/pull/750)).
- **No change to the TAB view.** The in-page walk the TAB view and the key bar's
  Tab use gained a range widget's `valuemin`/`valuemax` in `a11y.properties`;
  neither view prints them, and the A11Y view reads Chromium's own tree
  ([#748](https://github.com/real-a11y/real-a11y-dev/pull/748)).
- **Internal refactor, no behaviour change.** `dispatchNative` in `native-core.ts`
  is split into smaller helpers
  ([#734](https://github.com/real-a11y/real-a11y-dev/pull/734)).
- Internal: the panel's tree can start on a role filter, for the snapshot
  report in `@real-a11y-dev/testing`. The extension re-bundles the panel and
  never asks for one, so nothing changes for users
  ([#726](https://github.com/real-a11y/real-a11y-dev/pull/726)).
- **Internal refactor, no behaviour change.** The raw accessibility-tree
  withholding helpers moved out of `native-core.ts` into their own module
  ([#730](https://github.com/real-a11y/real-a11y-dev/pull/730)).
- **An unlabeled file input reads `button ""` in the A11Y view.** The view
  showed Chromium's own button text, "Choose File", as the input's name, which
  hid it from the audit. A name the page gives it is unchanged.
  ([#727](https://github.com/real-a11y/real-a11y-dev/pull/727))
- Internal refactor, no behaviour change: the live-region observer and the
  field state read the page's text through `pageText` and `liveRegionLevel` in
  `core`, where the reader moved so `@real-a11y-dev/testing`'s timeline can
  share it, instead of a copy of their own.
  ([#728](https://github.com/real-a11y/real-a11y-dev/pull/728))
- **The TAB view lists a frame as a tab stop.** An `<iframe>` now appears once,
  where Tab enters it, unless the frame's own stops are listed in its place; the
  key bar's Tab can move focus onto the frame's document. Keyboard-focusable
  scrollers are still not listed.
  ([#719](https://github.com/real-a11y/real-a11y-dev/pull/719))
- Internal refactor, no behaviour change: the field-value helpers moved out of
  `native/native-core.ts` into `native/native-field-values.ts`
  ([#716](https://github.com/real-a11y/real-a11y-dev/pull/716)).
- **The TAB view no longer calls a date, time or color input a text box.**
  HTML-AAM gives these input types no ARIA role, so a tab stop on one now reads
  `html-input-date`, `html-input-time`, `html-input-color` and so on, and a file
  input reads `button`, instead of `textbox`. ([#710](https://github.com/real-a11y/real-a11y-dev/pull/710))
- The check that skips CSS generated content under jsdom now holds when a test
  fakes `navigator.userAgent`. The extension never runs under jsdom, so nothing
  it shows changes; the entry records the engine it ships.
  ([#715](https://github.com/real-a11y/real-a11y-dev/pull/715))

- **Internal: the extractor no longer widens a read scoped to a root for a live
  region the page renders beside that root.** The extension re-bundles the
  updated extractor. Nothing changes for users: the TAB view reads each frame
  from `<body>`, where the rule never applies
  ([#705](https://github.com/real-a11y/real-a11y-dev/pull/705)).

- **Internal: the extractor no longer counts a menubar as an overlay.** A
  read scoped to a root widened to the whole page whenever a
  `role="menubar"` sat outside it, such as a site's top navigation. The
  extension re-bundles the updated extractor. Nothing changes for users: the
  TAB view reads each frame from `<body>`, where the rule never applies
  ([#707](https://github.com/real-a11y/real-a11y-dev/pull/707)).

- **A popup indicator's badge reads `haspopup=menu`, not `hasPopup=menu`.**
  Chrome's tree now keys the property in lowercase, like every other
  property, and a `roledescription` that is empty or only whitespace no
  longer shows a badge ([#713](https://github.com/real-a11y/real-a11y-dev/pull/713)).

## 0.1.21

### Patch Changes

- **The TAB view names no tab stop that says a sensitive popup's choice.**
  Under a roving `tabindex` a popup's one stop is its chosen item, so the TAB
  list of a payment field's month list box read `option "03"`, and a date
  grid's pressed day `button "31"`. Such a stop now reads `[redacted]`, search
  doesn't find it by its text, and the feedback after activating it names
  nothing either. The popup's other controls keep their names. The content
  script also no longer reads the choice for typing into a field or stepping a
  slider, which no feedback line names an item after ([#704](https://github.com/real-a11y/real-a11y-dev/pull/704)).

- **The TAB view's feedback after picking an item in a sensitive popup names
  no item.** Activating an option or tree item in a payment or credential
  field's popup from the TAB view read `Click: 03`, which says what the field
  holds. The page now says, as the action lands, whether the item sits where
  its choice is withheld, and the line reads `Selected an option in this
  field`, as Chrome's tree's already did. An ordinary option or tree item still
  names itself, and a radio or menu item that carries no `checked` is no longer
  taken for a withheld one
  ([#701](https://github.com/real-a11y/real-a11y-dev/pull/701)).

- **A sensitive combobox's popup no longer says which item is chosen by
  `checked`, `pressed` or `current`.** Chrome's tree dropped only `selected`
  there, so a payment combobox whose popup is a menu printed
  `menuitemradio "03/31" {checked}`, and so did an option marked with
  `aria-checked`, a radio in a dialog popup, and a pressed day button in a date
  picker. They no longer print a choice state, in Chrome's tree or the TAB view;
  a checkbox there keeps its own. A menu or radio group now counts as a popup a
  choice is made in, so a name that reads the chosen item reads `[redacted]`,
  and so does one that reads an option marked `aria-current`, which Chrome's
  tree doesn't report. The feedback after picking such an item, from either
  view, names only that a choice was made
  ([#698](https://github.com/real-a11y/real-a11y-dev/pull/698)).

- **A paragraph with links reads in order.** The tree showed a paragraph's own
  text as its name and its links after it, so a sentence with two links read
  `paragraph "You accept our and have read our ."`. Each run of text is now a
  `text` row between the links, where Chrome's own tree has it. The same goes
  for a list item, a block quote and the other prose elements; a paragraph with
  only text is unchanged. ([#699](https://github.com/real-a11y/real-a11y-dev/pull/699))

- **A sensitive combobox's popup no longer says which option is chosen.**
  Chrome's tree already dropped `selected` in the listbox a payment or
  credential combobox names in `aria-controls`; it now does the same for one it
  owns (`aria-owns`) or points `aria-activedescendant` into, for everything an
  ARIA 1.1 `role="combobox"` wrapper around such a field holds or relates to,
  and for a listbox behind a `role="presentation"` wrapper, a relation Chrome
  drops, which the read finds in the document instead. A name built around the
  popup no longer carries the choice either: `<label>Expiry month <input
  role="combobox" autocomplete="cc-exp-month" aria-controls="lb"> <ul
  role="listbox" id="lb">…</ul></label>` read `Expiry month 03`, in Chrome's
  tree and the TAB view, and now reads `[redacted]`. Nothing in such a popup
  keeps a description, and a multi-row `<select>` for a card's expiry lends
  its choice to no name
  ([#693](https://github.com/real-a11y/real-a11y-dev/pull/693)).

- **Internal: the native tree's in-page marker actions moved to their own
  module.** No behaviour change ([#697](https://github.com/real-a11y/real-a11y-dev/pull/697)).

- **The TAB view's names read through lists, cells and visible tooltips.** The
  extension re-bundles the updated extractor: a tab stop `<button><ul><li>One</li><li>Two</li></ul></button>`
  is named `One Two` and `<button>Save<span role="tooltip">Saves the file</span></button>`
  `SaveSaves the file`, as in Chromium's own tree
  ([#695](https://github.com/real-a11y/real-a11y-dev/pull/695)).

- **The TAB view's names include CSS generated content and `text-transform`.**
  The extension re-bundles the updated extractor: a tab stop `<button
  class="x">label</button>` with `.x::before { content: "before " }` is named
  `before label`, and an uppercase heading's name is uppercase, as in Chromium's
  own tree
  ([#690](https://github.com/real-a11y/real-a11y-dev/pull/690)).

- **Copied and exported text carries each node's states.** The tree and the
  TAB view's tab sequence, as Copy and export write them, print a `{…}` block
  after a node's name with its states, description and announced properties:
  `checkbox "Subscribe" {checked=false}`, `button "Menu" {expanded=false,
  haspopup=menu}`. Before, a checked and an unchecked checkbox copied as the
  same line. The side panel's own rows are unchanged
  ([#686](https://github.com/real-a11y/real-a11y-dev/pull/686)).

- **The TAB view's engine no longer gives an element a description that only
  repeats its own text.** The extension re-bundles the updated extractor: a
  link `<a title="Setup">Setup</a>` has no description, as in Chromium's own
  tree ([#686](https://github.com/real-a11y/real-a11y-dev/pull/686)).

## 0.1.20

### Patch Changes

- **The TAB view's engine extracts deeply nested pages faster.** The extension
  re-bundles the updated extractor, whose text previews are now built once per
  extraction instead of once per nesting level. Nothing on screen changes
  ([#669](https://github.com/real-a11y/real-a11y-dev/pull/669)).

- **The TAB view's engine reads a field's invalid state.** The extension
  re-bundles the updated extractor, which now records `invalid` from
  `aria-invalid` and from the field's own validity. The TAB view lists tab
  stops without their states, and the A11Y tree is Chrome's own, which
  already showed it, so nothing on screen changes
  ([#667](https://github.com/real-a11y/real-a11y-dev/pull/667)).

- **The side panel tree no longer shows an extra `MenuListPopup` row under a
  drop-down `<select>`.** Chrome's internal popup node, which is not an ARIA
  role, sat between the combobox and its options; the options now sit directly
  under the combobox, as the DOM producer prints them. The option picker still
  opens for a real `<select>`, and a custom `role="combobox"` still gets a plain
  click ([#662](https://github.com/real-a11y/real-a11y-dev/pull/662)).

- **The side panel no longer shows a `level` badge on every list item.**
  Chrome computes a list item's nesting depth as a `level`, which the panel
  listed (and copied out as `listitem "Item" (level 1)`) as if the page had set
  `aria-level`. Headings, tree items and tree-grid rows keep their level.
  ([#658](https://github.com/real-a11y/real-a11y-dev/pull/658))

- **The side panel no longer shows a sensitive field's value that Chrome
  reads into a name through another control's `<label>`.** A checkbox, a
  button or a date input with no value to lend gives its labels instead, so
  `<button aria-labelledby="c">` over a checkbox labelled
  `Code [482913]` (a one-time code field inside the label) showed as
  `button "Code 482913"`, and an `aria-describedby` pointing at the checkbox
  carried the code into a description. Such a name now reads `[redacted]` and
  such a description is dropped, for a hidden checkbox too, and for a cell or
  link around the checkbox. A label that holds no value, and an `aria-label`
  on the control, still name it
  ([#653](https://github.com/real-a11y/real-a11y-dev/pull/653)).

- **The TAB view lists an SVG link that uses `xlink:href` as a link.** The
  extension re-bundles the updated extractor: an SVG `<a xlink:href="/">` is
  `link "y"` in the tab sequence, as in Chrome's tree, not `generic "y"`
  ([#657](https://github.com/real-a11y/real-a11y-dev/pull/657)).

- **The TAB view no longer lists a stop Chrome never focuses.** The extension
  re-bundles the updated extractor: an element whose `tabindex` is outside the
  signed 32-bit range (`tabindex="2147483648"`) is ignored as if it had none,
  and an element with `display: contents` is not a stop, though its focusable
  children still are
  ([#652](https://github.com/real-a11y/real-a11y-dev/pull/652)).

- **The TAB view names a stop labelled by a form control the way Chrome
  does.** The extension re-bundles the updated extractor, which reads a
  control that `aria-labelledby` points at by its own name: a button labelled
  by a checkbox whose `<label>` says "Agree" is "Agree", not the button's own
  text, and an empty field lends its label, `title` or placeholder. An empty
  field inside a heading or label lends its name the same way. A sensitive
  field's value still never does: such a name reads `[redacted]`. The side
  panel's tree is Chrome's own and already showed these names
  ([#651](https://github.com/real-a11y/real-a11y-dev/pull/651)).

- **The TAB view names a stop the way Chrome does when a form control sits
  in its label.** The extension re-bundles the updated extractor, which reads
  a control's value into the name around it: a checkbox labelled
  `Flash the screen [3] times` is "Flash the screen 3 times", not "Flash the
  screen times", and a button labelled by a text field reads what it holds.
  A password, one-time code or payment field's value never does: such a name
  reads `[redacted]`. The side panel's tree is Chrome's own and already showed
  these names ([#645](https://github.com/real-a11y/real-a11y-dev/pull/645)).

- **The side panel no longer shows a sensitive field's value in that field's
  own name.** Chrome reads a field listed in its own `aria-labelledby` by
  value, so a self-labelled card field showed as `textbox "Card 4111…"` and a
  password field as `textbox "PIN ••••"`. Such a name now reads `[redacted]`,
  and a description that reaches the field's own value is dropped, as for any
  other name built from a sensitive field. A `<label>` around the field still
  names it ([#643](https://github.com/real-a11y/real-a11y-dev/pull/643)).

- **The TAB view's engine drops `aria-selected` and `aria-checked` on roles
  that do not support them.** The extension re-bundles the updated extractor:
  an authored `aria-selected` on a `button`, or `aria-checked` on a `link`, no
  longer reads as a state in the content script's DOM walk, as Chromium does
  not expose one ([#646](https://github.com/real-a11y/real-a11y-dev/pull/646)).
  The A11Y tree is Chromium's own and is unchanged.

- **The TAB view's engine treats `visibility: collapse` as hidden.** The
  extension re-bundles the updated extractor, so an element styled
  `visibility: collapse` no longer counts as exposed when the content script
  walks tab stops and frame skeletons, as `visibility: hidden` already did
  ([#644](https://github.com/real-a11y/real-a11y-dev/pull/644)). The A11Y tree
  is Chromium's own and is unchanged.

- **The TAB view's engine reads a heading's `aria-level` correctly.** The
  extension re-bundles the updated extractor: `aria-level` on `h1`-`h6` now
  wins over the tag number, and `0`, negative or non-numeric values no longer
  produce a level of `0`, `-1` or `NaN`
  ([#642](https://github.com/real-a11y/real-a11y-dev/pull/642)). The A11Y tree
  is Chromium's own and is unchanged.

- **The TAB view's engine keeps a table's `caption` node.** The extension
  re-bundles the updated extractor, which no longer drops a `caption` whose
  text is also the table's name. The side panel's tree is Chrome's own and
  already showed it, and the TAB view lists tab stops only, so nothing on
  screen changes. ([#640](https://github.com/real-a11y/real-a11y-dev/pull/640))

- **Names keep a non-breaking space.** The extension re-bundles the updated
  extractor and native normalizer, so a name that carries a
  U+00A0 now shows it as Chromium reports it, instead of an ASCII space (and
  no longer drops one at either end). Tabs, line breaks and runs of ASCII
  spaces still fold to one space. ([#639](https://github.com/real-a11y/real-a11y-dev/pull/639))

- **The TAB view re-bundles the updated extractor**, which gained a strict mode
  for the CLI, the MCP server and `@real-a11y-dev/testing`. The extension never
  turns it on, so nothing the side panel shows changes
  ([#638](https://github.com/real-a11y/real-a11y-dev/pull/638)).

- **The TAB view's engine no longer slows down on pages that use `aria-owns`
  at scale.** The extension re-bundles the updated extractor, which now looks
  up an `aria-owns` owner in one index per extraction instead of rescanning the
  page for every orphaned list item, option or tree item. Nothing the side
  panel renders changes
  ([#637](https://github.com/real-a11y/real-a11y-dev/pull/637)).

- **The TAB view's engine now reads a native `<select>` option's `selected`
  state.** The extension re-bundles the updated extractor. Nothing the side
  panel renders changes: its A11Y view shows Chromium's own tree, which already
  reported it
  ([#631](https://github.com/real-a11y/real-a11y-dev/pull/631)).

- **The side panel's tree no longer lists the image Chrome draws inside an image
  input.** `<input type="image" alt="Go">` showed `button "Go"` holding an
  unnamed `img` from the control's own internals; it now shows the button alone,
  as WAI-ARIA 1.2 says a button's descendants are presentational. An `<img>` the
  page puts in a button is still listed.
  ([#632](https://github.com/real-a11y/real-a11y-dev/pull/632))

- **The TAB view no longer treats an unnamed `role="region"` or `role="form"` as
  a landmark.** The extension re-bundles the updated role resolution: such an
  element takes its next role token or its own role, as Chrome's tree does.
  ([#630](https://github.com/real-a11y/real-a11y-dev/pull/630))

- **The TAB view names an `aria-placeholder` input.** An `<input aria-placeholder="Email">`
  with no label, `title` or `placeholder` was listed as a `textbox` with no name;
  it now reads "Email", the name HTML-AAM gives and Chrome's tree shows.
  ([#629](https://github.com/real-a11y/real-a11y-dev/pull/629))

- **The TAB view names a submit, reset or image input.** A `<input type="submit">`
  or `type="reset"` with no `value` was listed as `button` with no name, and an
  image input with no `alt` or `title` the same; they now read "Submit",
  "Reset" and "Submit", the names HTML-AAM gives and Chrome's tree shows. A
  submit input's `title` no longer names it.
  ([#627](https://github.com/real-a11y/real-a11y-dev/pull/627))

- **A selected row's outline shows over an open menu or dialog.** Selecting
  or hovering a row whose element sits in something the page shows in the
  browser's top layer, a menu shown as a popover (a site's _For Business_
  menu, say) or a modal `<dialog>`, drew its outline in the right place but
  under it, so nothing showed. The outline is in the top layer now, over
  whatever the page shows there; it closes none of the page's menus, and
  Chrome's tree doesn't list it. Its border sits inside the element's edges
  on every page. ([#628](https://github.com/real-a11y/real-a11y-dev/pull/628))

- **The TAB view leaves `visibility: hidden` text out of names.** A control or
  heading named from content that includes `visibility: hidden` or `collapse`
  text no longer reads it, as in AccName 1.2 §2A and Chrome's tree; a descendant
  that sets `visibility: visible` again still counts.
  ([#616](https://github.com/real-a11y/real-a11y-dev/pull/616))

- **A menu or listbox that hides the rest of the page is marked new, not the
  page removed.** Radix's dropdown menu and select take the rest of the page
  out of Chrome's tree, as a modal dialog does, and the marks now treat them
  as they treat one: the menu new and nothing removed, then, once it closes,
  what it changed on the page. ([#617](https://github.com/real-a11y/real-a11y-dev/pull/617))

- **A dialog that closes by itself takes its marks with it.** An automatic read
  that finds nothing else changed left the closed dialog's rows marked; it now
  clears them. ([#617](https://github.com/real-a11y/real-a11y-dev/pull/617))

- **Focus stays in the panel when the changes bar goes.** A read that finds
  nothing changed takes the bar away; with focus on one of its buttons, focus
  now moves to the tree rather than to nowhere.
  ([#617](https://github.com/real-a11y/real-a11y-dev/pull/617))

- The changes bar's tooltip reads "Rows new, changed or removed since the read
  before". The code that picks which tree a read is compared with is now the
  same as the inspector's and the React panel's, which mark what changed too.
  ([#617](https://github.com/real-a11y/real-a11y-dev/pull/617))

- **The TAB view reads the whole subtree of a hidden `aria-labelledby` target.**
  A control labelled by a hidden element was named from its visible-looking text
  only (`"foo"` for `foo <span hidden>bar</span>`); it now reads "foo bar", as
  AccName 1.2 §2B and Chrome's tree do.
  ([#622](https://github.com/real-a11y/real-a11y-dev/pull/622))

## 0.1.19

### Patch Changes

- **The TAB view names a control from every label it has.** A control with
  several associated labels (two `label[for]`, or a `label[for]` and a wrapping
  label) was named from one of them; it now reads "First Second", the joined
  name Chromium's tree gives. ([#614](https://github.com/real-a11y/real-a11y-dev/pull/614))
- **The TAB view's in-page walk describes an element by its `title` when
  something else names it.** The description is the `title` text, as in
  HTML-AAM §4.2 and Chrome's tree. The tab stops it lists do not change, and
  the A11Y view already showed it.
  ([#612](https://github.com/real-a11y/real-a11y-dev/pull/612))
- **The TAB view's in-page walk keeps an `aria-describedby` target in its tree.**
  The walk no longer drops a visible, text-only description target, as
  WAI-ARIA 1.2 §7.2 and Chrome's tree have it. The tab stops it lists do not
  change, and the A11Y view already showed the target.
  ([#609](https://github.com/real-a11y/real-a11y-dev/pull/609))
- **The TAB view reports a read-only field as `readonly`.** An `<input>` or
  `<textarea>` with the HTML `readonly` attribute carries the state in the
  in-page walk, as HTML-AAM and Chrome's tree have it. The side panel's A11Y
  view already showed it.
  ([#607](https://github.com/real-a11y/real-a11y-dev/pull/607))
- **The TAB view reports a focusable grid cell as `gridcell`.** A `<td tabindex>` in
  a `role="grid"` or `role="treegrid"` table is no longer a `cell`, as
  HTML-AAM and Chrome's tree have it. The tab-sequence export carries the same
  role.
  ([#606](https://github.com/real-a11y/real-a11y-dev/pull/606))
- **The TAB view names a titled link or button from its content.** A `title`
  attribute no longer outranks the element's own text, so
  `<a title="Tooltip">Home</a>` reads "Home", as Chrome's tree does.
  ([#605](https://github.com/real-a11y/real-a11y-dev/pull/605))
- **The TAB view's in-page walk is linear on long forms.** It rescanned the page
  for every hint and label, so a form with a hint under each field slowed down
  quadratically. Nothing it shows changes.
  ([#602](https://github.com/real-a11y/real-a11y-dev/pull/602))
- **The side panel no longer names an `article`, `group`, `feed`, `note`,
  `tabpanel`, `doc-toc`, `graphics-document` or `graphics-symbol` after its
  text**
  ([#601](https://github.com/real-a11y/real-a11y-dev/pull/601)). Only the author
  can name these roles, and Chrome leaves them unnamed, so the tree no longer
  shows a name such as `article "a"` that assistive technology never gets.
- **The TAB view keeps the controls of a form with a control named `tagName` or
  `getAttribute`** ([#598](https://github.com/real-a11y/real-a11y-dev/pull/598)).
  The bundled engine threw on such a form and dropped it with its fields and
  buttons, so they were missing from the tab stops. They are listed now.
- **The parts of a `role="presentation"` or `role="none"` table are no longer
  read as `row`, `cell` or header nodes**
  ([#590](https://github.com/real-a11y/real-a11y-dev/pull/590)). The bundled
  in-page engine now drops them, as WAI-ARIA 1.2 and Chromium do. The side
  panel's tree is Chrome's own and already did; only the in-page walk behind
  the TAB view changes.

- **A control re-shown with `visibility:visible` inside a `visibility:hidden`
  element now counts as a tab stop**
  ([#592](https://github.com/real-a11y/real-a11y-dev/pull/592)). The bundled
  in-page engine used to drop the whole subtree of a `visibility:hidden`
  element; it now keeps a descendant that sets `visibility:visible`, as Chromium
  does. The side panel's tree is Chrome's own and already did; only the in-page
  walk behind the TAB view and the key bar's Tab changes.
- **An unnamed `<aside>` inside `article`, `aside`, `nav` or `section` is no
  longer read as a `complementary` landmark**
  ([#587](https://github.com/real-a11y/real-a11y-dev/pull/587)). The bundled
  in-page engine now maps it to `generic`, as HTML-AAM and Chromium do. The
  side panel's tree is Chrome's own and already did; only the in-page walk
  behind the TAB view changes.
- **Chrome's tree marks what changed** since the read before
  ([#580](https://github.com/real-a11y/real-a11y-dev/pull/580)). When the
  tree is read again, after you act through the tree or on the page, or
  press **↻**, the rows it finds new flash green and keep a green edge, and
  the rows that changed flash amber and keep an amber edge, with what
  changed underlined or outlined: the `collapsed` badge of a button that
  now reads `expanded`, say. The top row of something new says _new_, a
  changed row says _changed_ (hover it to see what it was before), and a
  collapsed row says what changed under it (_2 new inside_). What the page
  added opens in the tree. A bar under the tree counts the new, changed and
  removed rows, lists the removed ones, and goes to the previous or next
  change, as `Alt`+`Shift`+`N` and `Alt`+`N` do; its ✕ clears the marks. A
  screen reader hears what a read you caused found, then, on the top row of
  something new, _new_, and on a changed row what changed, a state with the
  way it went (_now collapsed_). The reads that follow up one action count
  as one: a menu button that went `expanded`, then the items the page
  fetched for it, stay marked together. A modal dialog is marked new
  without the page behind it, which Chrome's tree leaves out while the
  dialog is open, counting as removed, and closing it marks what it changed
  on the page: a native `<dialog>` and one a library such as Radix opens by
  hiding the page alike, and a dialog opened over another one too. Nothing
  is marked across a navigation, and what a page changes by itself, with
  **Follow page changes** on, is marked without being announced.

- **Chrome's tree keeps the rows you opened** while the page's tree changes
  shape ([#583](https://github.com/real-a11y/real-a11y-dev/pull/583)). A
  modal dialog, a native `<dialog>` or one a library such as Radix opens by
  hiding the page, takes the rest of the page out of Chrome's tree, and
  opening and closing one closed every row you had opened, back to the
  page's top rows; so did a page gaining or losing its only row at the top.
  Now the dialog opens with its own rows, closing it brings the page back as
  you left it, and a page left with one row at the top opens nothing you had
  closed. Only another page, or another tab, starts again from the top. And
  a row the page wraps in a new one, which the tree opens, stays selected,
  where the selection used to go.

- Nothing changes for users: the code behind the change marks moved into the
  panel code the extension shares with the inspector, the React panel and the
  Storybook addon, so they can mark what changed too
  ([#584](https://github.com/real-a11y/real-a11y-dev/pull/584)).

## 0.1.18

### Patch Changes

- The **screen curtain** hides everything the page shows
  ([#573](https://github.com/real-a11y/real-a11y-dev/pull/573)). Whatever a page
  put in the browser's top layer stayed in plain sight over it: search
  suggestions or a menu shown as a popover, a modal dialog, a fullscreen
  video. So did an element at the highest z-index there is. The curtain is now
  in the top layer itself, and goes back on top of whatever the page shows
  there after it, before the next frame paints it; for a popover inside a
  component's shadow root, within about a tenth of a second. A page's own
  styles for popovers no longer reach it either. No click on the curtain
  reaches the page, not even a modal dialog open under it, which a click
  used to land on; a screen reader's click, and Chrome's tree's actions,
  still do. Chrome's tree no longer lists the curtain's own words, _Screen
  Curtain_, at the end of the page's. And a curtain left up when the
  extension is reloaded or updated comes down at the next key or click on
  the page, where it used to stay until the page was reloaded.

- The side panel shows Chrome's tree alone
  ([#572](https://github.com/real-a11y/real-a11y-dev/pull/572)). The
  extension's own in-page tree is gone, with its DOM / A11Y / TAB views,
  and so are the **Settings ▾** switch that turned reading
  through Chrome off (**Read pages through Chrome**), its **Show** choice of
  tree, and the debugging-bar note's **Turn off**. A switch turned off in
  0.1.17 or earlier no longer counts: the panel reads the first page through
  Chrome, as a fresh install does, and the note about Chrome's debugging bar
  explains the bar again. Where Chrome won't let the extension's
  debugger attach (DevTools holds the tab, say, or it is a `chrome://` page),
  the panel says why instead of falling back to the in-page tree, and the
  TAB view still lists the page's tab order wherever the extension's content
  script runs. ⦿ always picks through Chrome's own inspect mode. The TAB
  view's names no longer stop at 57 characters: a long one ends in an
  ellipsis, with its whole text as a tooltip, and **Show full names** shows
  it whole. **Copy ▾** offers the tab sequence while the TAB view shows it,
  labelled as the extension's in-page walk's. **Load tree**, on a tab you
  switched to, reads Chrome's tree too, rather than leaving it for ↻. And
  closing the last side panel detaches the debugger from any tab it is still
  attached to, such as one a restarted service worker left attached.

- A long name in Chrome's tree ends in an ellipsis instead of widening the
  tree, so the panel no longer scrolls sideways on pages whose names run to a
  sentence, such as es.wikipedia.org's
  ([#535](https://github.com/real-a11y/real-a11y-dev/pull/535)). The name
  carries its whole text as a tooltip, and so does a value, a placeholder or
  a description that ends in one. A row's role and name come first, and its
  key states, those that change what the element is or does (disabled,
  collapsed, checked, required, …), are never cut off: they end the row's
  label, and its other badges show once there is room for them. A screen
  reader hears the key states right after the name. A row too narrow for the
  start of its label and its key states, such as one nested deeper than the
  panel is wide, still scrolls the tree, by just enough, and alone.
  **Settings ▾** → **Show full names** brings back the wide tree, in every
  window's side panel (`settings.showFullNames` in `chrome.storage.local`).
  **Settings ▾** and **Copy ▾** also close now when focus moves out of them,
  rather than staying open over what it moved to. And Chrome's tree's own
  toolbar wraps onto a second row in a side panel too narrow for it.

- The TAB view names a focusable paragraph, list item or code block with the
  words inside its plain inline wrappers, as Chrome's own tree does: a
  `<span>`, a `<b>`, a custom or unknown element. A stop reading
  `Drop in <b>the panel</b> now.` used to show as `paragraph "Drop in now."`,
  one whose only text sat in a `<span>` showed unnamed, and a
  syntax-highlighted code block showed as a bare `code`. A `<br>` now reads as
  a space instead of joining the lines into one word
  ([#546](https://github.com/real-a11y/real-a11y-dev/pull/546)).

- **Close tab** no longer leaves an error in the extension's error list when
  the window it refocuses afterwards has already closed; it ignores that, as
  the tree refresh right after it already did. The background, content script
  and side panel otherwise behave as before: every promise they start is now
  awaited or explicitly let go, which a new type-aware lint step checks
  ([#555](https://github.com/real-a11y/real-a11y-dev/pull/555)).

- Closing the side panel lifts the **screen curtain** again after Chrome has
  idled the extension's service worker. Which tabs had the curtain on lived
  only in the worker's memory, so once Chrome tore the worker down (after
  about 30 seconds idle, even with the panel open) a revived worker no longer
  knew of them: closing the panel skipped lifting the curtain and left the
  page black with no UI to dismiss it. That state is now kept in
  `chrome.storage.session` too, which outlives the worker and is cleared when
  the browser closes, and closing the panel reads it back before deciding
  which curtains to lift
  ([#250](https://github.com/real-a11y/real-a11y-dev/pull/250)).

- Picked up the shared fix that treats a mutation anywhere inside the panel's
  own overlay elements as internal, rather than only one on an overlay's root
  element ([#493](https://github.com/real-a11y/real-a11y-dev/pull/493)). No
  behaviour change in the shipped extension: it registers no sentinel ids of
  its own, and although the curtain it injects has inner elements, they are
  built before it is attached and are never mutated afterwards.

- Chrome's tree has a TAB view: **A11Y / TAB** in its toolbar, where TAB
  lists the page's tab stops in the tree's place, in tab order: a positive
  `tabindex` first, then document order
  ([#566](https://github.com/real-a11y/real-a11y-dev/pull/566)). Chrome's
  tree carries no tab order, so the list is the extension's own reading of
  the page's: showing it reads nothing through Chrome, so the debugging bar
  doesn't come up for it, and selecting a stop outlines and focuses it on
  the page. A pick from the page goes back to Chrome's tree, with the picked
  row selected.

- The page no longer reads a tree of its own that isn't on screen
  ([#569](https://github.com/real-a11y/real-a11y-dev/pull/569)). Each frame
  of the page used to walk itself and send its whole tree after every burst
  of changes, for nothing the user could see while Chrome's tree showed. Now
  a frame sends only what Chrome's tree needs of it: that the page is there,
  its title, when it changed, and which of its frames the page shows. It
  reads that off its root element and the elements holding frames, found in
  one quick pass over the page, where its whole tree works out every
  element's role, name and states. On a page of some 2,400 elements, each
  change cost the page about 37 ms of script and sent the extension about
  1.2 MB; it now costs about 3 ms and sends 1 KB. So **Follow page changes**
  and the reads after an action still see a change in a frame the page
  shows, and still pass over one in a hidden frame, an animating ad's. A
  hidden frame is now also found under its own `<iframe>` when another's
  address is like its own, so its changes no longer pass for that one's. The
  TAB view reads the page's tree when it comes up, and says _Reading the
  page's tab order…_ until it lands.

## 0.1.17

### Patch Changes

- Dropped the shared tree stylesheet's rules for `.sn-native-consent-error`,
  the failure line of the opt-in step native mode had before it was on by
  default ([#509](https://github.com/real-a11y/real-a11y-dev/pull/509)). No
  behaviour change in the shipped extension: the note about Chrome's
  debugging bar that replaced that step has no failure line, so nothing
  rendered the class.

- Chrome's tree now withholds a custom text field that keeps a password or
  card field in its own shadow root. A custom element that is a textbox
  itself, by `role="textbox"` or by its `ElementInternals`, and types into an
  `<input type="password">` or `autocomplete="cc-number"` input inside its
  shadow root read as an ordinary field, so its edit box showed what you typed
  in plain text, the mask from
  [#510](https://github.com/real-a11y/real-a11y-dev/pull/510) included: the
  panel looked for a sensitive field only in the element's own light DOM, and
  a shadow root is no part of it. Now a row is withheld when a withheld field
  sits under it in Chrome's tree, or inside its element in the page's
  document, through shadow roots and slots, as the row of an editor holding a
  password field already was, and its edit box hides what you type. That
  holds for an open shadow root and a closed one, an empty field, a field a
  `<slot>` shows, one hidden from assistive technology or not laid out, and
  one `aria-owns` moves under a combobox. A field the panel couldn't check
  withholds the rows around it too, since it may be one of those
  ([#520](https://github.com/real-a11y/real-a11y-dev/pull/520)).

- In Chrome's tree, the edit box for a password, one-time-code or card field
  hides what you type into it even while the field is empty. It used to hide
  it only once the field held something, so typing a password into the empty
  "Enter your password" step of a sign-in page, or a number into an empty
  card field, showed it in plain text. A field the panel couldn't check hides
  it too, since it may be one of those
  ([#510](https://github.com/real-a11y/real-a11y-dev/pull/510)).

- Opening another field's edit box or option picker while one is open now
  starts it on that field's own value, in either tree. An edit box kept what
  you had typed into the first, so a password typed into a masked edit box
  showed in the next one in plain text, and Enter typed it into that field. A
  picker kept the first one's place in its list
  ([#510](https://github.com/real-a11y/real-a11y-dev/pull/510)).

- In the in-page tree, the edit box for a card number, security code or
  one-time-code field hides what you type into it, as it already did for a
  password field. Those fields are ordinary text or number inputs, so the box
  showed what you typed in plain text, empty field or not. A rich-text editor
  that holds one of them is treated the same way, and its box opens empty, as
  in Chrome's tree
  ([#512](https://github.com/real-a11y/real-a11y-dev/pull/512)).

- In the in-page tree, pressing Enter in a password or card field's edit box
  without typing anything now just closes it. The box opens empty because the
  panel doesn't show what the field holds, and Enter used to type that empty
  value over the field, wiping a password or card number already entered
  ([#512](https://github.com/real-a11y/real-a11y-dev/pull/512)).

- In Chrome's tree, pressing Enter in a field's edit box without typing
  anything leaves the field as it was whenever the panel withholds that
  field's value. It used to do so only for a field that read `[redacted]`. A
  rich-text editor holding a card number field shows no value at all, so
  Enter in its empty edit box deleted the editor's text and the card field
  inside it. A field inside such an editor, and a field the panel couldn't
  check, were emptied the same way
  ([#516](https://github.com/real-a11y/real-a11y-dev/pull/516)).

- In the in-page tree, pressing Enter in a rich-text editor's edit box
  without typing anything now just closes it. The box shows only the
  editor's text, and Enter used to type that text back
  in place of everything in the editor: its formatting, an image or a field
  in it were lost, and an editor holding nothing but an image, a field or a
  divider was emptied. What you type still replaces the editor's content
  ([#519](https://github.com/real-a11y/real-a11y-dev/pull/519)).

- With native mode off, the in-page tree names a link, button or heading from
  what its children say about themselves, as Chrome's own tree does: an
  image's `alt`, a child's `aria-label`, an SVG's `<title>`. A logo link used
  to show unnamed and an icon button by its glyph. A `<textarea>` is named by
  its placeholder, a blank `aria-label` no longer blanks a name, and a heading
  that holds a checkbox and its label reads the label once, not twice
  ([#521](https://github.com/real-a11y/real-a11y-dev/pull/521)).

- In Chrome's tree, pressing Enter in an edit box that opened empty, without
  typing anything, now just closes it. A rich-text editor holding only an
  image, a checkbox or another field shows no value, as an empty field does,
  so its edit box opened empty and Enter there deleted what the editor held.
  Typing and then clearing the box still empties the field
  ([#522](https://github.com/real-a11y/real-a11y-dev/pull/522)).

- The edit box for a field that takes more than one line, such as a textarea
  or a rich-text editor, now has room for more than one line, in either tree,
  and keeps the field's line breaks. Shift+Enter starts a new line in it, and
  Enter still sets the value. The box was one line, which drops line breaks:
  typing anything into a textarea's box ran its lines together, and Enter
  typed them into the page that way. The in-page tree also opens an editor's
  box on its text line by line, where its paragraphs used to run together,
  as in `Dear Sam,Thanks!`. An editor that doesn't keep line breaks in its
  text still shows the new ones as spaces
  ([#523](https://github.com/real-a11y/real-a11y-dev/pull/523)).

## 0.1.16

### Patch Changes

- **This update asks every existing user to approve new permissions.**
  Native mode reads Chromium's own accessibility tree over
  `chrome.debugger`, so the extension now requests `debugger`, `tabs` and
  `storage`, and Chrome disables it on update until you accept them.
  `chrome.debugger` can't be requested as an optional permission. The
  entry on native mode leaving the dogfood build, below, has the details
  ([#386](https://github.com/real-a11y/real-a11y-dev/pull/386)).

- **Native mode is on by default.** The side panel reads Chromium's own
  accessibility tree from the first page it connects to, with nothing to set
  up. The first time it does, a note below the toolbar explains the bar
  Chrome shows across every window while the panel reads a page, “Semantic
  Navigator” started debugging this browser: **Got it** hides the note for
  good, and **Turn off** goes back to the panel reading the page itself.
  **Settings ▾**, next to the page's title, turns it off or back on later,
  with **Read pages through Chrome (recommended)**. Each window has its own side panel,
  and a change made in one holds in every panel open in the others
  ([#496](https://github.com/real-a11y/real-a11y-dev/pull/496)).

- **Settings ▾ also chooses which tree the panel shows.** While native mode
  is on, **Show** switches between **Chrome's tree** and the **In-page
  tree**, the panel's own reading of the page, whose DOM / A11Y / TAB views
  are in the toolbar. That leaves the toolbar a single **DOM** button. The
  choice is per panel, and isn't stored
  ([#498](https://github.com/real-a11y/real-a11y-dev/pull/498)).

- **Chrome's tree follows page focus, as the in-page tree does.** With
  **Focus sync** on, focus moving on the page selects the focused element's
  row, opens the rows above it and scrolls to it, inside shadow roots too,
  without bringing up Chrome's debugging bar: each read of the tree numbers
  the page's elements, and the page reports focus by those numbers.
  **Focus OFF** also holds now once the page changes: the next update turned
  focus tracking back on, for either tree, outlining and scrolling to every
  element focused after it
  ([#499](https://github.com/real-a11y/real-a11y-dev/pull/499)).

- **Chrome's tree follows focus inside frames too**, cross-origin ones
  included: focus moving inside a frame selects the focused element's row
  under the frame's row, and the frame's own row when nothing focused there
  has one. Either of two cross-origin frames showing the same page isn't
  followed, since the two can't be told apart
  ([#500](https://github.com/real-a11y/real-a11y-dev/pull/500)).

- **Frames with no address of their own are read, and followed.** An
  `about:blank` or `srcdoc` frame, and one a page's script writes into, as
  rich-text editors and many ad slots do, used to show as an empty
  `<iframe>` in the in-page tree, and Chrome's tree didn't follow focus
  inside one. Both do now: each such frame is read under its own `<iframe>`,
  however many a page has, and focus inside it selects its row. Two frames
  of the page's own origin showing the same page are told apart as well.
  A sandboxed frame without `allow-same-origin`, a `data:` frame and a
  `blob:` frame are still left out. The update asks for no new permission
  ([#501](https://github.com/real-a11y/real-a11y-dev/pull/501)).

- **The in-page tree keeps up with a page that writes its document over
  again.** After `document.open()`, the tree went on showing the document
  that was replaced, Focus sync and the element picker stopped responding in
  that frame until it was reloaded, and the screen curtain came down with
  the old document. This affected any frame whose page does it, not only
  blank ones
  ([#501](https://github.com/real-a11y/real-a11y-dev/pull/501)).

- **Chrome's tree keeps up with what an action does.** After a click or a
  key sent through the tree, it read the page once, a quarter of a second
  later, so a form the click loaded over the network, or anything else the
  page took longer over, stayed off the tree until **↻**. For a few seconds
  after that read, whatever the page does next is now read as well, as soon
  as the page goes quiet, with **Follow page changes** on or off
  ([#502](https://github.com/real-a11y/real-a11y-dev/pull/502)).

- **Changes inside a frame refresh Chrome's tree.** With **Follow page
  changes** on, only the top frame's changes were read, so what loaded
  inside a frame, such as a contacts panel embedded in a calendar, stayed as
  first read. A change in any frame the page shows now counts as one in the
  page. A hidden frame's, such as an animating ad's, still doesn't
  ([#502](https://github.com/real-a11y/real-a11y-dev/pull/502)).

- **Both trees mark and colour their rows alike.** The in-page tree marked
  every frame's row **embedded**, even with the frame's content under it; it
  now marks only a frame nothing was read from, as Chrome's tree does.
  Chrome's tree showed every state in grey; it now colours them as the
  in-page tree does: **disabled** red, **checked**, **pressed** and
  **selected** green, **mixed** amber, **required** orange. The **⟳**
  toggle for **Follow page changes** now shows when it's on
  ([#502](https://github.com/real-a11y/real-a11y-dev/pull/502)).

- The in-page tree no longer shows a hidden frame's content in place of an
  embed's. A frame of another origin is placed under the `<iframe>` whose
  `src` its address names, and failing that under the first empty one. A
  hidden frame, such as a tracker's or a collapsed ad slot's, has no
  `<iframe>` in the tree, and one that loaded before a video or a map took
  that embed's place: its content showed under the embed's row, the
  embed's own content was missing, and with **Follow page changes** on, the
  hidden frame's changes refreshed Chrome's tree while the embed's didn't.
  Every frame now gets the `<iframe>` its address names before any frame is
  placed by a looser match
  ([#503](https://github.com/real-a11y/real-a11y-dev/pull/503)).

- **Chrome's tree keeps up with a click made on the page too.** What a
  click on the page itself loaded a moment later, such as a form fetched
  over the network, stayed off the tree until **↻**, unless **Follow page
  changes** was on. A click, `Enter` or `Space` on the page now gets the
  same few seconds as an action sent through the tree: whatever the page
  does in them, on the page a link leads to as well, is read once it goes
  quiet, at most every three seconds, and a page that changes nothing is
  read no more than before. Typing isn't followed: not a click that puts
  the cursor in a field or an editor, nor `Enter` in a text area or a
  rich-text editor, where it starts a new line, and starting to type ends
  those seconds. While the panel is open, the page tells it only that you
  clicked, pressed one of those keys or typed, and when, never what or where
  ([#504](https://github.com/real-a11y/real-a11y-dev/pull/504)).

- **Each window's side panel stays on that window's tab.** Moving to
  another window, or to a tab in it, moved every open panel to that tab:
  its title, its live-region announcements and its tree were the other
  window's until you went back. A panel now shows only its own window's
  tab. A popup, such as a login window, has no side panel of its own: when
  you move to one, the panel of the window you were in shows it until it
  closes. Clicking into that panel no longer takes it back to the window's
  own page, so **×** closes the popup, not the page under it
  ([#505](https://github.com/real-a11y/real-a11y-dev/pull/505)).

- **Chrome's tree keeps blocks of text.** A `<div>` of text beside a link, a
  heading or a button showed nowhere in Chrome's tree: the description on
  each card of the APG patterns page, a dialog's message, a sentence beside
  a button, a job title under a name in a list item. Each is now a row of
  its own, `generic`, named from its text, as the in-page tree shows it, and
  **Copy ▾** includes it. Keeping them changes no row's name: a list item
  holding one such `<div>` is still named from it. Nothing inside a link, a
  button, a label, a field or a player becomes a row
  ([#506](https://github.com/real-a11y/real-a11y-dev/pull/506)).

- Chrome's tree no longer names a list item after the value of a field in
  it. A disabled field marked `role="none"` or `"presentation"` leaves the
  text box inside it in Chromium's tree, holding the value, and a list item
  with nothing else in it took that value as its name:
  `<li><input disabled role="none" value="4111 1111 1111 1111"></li>` showed
  a row `listitem 4111 1111 1111 1111`, in the copied report too. The panel
  now reads the page's document to find each field's own text box and keeps
  its text out. When it can't read the document, it leaves out the text of
  every `<div>` of text rather than guess
  ([#506](https://github.com/real-a11y/real-a11y-dev/pull/506)).

- Chrome's tree no longer names a row after a card field or a password
  that has no row of its own. A disabled field marked `role="none"` or
  `"presentation"` has no row, and Chromium still names the table cell,
  link or button holding it from what it holds, and a region whose
  `aria-labelledby` points at it or at what holds it: a cell holding
  `<input disabled role="none" autocomplete="cc-number" value="4111…">`
  was named after the card number, and one holding a password showed its
  length as bullets. Those rows now read `[redacted]`, and a description
  that points at such a field is left out. A field masked by CSS
  (`-webkit-text-security`) counts as a password. An empty field, or one
  that isn't sensitive, still names its cell
  ([#507](https://github.com/real-a11y/real-a11y-dev/pull/507)).

- Hardened the shared mutation observer so that re-arming it can no longer
  strand the previous observers and event listeners
  ([#487](https://github.com/real-a11y/real-a11y-dev/pull/487)). No
  behaviour change in the shipped extension: `startObserving()` is guarded by
  `observingEnabled`, so it never armed the observer twice.

- Picked up the shared fix that lets a panel scoped to part of the page follow
  a `<dialog>` opening or closing outside that part
  ([#484](https://github.com/real-a11y/real-a11y-dev/pull/484)). No behaviour
  change in the shipped extension: it observes the whole document from
  `document.documentElement`, so every dialog is already inside its root. It
  followed these dialogs before, and the new watch for dialogs outside the
  root has nothing to watch.

- **Native mode graduates from the dev-only dogfood build into the shipped
  extension.** Reading Chromium's own accessibility tree over `chrome.debugger`
  — full fidelity, including UA-shadow content (media controls, etc.) the DOM
  producer can't see — is now a real, user-facing feature, on by default (see
  above). The manifest now requests `debugger`, `tabs` and `storage` as
  required permissions (`chrome.debugger` cannot be requested optionally), so
  **this update re-prompts every existing user for the extra permissions**.
  While native mode is attached, Chrome shows a bar across every window,
  reading “Semantic Navigator” started debugging this browser.
  The setting persists across restarts, and with it on, the panel opens on
  the native tree for the first page that connects each time you open it
  ([#390]); if native mode can't read that page, the panel stays on the DOM
  tree and says why. Turning it off detaches as soon as any read or action
  already under way finishes. Nothing is logged about
  how you use it. It ships with what the dogfood build learned along the way:
  an `aria-busy` element shows a `busy` badge
  ([#441](https://github.com/real-a11y/real-a11y-dev/pull/441)); a rich-text
  editor stays in the tree, never shows what was typed into it as its name,
  and its edit box opens empty like a password field's
  ([#432](https://github.com/real-a11y/real-a11y-dev/pull/432),
  [#418](https://github.com/real-a11y/real-a11y-dev/pull/418),
  [#431](https://github.com/real-a11y/real-a11y-dev/pull/431)); a `<select>`
  shows its option label and a custom slider its `aria-valuetext`
  ([#431](https://github.com/real-a11y/real-a11y-dev/pull/431)); and an
  unlabelled image, dialog, landmark, field, indeterminate progress bar or
  separator reads bare instead of taking its text as its name
  ([#414](https://github.com/real-a11y/real-a11y-dev/pull/414),
  [#424](https://github.com/real-a11y/real-a11y-dev/pull/424)). The dev-only
  dogfood build and its `DogfoodPanel` diagnostics widget continue to exist
  separately for internal telemetry — see `DOGFOOD.md`. ([#386])

- **Copy ▾ works on the native tree.** Everything, Native tree and Headings
  produce the same Markdown report as the DOM view. There's no Tab sequence:
  Chromium's tree has no tab order. Every report's header now names the
  producer that built it, so a native report is never mistaken for a DOM
  one, and a native report's URL and capture time are those of the native
  read itself. No field values are copied, sensitive or not.
  ([#403])

- **Pick element works on the native tree.** The toolbar `⦿` button and
  `Ctrl`/`Cmd`+`Shift`+`C` arm Chromium's own inspect-element mode (the one
  DevTools' "select an element" tool uses) for the length of the pick.
  Clicking an element selects and reveals its row; `Escape` cancels. The
  button shows as busy until the page is ready to take the click. A pick
  ends by itself after a minute with nothing clicked, and when the side
  panel closes, so the debugger never stays attached waiting for a click
  nobody can make. If the clicked element isn't in the tree you have (the
  page changed since it was read), the panel says so. Native row names also
  show their full text in a tooltip, for names too long for the row.
  ([#404])

- Selecting a row in the native tree now shows you where it is on the page.
  The matching element is outlined and scrolled into view, with the same
  overlay the DOM tree's own selection draws, and real focus moves there too.
  Clicking a row, arrow-key navigation and a native pick all follow, and so
  do the lists a role filter (Headings, Buttons, …) shows, which now offer
  Move to as well. It is debounced, so a fast arrow-key run through several
  rows only lands on the row you actually stop at, and a reveal you've
  already moved past is dropped rather than attaching the debugger for it.
  The page can't trigger an outline of its own accord, nor make the reveal
  scroll or focus anything else. On a page where the outline can't be drawn,
  the panel says so.
  ([#412](https://github.com/real-a11y/real-a11y-dev/pull/412))

- Scope works in the native tree now, and from the keyboard in both trees.
  - **Native double-click.** Double-clicking a container row (a form, a
    landmark, anything with children and no action of its own) scopes the
    native tree to it, with the same breadcrumb bar as the DOM tree. It used
    to only expand or collapse the row. A focusable container with no other
    action (a `tabindex="0"` region) scopes in native but still focuses in
    DOM, since selecting a native row already moves page focus to it.
  - **Keyboard.** In either tree, `Ctrl`/`Cmd`+`Enter` scopes to the selected
    row and `Esc` leaves the scope. Scoping was mouse-only before. In the
    native tree, `Esc` still cancels an armed pick first. Both trees name the
    shortcut in their accessible name.
  - **Native Copy** exports the scoped subtree, as DOM mode's does.
  - **Role-filter lists follow the scope** in both trees. Headings, Links and
    the rest list only matches inside the scoped subtree, and say "in this
    scope" when there are none. They used to cover the whole page. The
    search match count does the same ("3 matches in this scope"). `Esc` in a
    list (and in the Tab view) leaves the scope, and `Ctrl`/`Cmd`+`Enter`
    there does nothing instead of activating the item.
  - Two DOM fixes:
    - Copy on a scoped tree no longer cuts the start off every line of the
      tree section. A region one level below the page root exported as
      `gion "Items"`.
    - Landing on a row outside the scope (from a pick or focus tracking) now
      leaves the scope instead of selecting a row the tree
      doesn't show. `←` on the scope root also no longer selects its hidden
      parent and leaves the keyboard stuck.
    - Focus moving on the page while the native tree is showing no longer
      clears the DOM tree's scope behind it.

  ([#422](https://github.com/real-a11y/real-a11y-dev/pull/422))

- More of the DOM tree's controls work in the native tree:
  - The **Send key** bar under the tree, and the **Dialog** indicator with
    **Press ESC** while a modal dialog is open. After a key, only the native
    tree is read again, and a key that navigates the page, even a few
    seconds later, is followed there. An `aria-modal` dialog that Escape
    doesn't close is reported as still open.
  - Type-ahead jumps to a row by its first letters, and `*` expands the
    selected row's siblings, as in the DOM tree.
  - `Enter` steps a slider up, and `Shift`+`Enter` steps a slider or
    spinbutton down. `Enter` on a slider used to do nothing; on a spinbutton
    it still opens the edit box, in the **Forms** list too.
  - The feedback line names what you acted on ("Click: Save", "Navigate:
    Home") instead of an internal node id, worded by the same code as the DOM
    tree's, and shows every failed action as "Failed: …".
  - A heading shows its level as an **H2** badge, and an `<iframe>` row is
    marked **embedded**, since the native tree doesn't read a frame's content.
    A screen reader hears that explanation too.
  - The arrow keys in the Send key bar are named "Send Down Arrow" and "Send
    Up Arrow" for a screen reader, and the dialog indicator is announced when
    it appears.

  ([#459](https://github.com/real-a11y/real-a11y-dev/pull/459))

- Two more of the DOM tree's controls work in the native tree:
  - `aria-controls` jump chips. A row shows a chip to each row it controls,
    and a controlled row shows one back to its controller, plus the DOM
    tree's dashed "likely" chip for an open menu button with no
    `aria-controls`. Both trees now draw the same chip. `Alt`+`J` follows a
    row's links one by one from the keyboard, and `Alt`+`Shift`+`J` goes
    back. A jump opens the rows above its target and leaves a scope the
    target is outside.
  - The option picker for a drop-down `<select>`: activating its row lists
    its options, starting on the current one, and choosing one selects it on
    the page. A disabled option or select can't be chosen. A choice made
    while a read is running waits for it instead of being dropped. A custom
    `role="combobox"` is still clicked.
  - A sensitive select, in either tree, shows no current option in the
    picker, even when it is empty or the native tree couldn't classify it,
    and the feedback after a choice names the field ("Selected an option in
    Expiry month"), never the option.
  - In both trees, the option picker no longer announces its first option as
    selected when the field reports no current option (a sensitive select);
    only the field's own current option is announced as selected.

  ([#463](https://github.com/real-a11y/real-a11y-dev/pull/463))

- **Cancelling Chrome's "…started debugging this browser" bar ends a native
  pick.** The pick button releases, the same as pressing `Escape`, and the
  pick isn't re-armed, so the bar stays gone until you next use native mode.
  Closing the tab, or navigating it somewhere native mode can't follow, also
  ends the pick quietly instead of as an error. This covers a pick only: a
  Cancel during a refresh or an action still re-attaches once, and the bar
  comes back.
  ([#467](https://github.com/real-a11y/real-a11y-dev/pull/467))

- **The native tree reads a new page by itself.** When the tab it has read
  navigates, the native tree reads the new page once it has loaded, instead
  of staying empty until you refresh it. With **Follow page changes** (the
  native toolbar's ⟳ toggle) on, it reads after every burst of changes once
  the page goes quiet, backing off to once every 48 s the longer it runs
  without you. It never follows a tab you switch to. A failed read, or pressing **Cancel** on
  Chrome's debugging bar during any read, action or pick, pauses it; the
  status line says so, and Refresh resumes it.
  ([#478](https://github.com/real-a11y/real-a11y-dev/pull/478))

- A card `<select>`'s options in the native tree no longer say which one is
  chosen. A `<select autocomplete="cc-exp-month">` read `[redacted]`, but
  the option rows under it still showed a `selected` badge on the chosen
  month. No option inside a sensitive field is marked `selected` now, nor
  one in the list box a sensitive ARIA combobox controls, and neither is one
  inside a field whose in-page read failed, which may be sensitive (rare: a
  read fails only when the page detaches or navigates mid-read). The CLI and
  MCP native producer already withheld it inside a field; both now read the
  one list of withheld states.
  ([#485](https://github.com/real-a11y/real-a11y-dev/pull/485))

- The native tree no longer puts a card number or password into the name of
  something around the field. Chromium names a table cell, or a checkbox
  whose `<label>` wraps a card field, from its contents, and the field's value
  is part of them: a filled `<input autocomplete="cc-number">` in a cell read
  `cell "4111111111111111"`. Such a name now reads `[redacted]`, and a
  description pointing at a sensitive field is dropped, as the CLI and MCP
  native tree already did. That includes a name taken by `aria-labelledby`
  from a card or password field the tree doesn't show, such as an
  `aria-hidden` one, which neither tree caught before, and a card month
  `<select>`'s chosen option. A field's own `<label>` still names it. A
  description is dropped whole, with no `[redacted]` in its place, so any
  other text it held goes with it.
  ([#486](https://github.com/real-a11y/real-a11y-dev/pull/486))

- **The DOM tree's `aria-controls` jump chips have a keyboard path.**
  `Alt`+`J` follows the selected row's first link, and pressed again moves on
  to the next; `Alt`+`Shift`+`J` goes back to the row the jump came from, as
  the native tree already did. A jump leaves a scope or a search that would
  hide its target, and the page highlights the target as for any selection.
  Both trees now read the keys from the shared tree keymap, so the inspector
  and the Storybook addon get them too, and a jump in the native tree starts
  type-ahead afresh. ([#490](https://github.com/real-a11y/real-a11y-dev/pull/490))

- **Hovering a native tree row outlines its element on the page**, as
  hovering a DOM tree row does. It is a preview: the page doesn't scroll and
  focus stays where it was. Moving off the rows clears the outline, a
  selected row's included, as in the DOM tree. Each outline attaches
  `chrome.debugger` for a moment, so it waits for the pointer to rest on a
  row rather than outlining every row a sweep crosses, and a hover that a
  newer one replaced while it waited is dropped before it attaches. Hovering
  never brings Chrome's debugging bar back after you press its **Cancel**,
  until you refresh the tree; nor does it outline anything while a pick is
  armed or Screen Curtain is on.
  ([#491](https://github.com/real-a11y/real-a11y-dev/pull/491))

- **The native tree reads frames.** An `<iframe>` row used to be a leaf
  marked **embedded**, because the native read covered the top frame only.
  Each frame's content now sits under its row, cross-origin frames
  included, and acting on it, picking in it, and the outline on select and
  hover all reach into the frame. A card number or password inside a frame
  is withheld as one in the top frame is. A read follows at most 20 frames
  and skips any hidden one, so a page full of ad frames doesn't slow every
  read; a frame the debugger can't attach to (another extension's, say)
  delays only the first read of its page. A frame with nothing read from
  it, such as an empty one or one past the 20, keeps the **embedded** mark.
  ([#492](https://github.com/real-a11y/real-a11y-dev/pull/492))

## 0.1.15

### Patch Changes

- In DOM mode, an element with a decorative `clip-path` crop — `inset(10px)`,
  `inset(1em)`, `inset(50px)`, `inset(15%)` — is no longer marked hidden. The
  visually-hidden signature matched any crop whose first value began with a 1
  or a 5, so a positioned element that is fully drawn read as screen-reader-only
  content, and an unnamed one was left out of the tree entirely. The crop now
  has to provably collapse the box. Genuinely hidden content is unaffected.
  ([#479](https://github.com/real-a11y/real-a11y-dev/pull/479))

- The live-announcement log no longer shows a `<textarea>`'s markup text,
  and in DOM mode neither does the inline input panel for a rich-text editor
  that holds one. That text is the field's default, not what it holds now,
  and for a sensitive field (`autocomplete="one-time-code"`, `cc-number`…) it
  is the secret itself: a status message holding a one-time-code field
  logged the code with it, and an editor around a card-number field opened
  its input panel with the number in it.

  The log also shows what a screen reader would announce now, not every
  character in the region:

  - It leaves out `aria-hidden`, `hidden`, `inert`, `display: none` and
    `visibility: hidden` content (a child that is `visibility: visible` again
    still reads), `<script>` and `<style>` text, a `<select>`'s options, a
    `<datalist>`'s suggestions, `<video>` and `<audio>` fallback text and a
    closed `<details>`' body, and reads a region's shadow tree as it renders.
    The input panel likewise opens with only the text the editor renders.
  - It logs nothing for a region that is hidden or sits inside something
    hidden, slots included, and logs one the moment the page shows it, by an
    attribute, a class or a style, each time it does: an alert already filled
    in and then revealed was never logged unless something else on the page
    changed.
  - It reads a region the way the tree does. `aria-live="off"` silences any
    role, a bare `aria-live` leaves it to the role, and the role is the first
    one recognised in any case (`role="Status"`, `role="toast alert"`). An
    explicit `aria-live` sets the level over the role's own, in any case too:
    `role="alert" aria-live="polite"` is polite, and `aria-live="Assertive"`
    is assertive.
  - It logs a region only when something in it changes, or it is shown. A
    region's existing text was logged the first time anything on the page
    changed after the panel opened.

  A change made inside a shadow tree, rather than to content slotted into
  one, is still not watched.
  ([#477](https://github.com/real-a11y/real-a11y-dev/pull/477))

- In DOM mode, a `<form>` with a field named `hasAttribute` is no longer
  dropped from the tree, the Tab Sequence view and the Buttons and Forms
  lists, with everything in it. Such a field shadows the form's own
  `hasAttribute()`, which the walk calls on every element, so the call threw
  and the whole form was skipped. A change in or around a form with a field
  named `contains` or `matches` also updates the tree in place now, rather
  than rebuilding it in full.
  ([#476](https://github.com/real-a11y/real-a11y-dev/pull/476))

- In DOM mode, a `<form>` with a control named `nodeType`, such as
  `<input type="hidden" name="nodeType">`, now shows in the tree with
  everything in it, and its controls in the Tab Sequence view. A form lets a
  control shadow its own properties, so the form's `nodeType` read as that
  control rather than an element's, and the walk down the page left the form
  out. Text inside such a form now also counts toward the name of a heading,
  link or button holding it, and adding or removing one updates what it names
  or describes through `aria-labelledby` and `aria-describedby`.
  ([#475](https://github.com/real-a11y/real-a11y-dev/pull/475))

- In DOM mode, a `<form>` is a `form` landmark only when it has an
  accessible name, as in NATIVE mode — Chromium does not expose an unnamed
  form at all. An unnamed one is a `generic`, so it leaves the panel's
  landmark list and, like any generic, shows its own loose text. The naming
  check behind both this and `<section>` → `region` now also requires a name
  that can resolve: `aria-label="   "` and an `aria-labelledby` pointing at
  no element no longer make a landmark.
  ([#468](https://github.com/real-a11y/real-a11y-dev/pull/468))

- In DOM mode, the `expanded` and `collapsed` badges now show only where
  NATIVE mode shows them: on a button, link, tab, combobox, checkbox, switch,
  menu item, tree item, row, grid cell, column or row header, list item or
  application. A list box, radio, heading, text field or plain `<div>` with
  `aria-expanded` showed a badge Chromium never reports, and a `<details>`
  showed one from whether it was open. Now a `<details>`' summary alone shows
  it, as in NATIVE mode.
  ([#456](https://github.com/real-a11y/real-a11y-dev/pull/456))

- In DOM mode, a button that opens a popover (`popovertarget`, or
  `commandfor` with a popover `command`) now shows `expanded` while the
  popover shows and `collapsed` otherwise, as it does in NATIVE mode,
  whatever its `aria-expanded` says. It showed the attribute's badge, or none
  without one. Opening or closing a popover now also updates the tree: it
  changes no attribute, so the invoker kept its old badge, and the popover's
  content neither appeared nor left, until something else on the page
  changed.
  ([#452](https://github.com/real-a11y/real-a11y-dev/pull/452))

- In DOM mode, a heading, link, button or table cell that holds a `<form>`
  whose field is named `tagName` is no longer dropped from the tree with
  everything in it, and neither is a link in help text a field's
  `aria-describedby` points at when that help text also holds such a form.
  Such a field shadows the form's own `tagName`, and working out the name
  around the form read it and threw. A change in or around such a form also
  updates the tree in place again, instead of rebuilding all of it.
  ([#465](https://github.com/real-a11y/real-a11y-dev/pull/465))

- In DOM mode, focusing a field inside a `<form>` with a control named
  `nodeType`, such as `<input type="hidden" name="nodeType">`, now highlights
  the nearest node above it in the tree, and so does hovering or clicking
  inside one in pick mode. Both highlighted nothing. A form lets a control
  shadow its own properties, so the form's `nodeType` read as that control
  rather than an element's, and the walk up from the field stopped below the
  form. ([#464](https://github.com/real-a11y/real-a11y-dev/pull/464))

- In DOM mode, an `<input>` whose `list` names a `<datalist>` now shows as a
  `combobox` in the tree and the Tab Sequence view, as Chromium's own
  accessibility tree reports it. DOM mode showed a `textbox` (or a
  `searchbox` or `spinbutton`). Changing the input's `list`, or adding or
  removing the datalist it names, updates the tree.
  ([#454](https://github.com/real-a11y/real-a11y-dev/pull/454))

- In DOM mode, image map areas are back in the DOM tree, the Tab Sequence
  view, its copied export and the keyboard bar's Tab. Since Chrome 153 every
  `<area>` is `display: none` by default, and the walk skipped it, although
  Chrome still tabs to it. An area now shows where its `<map>` sits while the
  image using the map is rendered, and is a stop at that place in the page,
  which is where Chrome tabs to it. Hiding the image takes its areas out, and
  showing it again brings them back.
  ([#453](https://github.com/real-a11y/real-a11y-dev/pull/453))

- In DOM mode, a name split across children that render as their own boxes now
  reads with the spaces a screen reader announces instead of one glued word.
  `<button><div>Save</div><div>now</div></button>` shows as `Save now`, where it
  used to show as `Savenow` — in the tree, the Buttons and Forms lists, the Tab
  Sequence view and the copied export. Spacing follows how each child renders, so
  a label built from inline `<span>`s still reads as one word, while a `<br>`, an
  empty block, and a rendered child that lends no text of its own (a form
  control, an `aria-hidden` block) now keep the text around them apart. Spacing
  moves both ways: an inline link or other nested control no longer forces a
  space in where the markup has none, so a cell that read `Tree ( treeSnapshot )`
  now reads `Tree (treeSnapshot)`.
  ([#449](https://github.com/real-a11y/real-a11y-dev/pull/449))

- In DOM mode, a native checkbox, radio, `<select>` or `<summary>` now takes
  its state from what it is, as it does in NATIVE mode, not from an ARIA
  attribute on it. An unchecked `<input type="checkbox" aria-checked="true">`
  showed a `checked` badge, an indeterminate checkbox showed none where
  NATIVE mode shows `mixed`, and a `<select aria-expanded="true">` showed
  `expanded`. Now a checkbox or radio shows its checkedness, and `mixed` when
  indeterminate. A drop-down `<select>` shows `collapsed` until its picker
  opens, and a `<details>`' summary shows `collapsed` or `expanded` as the
  details is, never a `pressed` badge unless a role makes it a button. A radio
  its sibling unchecked, or a "select all" box a script made indeterminate,
  now updates in the tree instead of keeping its old badge. Activating a
  `mixed` checkbox from the panel announces "Click", not a guessed "Checked"
  or "Unchecked", since the click's outcome depends on checkedness that
  `mixed` hides.
  ([#443](https://github.com/real-a11y/real-a11y-dev/pull/443))

- A page with a `<form>` holding a control named `parentElement`, such as
  `<input type="hidden" name="parentElement">`, no longer freezes the tab when
  something inside the form changes. A form lets a control shadow its own
  properties, so the form's parent read as that control, whose parent is the
  form again, and every walk up the page that met such a form went round the
  two forever. DOM mode froze on the first change inside one, hovering inside
  one in pick mode froze, and so did focusing a field in one before the tree
  caught up with it. A form with a `parentNode` control, or an `<img>` named
  `parentNode` anywhere on the page, froze the tab on its next text change.
  Selecting a `<form contenteditable>` holding such a control now moves page
  focus to it, as for any other editor.
  ([#438](https://github.com/real-a11y/real-a11y-dev/pull/438))

- In DOM mode, a `<textarea>`'s markup text no longer shows anywhere but its
  value. That text is the field's default, not what it holds now, and for a
  sensitive field (`autocomplete="one-time-code"`, `cc-number`…) it is the
  secret itself. An unlabeled one was listed by it in the Tab Sequence view
  and the filtered lists; a field named by `aria-labelledby` pointing at one
  took it as its name, and one pointing `aria-describedby` at it as its
  description; and it ran into the text preview of whatever held the field.
  An unlabeled one now lists by its tag, and its value line still shows what
  it holds, `[redacted]` for a sensitive one.
  ([#466](https://github.com/real-a11y/real-a11y-dev/pull/466))

- In DOM mode, a page that names an image or a form control after a DOM
  method no longer costs the tree more than that form. An
  `<img name="getElementById">` anywhere on the page dropped every element
  named through `aria-labelledby` or described through `aria-describedby`, an
  `<img name="querySelector">` every form control with an `id`, and an
  `<img name="querySelectorAll">` stopped DOM mode from building a tree at all.
  A change in or around a `<form>` with a control named `getAttribute`,
  `tagName`, `contains` or another method the live update calls left the tree
  stale, since the update threw; it now rebuilds the tree in full instead.
  ([#437](https://github.com/real-a11y/real-a11y-dev/pull/437))

- In DOM mode, a `<form>` with a field named `getRootNode` is no longer
  dropped from the tree, with everything in it, when `aria-labelledby` names
  it or another field's `aria-describedby` points at it. Such a field shadows
  the form's own `getRootNode()`, so calling it to resolve the reference
  threw and the whole form was skipped.
  ([#439](https://github.com/real-a11y/real-a11y-dev/pull/439))

- In DOM mode, an element's `role` now resolves the way Chromium resolves it.
  An unknown or abstract token is skipped for the next one, or the element's
  own role — `role="foo"` was a `foo` row and is now whatever the element is
  (often a `generic` that folds away), and `role="foo button"` is a `button`
  named by its text and offers a Click. Tokens are read case-insensitively,
  so `role="BUTTON"` is a button. A `listitem`, `option` or `treeitem` outside the list, listbox
  or tree it needs loses its role the same way, and the `<li>`s of a
  `<ul role="none">` leave the tree with their list.
  ([#457](https://github.com/real-a11y/real-a11y-dev/pull/457))

- In DOM mode, ARIA state values now read the way Chromium, and NATIVE mode,
  read them. `aria-disabled="TRUE"`, `aria-pressed="MIXED"` and
  `aria-checked="yes"` had no `disabled`, `mixed` or `checked` badge because
  only the exact lowercase `"true"` counted, and `aria-current="False"`
  showed a `current: False` badge. Now `false` in any case is off, an empty
  value or `undefined` leaves the state unset, `mixed` is mixed where the role
  has it, `aria-current` tokens like `PAGE` read as `page`, and any other
  value is on. Content under `aria-hidden="TRUE"` or `aria-hidden="yes"`
  leaves the tree and the names around it, as `aria-hidden="true"` content
  always did. An `<optgroup>` never shows as disabled, as in Chromium.
  ([#436](https://github.com/real-a11y/real-a11y-dev/pull/436))

- In DOM mode, the A11y view shows a rich-text editor's value the way
  Chromium reports it. `aria-hidden` text inside an editor, or inside any ARIA
  textbox or searchbox, is part of the value Chromium gives a screen reader,
  and so is a popup inside it, but the A11y view left both out: an editor
  holding `Hello <span aria-hidden="true">[x]</span>world` read
  `= "Hello world"`, and now reads `= "Hello [x]world"`. A combobox you can't
  type into still leaves them out, as Chromium does.
  ([#460](https://github.com/real-a11y/real-a11y-dev/pull/460))

- In DOM mode, a `<select>` that shows more than one row, such as
  `<select size="3">`, now shows as a `listbox` in the tree and the Tab
  Sequence view, as Chromium's own accessibility tree reports it. DOM mode
  called every `<select>` without `multiple` a `combobox`. A
  `<select multiple size="1">`, which Chromium renders as a drop-down, now
  shows as a `combobox`. Changing a select's `size` or `multiple` on the page
  updates the tree.
  ([#445](https://github.com/real-a11y/real-a11y-dev/pull/445))

## 0.1.14

### Patch Changes

- In DOM mode, the body of a closed `<details>` no longer shows in the tree,
  the Tab Sequence view, its copied export or the keyboard bar's Tab. Chromium
  renders a closed disclosure as its summary alone and never tabs into the
  rest, but DOM mode listed every link, button and heading in it, and a
  `<details>` nested in it, as NATIVE mode never did. The body appears when
  the `<details>` opens and goes when it closes.
  ([#433](https://github.com/real-a11y/real-a11y-dev/pull/433))

- In DOM mode, an option in a disabled `<select>` or `<optgroup>`, and a
  control inside an `aria-disabled="true"` container, now show as disabled in
  the tree and in the Buttons and Forms lists, as NATIVE mode already showed
  them. In `<div role="group" aria-disabled="true"><button>Quote</button></div>`,
  `Quote` had no `disabled` badge, although Chromium and a screen reader
  treat it as disabled. Only focusable elements take the state from a
  container, rich-text editors included, so a paragraph or heading inside
  one stays as it was, and a disabled `<fieldset>` still passes it to its
  form controls only. A page whose `<form>` has a field named
  `parentElement` or `assignedSlot` no longer hangs the DOM-mode tree when
  the form holds a `<header>` or `<footer>`.
  ([#429](https://github.com/real-a11y/real-a11y-dev/pull/429))

- In DOM mode, a control disabled by its `<fieldset>` now shows as disabled in
  the tree and in the Buttons and Forms lists, as NATIVE mode already
  showed it. In `<fieldset disabled><button>Save</button></fieldset>`, `Save`
  had no `disabled` badge, although Chromium and a screen reader treat it as
  disabled. A control in the fieldset's first `<legend>` stays enabled, as
  HTML defines it.
  ([#425](https://github.com/real-a11y/real-a11y-dev/pull/425))

- In DOM mode, the Tab Sequence view, its copied export and the keyboard bar's
  Tab now stop at the `<summary>` that toggles a `<details>`, as Chromium does,
  so a disclosure or an FAQ accordion question is no longer missing from the
  tab order. Only the first summary of a `<details>` counts. The DOM tree now
  keeps that summary as a node under its `<details>`, where it used to drop it.
  ([#428](https://github.com/real-a11y/real-a11y-dev/pull/428))

- In DOM mode, the Tab Sequence view, its copied export and the keyboard bar's
  Tab now stop where Chromium stops. They used to stop at an `<a>` with no
  `href`, even an `<a role="button">` no keyboard can reach, at a control
  disabled by its `<fieldset>` and at an element with an empty or non-numeric
  `tabindex`, and to skip an `aria-disabled` control, which Chromium does tab
  to.
  ([#423](https://github.com/real-a11y/real-a11y-dev/pull/423))

- The A11y view now shows a field's value the way a screen reader announces
  it, and the DOM view shows the raw DOM value. A `<select>` set to "Spain"
  (`value="es"`) showed no value at all and now reads
  `combobox "Country" = "Spain"` in the A11y view and `<select> value="es"` in
  the DOM view. Values now show on every field that has one, not only text
  fields: a slider shows its `aria-valuetext`, and a progress bar or a
  rich-text editor shows its value. A password, one-time-code or card field
  reads `[redacted]` in both views; the A11y view used to show it as a row of
  bullets. A `<textarea>` no longer shows the text it was loaded with beside
  its value; for a one-time-code field, that text was the code itself. The
  copied Markdown report still leaves values out.
  (ADR-0001) ([#431](https://github.com/real-a11y/real-a11y-dev/pull/431))

- In DOM mode, the Tab Sequence view, its copied export and the keyboard bar's
  Tab now stop at a rich-text editor and skip the links inside it. They used to
  do the reverse: a `contenteditable` message box was left out, and a link typed
  into it was listed under its own text, often a full URL, although Chromium
  can't focus it at all. A mention chip marked `contenteditable="false"` is
  still a stop. A role-less editor shows as `generic` instead of taking what
  was typed into it as its name, and gets a Type action like a text box.
  Selecting any editor moves page focus to it, including one written as
  `contenteditable=""` or `plaintext-only`. A link inside an editor no
  longer offers Click, since Chromium doesn't follow it.
  ([#421](https://github.com/real-a11y/real-a11y-dev/pull/421))

- An element with `role="image"` now shows as an `img` in DOM mode, as NATIVE
  mode already showed it. ARIA 1.3 makes `image` another spelling of `img`, but
  the DOM tree kept the raw role and named the element by its text, so
  `<span role="image">🎉</span>` read `image "🎉"` instead of a bare `img`, and
  the Images filter left it out.
  ([#419](https://github.com/real-a11y/real-a11y-dev/pull/419))

- In DOM mode, a contenteditable editor with no role (a ProseMirror-style
  composer) no longer shows what was typed into it as its name. It read
  `generic "draft text"` and now reads a bare `generic` that stays in the tree
  as a field, as Chromium leaves it unnamed. With a diff baseline captured, a
  field you type into is now marked **changed**, because the tree now records
  each field's value (ADR-0001).
  ([#417](https://github.com/real-a11y/real-a11y-dev/pull/417))

- A dialog, image, landmark or text field no longer shows its loose text as
  its name in DOM mode. `<div role="dialog">Delete this project?
<button>Cancel</button></div>` has no accessible name, as NATIVE mode and a
  screen reader already reported, and appeared in the tree as
  `dialog "Delete this project?"`. So did a `<nav>`'s "Menu:" label, a
  `<textarea>`'s typed contents and a `<footer>`'s copyright line. Paragraphs,
  list items and live regions (`alert`, `status`) keep their text.
  ([#416](https://github.com/real-a11y/real-a11y-dev/pull/416))

- The copied heading outline and DOM tree now include visually hidden
  ("sr-only") content that screen readers read, the way NATIVE mode already
  did. On a GitHub PR page, the DOM outline was missing GitHub's visually
  hidden `h2 Navigation Menu`. `visibility: hidden` and `aria-hidden` content
  is still left out.
  ([#410](https://github.com/real-a11y/real-a11y-dev/pull/410))

- A heading or button that contains a `<details>` now includes the
  disclosure's summary in its name in DOM mode, matching NATIVE mode. A
  GitHub comment header read "user commented •" instead of "user commented •
  edited by …". Opening or closing the disclosure, or editing its summary,
  updates the name without a refresh.
  ([#409](https://github.com/real-a11y/real-a11y-dev/pull/409))

- Stop telling the extension which page you are on when you are not using it.
  The content script runs in every frame of every page and announces itself at
  load whether or not the side panel is ever opened there; that announce
  carried the frame's URL, which nothing read. It no longer carries anything —
  the background identifies the frame from the sender. Tree extraction was
  already deferred until the panel connects, so a frame you never inspect now
  reports nothing about itself at all.
  ([#407](https://github.com/real-a11y/real-a11y-dev/pull/407))

- Split the role-filtered list (Headings, Links, Buttons, …) into a
  producer-agnostic view, so the dev-only native tree can show the same list.
  The list itself is unchanged, except that a row with no accessible name now
  shows its trimmed text content.
  ([#406](https://github.com/real-a11y/real-a11y-dev/pull/406))

- Make tree keyboard navigation cost the same on a large tree as on a small
  one. Resolving the selected row to a list position was a linear scan of the
  whole visible list, and it happened on every arrow keypress — once inside the
  keyboard hook, again for `aria-activedescendant`, and again in the
  scroll-into-view and reveal effects. ArrowRight was worse still, scanning the
  list once per child to find the first visible one. All of them now read an
  index map built once per list. Navigation behaviour is unchanged.
  ([#402](https://github.com/real-a11y/real-a11y-dev/pull/402))

- Fix an empty tree on pages that keep a closed `aria-modal` drawer mounted.
  The DOM tree treated any visible `aria-modal="true"` element as the open
  modal and scoped to it alone, so a closed mobile nav, hidden with
  `aria-hidden` and moved off-screen, left the panel showing nothing (seen on
  events.tinder.com). Modality now follows Chromium's own tree: only a
  `<dialog>` opened with `showModal()` hides the page behind it. A cookie bar
  marked `aria-modal` no longer takes over an interactive page either. It
  appears alongside the page instead. ([#398])

- The DOM view now shows what's inside web components. Content in an open
  shadow root appears under its custom element, and slotted children appear
  where the component places them. Before, a Lit or Shoelace control, or the
  Skip To button on the W3C APG pages, showed up as an empty element.
  Closed shadow roots still can't be read. The panel doesn't yet refresh by
  itself when something changes inside a component; press refresh to pick it
  up. ([#389])

- Stop a tree action from silently cancelling pick mode and selecting the
  wrong node. While the picker is armed it holds the page's pointer events:
  its capture-phase listeners swallowed the dispatcher's whole synthetic
  `pointerdown`→`click` sequence, so the action never reached the page — and
  then that click landed on the picker's own handler, which resolved the
  actioned element, reported it as a pick the user never made, and dropped out
  of pick mode. The panel jumped its selection to that node and the ⦿ button
  snapped off, while the page was left untouched and the status bar still read
  "Click: …". Such an action is now refused outright, and the panel says why.

  Only what actually collides with the picker is refused — `click` and
  `navigate`, the two that go through the pointer sequence. Typing, selecting,
  focusing, submitting, scrolling, `toggle` on a `<details>` and the ▼/▲
  steppers never touch a pointer event and keep working while pick mode is on,
  as they always did. So does the key bar: Escape is the one key the picker
  reacts to, and leaving pick mode is a fair reading of Escape. The Screen
  Curtain gates none of it — driving the page from the panel while it is
  hidden is what the curtain is for. ([#399])

- Leave pick mode in every frame once any frame leaves it, not just the one
  that did. A picker exits in its own document — on a pick, on a click that
  hit nothing tracked, and on Escape — so leaving pick mode inside an iframe
  left the top frame armed and swallowing clicks while the panel's ⦿ button,
  which is per-tab, already read off, with no enabled control to switch back
  off. ([#399])

- Stop one action's feedback from wiping another's. Every message in the
  panel's status bar armed its own timer to clear the bar, and none of them
  cancelled the others, so whichever timer came due first blanked whatever
  the bar was showing by then — a "Click: Save" from two seconds ago erasing
  a failure raised one second ago. The bar now keeps a single pending clear,
  belonging to the message actually on screen. ([#399])

- Collect `.tsx` test suites. The vitest `include` was `src/**/*.test.ts`, so a
  suite written as `.tsx` was never picked up — and silently: vitest ran the
  files it matched, reported them green, and said nothing about the one it
  walked past. The panel is Preact and its components are `.tsx`, so every UI
  test here had been written with `h()` calls to stay inside a `.ts` file.
  The pattern now matches `ui`, `inspector`, `react` and `storybook-addon`,
  with the automatic JSX runtime configured alongside it. No shipped code
  changes — the extension builds from `vite.config.ts`, which never read this.
  ([#380])

- Internal, no behaviour change: the background message router now leaves
  `NATIVE_*` messages to the dev-only native listener instead of letting them
  reach its catch-all fallback. The store build never sends such a message, so
  nothing user-facing changes — recorded here only because the guard is real
  code in the shipped bundle rather than dogfood-only
  ([#229](https://github.com/real-a11y/real-a11y-dev/pull/229)).

## 0.1.13

### Patch Changes

- Name a `<table>` from its `<caption>` when the caption is visible and
  non-empty, matching HTML-AAM. Hidden captions no longer silence the
  unnamed-table violation, and a caption that did not supply the name (because
  `aria-label` already did) stays in the tree. A click on a node whose element
  has been detached now fails instead of reporting success. ([#357])

- Give the page header's close-tab button back its keyboard focus ring. Its
  `:focus-visible` rule painted `outline: 2px solid var(--sn-focus-ring)`, and
  no stylesheet declares `--sn-focus-ring` — every other focus rule uses
  `--sn-border-focus`. An undefined custom property is invalid at
  computed-value time, so the `outline` declaration was discarded and fell back
  to `none`, suppressing the browser's own ring as well. Keyboard users had no
  indication the ✕ was focused. ([#356])

- Fix the row highlight that plays after a cross-link jump. The shared
  `tree.css` declared `@keyframes sn-flash` twice — once as the accent-background
  flash for `.sn-node--flash`, and again further down as the slide-up used by the
  action-feedback bar and the live-announcement log. The last declaration of a
  name wins in CSS, so the jumped-to row translated a full row height up from
  below over 700ms instead of tinting and fading in place. The node flash is now
  `@keyframes sn-node-flash`, leaving the slide-up to its two intended callers.
  ([#354])

- Announce the panel's own live regions. The search match count, the action
  feedback bar and the relayed live-announcement log were each mounted
  together with the text they were meant to announce, and a live region has to
  already be in the accessibility tree when its contents change — one that
  enters the DOM with its text inside it is not announced by most screen
  reader / browser pairs. So the panel whose whole job is surfacing a page's
  live regions was silently dropping all three of its own. All three
  containers now stay mounted and only their contents swap. The action bar's
  paint and its flash move to an inner element that mounts with the text, so
  the flash still replays per message rather than firing once at start-up, and
  the containers collapse to nothing while empty — including cancelling the
  toolbar gap the empty match count would otherwise still earn. ([#350])

- Make the inline input panel usable from the keyboard and from a screen
  reader. Its text field had no accessible name of its own — the visible label
  was never associated with it, so the only name was whatever placeholder the
  page happened to supply, and fields without one announced as a bare "edit
  text". Neither the text nor the select variant claimed `aria-modal`, and Tab
  really did walk out of the dialog into the toolbar rendered behind it. And
  because submit and cancel unmount the panel while it still holds focus, DOM
  focus fell to `<body>`, leaving a keyboard user to Tab back from the top of
  the panel. The label is associated with the field, both variants are modal
  and hold Tab inside — including when focus has fallen out onto the panel's
  own non-focusable padding — and closing the panel returns focus to whatever
  opened it. ([#343])

- Stop the DOM/A11Y/TAB toggle wiping the panel. Switching view mode ran the
  teardown written for tab switches, so every toggle dropped the tree, the
  selection and the scope and showed "Connecting to page…" until the
  re-extraction arrived — and it arrived without any of them, because the
  state-preserving merge reads the previous tree and that had just been
  emptied. Only a tab change tears the panel down now; a mode switch tells the
  content script to re-extract and the new tree replaces the old one in place,
  keeping expand/collapse, selection and scope wherever the two views agree on
  a node. Where they don't — a generic wrapper selected in DOM view is not in
  the a11y tree — the selection is dropped rather than left pointing at
  nothing, which is what used to leave the tree ignoring every arrow key.
  ([#334])

## 0.1.12

### Patch Changes

- Stop the panel sitting on "Connecting to page…" forever on pages where
  Chrome does not allow a content script — `chrome://` pages (the default
  new-tab page among them), the Chrome Web Store, and the built-in PDF
  viewer. The background answered every `REQUEST_TREE` with `success: true`
  before Chrome had run the send callback, so a broadcast that reached no
  frame at all was reported as delivered; the panel's only other signal is a
  tree arriving, which on those pages never happens, and the wait read as a
  bug rather than a platform restriction. The background now answers from
  inside the callback and reports `restricted-page` when the send found no
  receiver, and the panel renders that as "This page can't be inspected"
  with a **Try again** button — kept live because the same reply comes back
  for a content script that has not finished loading. Only a "receiving end
  does not exist" error is reported that way: a `lastError` for a tab that no
  longer exists stays a plain failure, so a re-extract queued just before the
  user closed the tab cannot claim the page was restricted. ([#322])

- Stop the panel showing the previous page's tree after you navigate. A tree
  only ever reached the panel because some frame announced one, so
  navigating to a page that can run no content script — the Web Store, a
  PDF, a `chrome://` page — left the tree you were last looking at on screen
  indefinitely. That is worse than an empty panel: node ids are a per-frame
  counter, so its rows resolve to unrelated elements on the new page and stay
  clickable. Every top-frame navigation now tells the panel to drop what it
  holds; an ordinary page repopulates it within moments, and one that cannot
  offers **Load tree**, which says so. ([#322])
- Stop the panel waiting on "Connecting to page…" forever after Chrome has
  restarted the extension's service worker. The merge that publishes a tree
  refused to run without a connected side-panel port — which a worker revived
  by the panel's own request does not yet have — so the tree the content
  script sent back was recorded and never delivered, and nothing retried,
  because a content script re-announces only when its own DOM next mutates. A
  request the panel itself sent is now proof enough of a panel to answer it. ([#322])
- Give each `<iframe>` on a page its own subtree when several embed the same
  document. Matching a frame to its `<iframe>` compared urls with the query
  string stripped and never recorded which iframes were already spoken for, so
  the usual shape of a repeated embed — ad units, consent frames and social
  widgets differing only by `?id=1` / `?id=2`, or by nothing at all — had every
  frame match the FIRST such iframe and pile in under it, while the second
  iframe rendered empty. Matching now tries the url with its query string
  before falling back to the query-stripped comparison, and an `<iframe>` a
  frame has attached under is no longer offered to any other frame, in the
  fallback pass as well as the url ones. Frames Chrome still reports pick
  their `<iframe>` first, so a page that swaps an embed for an equal-address
  one — an ad refresh, a widget re-mount — shows the live document rather than
  the tree left behind by the one it replaced. ([#324])

## 0.1.11

### Patch Changes

- Stop the panel opening an unrelated subtree when focus moves inside an
  iframe. Focus and picker events reached the panel twice — once straight
  from the frame, once relayed by the background with the node id prefixed by
  its frame — and only the relayed id is addressable in the merged tree. The
  direct copy's frame-local `sn-<n>` resolved to a different top-frame node,
  which the panel selected and force-expanded before the relayed copy put the
  selection right; the expansions stayed behind. The panel now ignores the
  direct copy. ([#317])
- Stop iframe content from vanishing from the panel after Chrome restarts the
  extension's service worker. The worker keeps each tab's per-frame trees in
  memory, so a restart loses them — and the page's content scripts, still
  loaded and still observing, re-announce only when their own DOM next
  mutates. The first frame to do so was merged on its own, replacing the
  panel's complete tree with one missing every iframe subtree until each
  other frame happened to change. Once per tab, the background now compares
  the frames Chrome reports against the trees it holds and asks any frame it
  is missing — and could actually be running a content script — to
  re-announce, so the panel is whole again a moment later instead of after an
  arbitrary edit. ([#315])

## 0.1.10

### Patch Changes

- Halve the work the panel's search box does per keystroke. Filtering ran the
  match predicate over the whole tree twice — once to decide what stays
  visible, once to count the matches — and re-climbed to the root for every
  match when marking ancestor paths. Both are now a single pass. The results
  are identical; there is just less to do between the keypress and the
  redraw. ([#308])

## 0.1.9

### Patch Changes

- Let keyboard users lower a slider or spinbutton from the panel. The ▼/▲
  stepper buttons are mouse-only, and Enter always took the widget's primary
  action — which prefers `increment` — so a keyboard-only user could raise a
  value but never lower it. `+`/`=` now increment, `-`/`_` and `Shift+Enter`
  decrement, in both the tree and the role-filtered lists. ([#248])
- Stop the "ResizeObserver loop completed with undelivered notifications"
  warning appearing in the extension's Errors panel. The virtualized tree's
  re-measure now defers to a single animation frame, breaking the synchronous
  observe → setState → relayout loop Chromium reports. Benign before, but it
  buried real errors. No change to how virtualization behaves. ([#244])
- Fix the element picker activating the widget you were trying to inspect.
  Pick mode cancelled only the `click`, so everything leading up to it still
  reached the page — dropdown triggers open on `pointerdown`, focus moves on
  `mousedown` — and picking a menu button opened its menu. The whole pointer
  sequence is now suppressed while the picker is on, the way Chrome's own
  inspect mode behaves. ([#287])

## 0.1.8

### Patch Changes

- Add **type-ahead** to the tree and the role-filtered lists: start typing a
  role or accessible name and the selection jumps to the next matching row,
  the way a screen reader's list navigation lets you skip ahead. Typing is
  buffered briefly so multi-character prefixes match, and it never steals the
  inline text-entry box open for a focused field. ([#213])
- Virtualize the tree panel's rendering so only the rows in view mount to the
  DOM. Large pages (thousands of nodes) now scroll and update smoothly instead
  of janking as the whole tree re-rendered on every change. ([#195])
- Fix nested iframes disappearing from the tree when a nested frame's
  content script announced before its parent's. Child frames are now
  merged parent-first, so a grandchild frame's subtree is always attached
  under its parent iframe regardless of announce order. ([#151])
- Refresh the side panel when a page is restored from the back/forward
  cache. Previously, pressing Back left the panel showing the page you
  navigated away from — and because node ids are reused across pages,
  clicking a row could fire an action on the wrong element on the restored
  page. The panel now re-syncs to the restored page. ([#161])
- Clean up the panel's on-page state on **every** tab when the side panel
  closes, not just the active one. Previously a background tab kept its
  screen curtain (with no UI to dismiss it) and kept drawing focus overlays
  after the panel was gone. ([#168])
- Open the panel's inline text-entry box for **custom contenteditable text
  widgets** — an ARIA `textbox`/`combobox`/`searchbox` built as a
  `contenteditable` `<div>` (Slack's message box and search, Notion, Google
  Docs, and other Quill/ProseMirror/Lexical editors). Double-clicking one
  previously did nothing because the field-state read only understood native
  `<input>`/`<textarea>`/`<select>`; it now also reads contenteditable hosts
  (current text via `textContent`, never revealing a secret). Note the
  actual text insertion into model-driven editors remains best-effort — see
  `ActionDispatcher`. ([#178])
- Keep the panel's tree in sync incrementally instead of re-walking the whole
  page on every DOM change. Typing into a field or a small widget update now
  re-extracts only the affected subtree, which keeps the panel responsive on
  large pages. Changes that can move what the tree is scoped to — a modal
  opening or closing, a portal mounting — still fall back to a full
  re-extraction, so the panel keeps matching what a screen reader sees.
  ([#182])

- Add a **Load tree** button to the "Connecting to page…" screen. Switching
  tabs clears the tree and drops the panel into that disconnected state, but
  the toolbar's refresh button only renders in the connected UI — so the
  documented recovery path was unreachable and the panel healed only if the
  new page happened to mutate its DOM (or you reloaded it). ([#192])
- Stop hovering panel rows from scrolling the page and moving real focus.
  Hover and selection shared one `HIGHLIGHT_NODE` message, so sweeping the
  pointer down the tree scroll-jumped the host page and fired its own
  focus/blur handlers — flyout menus, validation — once per row crossed.
  Hover is now a preview: overlay only, no scroll, no focus change. Click and
  arrow-key selection still scroll to and focus the element. ([#192])

- Make the panel's four keyboard-navigable lists announce their active row
  to screen readers. The tree, the filtered-role list, the tab-sequence view,
  and the select picker all keep DOM focus on the `role="tree"`/`"listbox"`
  container while arrow keys move an `aria-selected` highlight between
  non-focusable rows — but without `aria-activedescendant` a screen reader
  never learns which row is active, so arrowing announced nothing. Each row
  now has a stable id and its container points `aria-activedescendant` at it.
  ([#194])

## 0.1.7

### Patch Changes

- Validate the sender of every runtime message so the content-script
  handlers only act on messages from this extension's own contexts. ([#127])
- Extract and observe the page only while the side panel is connected,
  so a tab whose panel was never opened does no extraction work. ([#120])

## 0.1.6

### Patch Changes

- Maintenance release: picks up updated `@real-a11y-dev/core` and
  `@real-a11y-dev/semantic-navigator-ui` engines. No extension-specific
  changes.

## 0.1.5

### Minor Changes

- Copy the accessibility tree to the clipboard as Markdown from the side
  panel. ([#102])

### Patch Changes

- Redact sensitive form-field values (e.g. password and other secret-
  bearing inputs) at the extraction source, so they never reach the panel
  or any export. ([#103])

## 0.1.4

### Minor Changes

- Add a DevTools-style element picker: the toolbar `⦿` button (or
  `Ctrl`/`Cmd`+`Shift`+`C`) turns on a crosshair; clicking an element on the
  page selects and scrolls to its row in the tree. ([#81])

## 0.1.3

Earlier releases predate this changelog.

[#81]: https://github.com/real-a11y/real-a11y-dev/pull/81
[#102]: https://github.com/real-a11y/real-a11y-dev/pull/102
[#103]: https://github.com/real-a11y/real-a11y-dev/pull/103
[#120]: https://github.com/real-a11y/real-a11y-dev/pull/120
[#127]: https://github.com/real-a11y/real-a11y-dev/pull/127
[#151]: https://github.com/real-a11y/real-a11y-dev/pull/151
[#161]: https://github.com/real-a11y/real-a11y-dev/pull/161
[#168]: https://github.com/real-a11y/real-a11y-dev/pull/168
[#178]: https://github.com/real-a11y/real-a11y-dev/pull/178
[#182]: https://github.com/real-a11y/real-a11y-dev/pull/182
[#192]: https://github.com/real-a11y/real-a11y-dev/pull/192
[#194]: https://github.com/real-a11y/real-a11y-dev/pull/194
[#195]: https://github.com/real-a11y/real-a11y-dev/pull/195
[#213]: https://github.com/real-a11y/real-a11y-dev/pull/213
[#244]: https://github.com/real-a11y/real-a11y-dev/pull/244
[#248]: https://github.com/real-a11y/real-a11y-dev/pull/248
[#287]: https://github.com/real-a11y/real-a11y-dev/pull/287
[#308]: https://github.com/real-a11y/real-a11y-dev/pull/308
[#315]: https://github.com/real-a11y/real-a11y-dev/pull/315
[#317]: https://github.com/real-a11y/real-a11y-dev/pull/317
[#322]: https://github.com/real-a11y/real-a11y-dev/pull/322
[#324]: https://github.com/real-a11y/real-a11y-dev/pull/324
[#334]: https://github.com/real-a11y/real-a11y-dev/pull/334
[#343]: https://github.com/real-a11y/real-a11y-dev/pull/343
[#350]: https://github.com/real-a11y/real-a11y-dev/pull/350
[#354]: https://github.com/real-a11y/real-a11y-dev/pull/354
[#356]: https://github.com/real-a11y/real-a11y-dev/pull/356
[#380]: https://github.com/real-a11y/real-a11y-dev/pull/380
[#386]: https://github.com/real-a11y/real-a11y-dev/pull/386
[#389]: https://github.com/real-a11y/real-a11y-dev/pull/389
[#390]: https://github.com/real-a11y/real-a11y-dev/pull/390
[#398]: https://github.com/real-a11y/real-a11y-dev/pull/398
[#399]: https://github.com/real-a11y/real-a11y-dev/pull/399
[#403]: https://github.com/real-a11y/real-a11y-dev/pull/403
[#404]: https://github.com/real-a11y/real-a11y-dev/pull/404
