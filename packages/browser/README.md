# @real-a11y-dev/browser

Drive a real browser for Real A11y. This package is the **one way** the toolkit extracts an accessibility tree from a live Chromium — a Playwright-based `BrowserSession` plus the pre-built page-bundle it injects. The CLI, the MCP server, and `@real-a11y-dev/testing`'s Playwright adapter all drive the browser through it.

> **Internal package — not published to npm.** It is bundled into the
> `real-a11y` CLI, the MCP server, and `@real-a11y-dev/testing`'s Playwright
> adapter — the three surfaces that drive a real browser, and every one of them
> already carries it. There is nothing to install and nothing to import by this
> name; `playwright` stays a peer of whichever of the three you installed,
> required by the MCP server and optional for the other two. The examples
> below are written from inside the workspace, for anyone working on the
> driver itself.
>
> It was published up to `0.1.0-beta.13` before becoming internal. Five names
> keep a published home: [`@real-a11y-dev/mcp`](../mcp) re-exports
> `BrowserSession` along with `A11ySession`, `BrowserSessionOptions`,
> `PageSnapshot` and `SnapshotOptions`, because `buildServer` takes an
> `A11ySession` and an embedder writing its own `SessionManager` has to name
> that contract. Everything else here — `nativeTree`, `buildNativeTree`, the
> native checkpoint helpers, `resolveTarget`, `CdpActionBackend`,
> `pageBundleSource`, `OpenOptions`, and the Chrome-resolution helpers
> (`resolveChromeExecutable`, `chromeCacheDir`, `readChromeManifest`) — has
> **no drop-in replacement**. The route is a surface that carries the driver:
> `real-a11y` for the shell and CI (`audit`, `snapshot` / `diff`, the
> `click` / `type` / `focus` / `interact` act commands, `--session` to hold one
> browser across them, all taking `--format json` and `-o`), the MCP tools for
> an agent, and `attach(page)` from `@real-a11y-dev/testing/playwright` when you
> already hold a Playwright `Page`.

Why a real browser and not jsdom? The extraction engine relies on `getComputedStyle` and layout to decide what is actually exposed to assistive tech — visibility, focusability, computed roles. A server-side jsdom can't reproduce that faithfully, so an audit that matters needs a real Chromium.

## `BrowserSession`

```ts
import { BrowserSession } from "@real-a11y-dev/browser";

const session = new BrowserSession({ headless: true });
await session.open("https://example.com");

const snapshot = await session.snapshot();
// { findings, tree, outline, tabOrder }

await session.close();
```

`BrowserSession` launches Chromium with Playwright, injects the page-bundle (which sets `window.__realA11y__`), and routes every query through `page.evaluate()`. `playwright` is an **optional peer dependency**, imported lazily — importing this package never forces playwright to load, so browser-free code paths stay light.

### Launching a specific Chrome binary

`BrowserSessionOptions.executablePath` launches a given browser binary instead of Playwright's bundled Chromium (ignored when `cdpEndpoint` is set — an already-running browser is the browser):

```ts
const session = new BrowserSession({ executablePath: "/path/to/chrome" });
```

This package also exports the read side of the contract the CLI's `real-a11y install` writes to (see `@real-a11y-dev/cli`): `resolveChromeExecutable({ explicitPath?, env? })` returns `{ executablePath, source }` by checking, in order, an explicit path, the `REAL_A11Y_CHROME_PATH` env var, then the `install` cache manifest (`chromeCacheDir()` / `readChromeManifest()`) — or `undefined` if nothing is configured, so the caller falls back to Playwright's own Chromium. Never throws for the soft (manifest) case; throws for an explicit path or env var that doesn't exist on disk.

## The native producer — `nativeTree()`

Everything above uses the **DOM producer**: the page-bundle walks the light DOM in-page. This package also hosts the **native producer**, which reads Chromium's own accessibility tree over CDP and normalizes it into the *same* `ExtractionResult` model — one canonical model, two producers.

```ts
const tree = await session.nativeTree();
// ExtractionResult with source.producer === "native"
// — serialize it, audit it, or diff it exactly like a DOM tree
```

Why a second producer: Chromium exposes structure no in-page walk can reach — most visibly a `<video controls>`'s play/scrubber/mute controls, which live in a closed user-agent shadow root. The vocabulary (which nodes survive, sibling order, role map, name promotion) comes from core's shared `normalizeNativeAX`, so native and DOM trees are directly comparable.

The **read** side carries field values the way a screen reader announces them (ADR-0001): `a11y.value` is Chromium's own AX value — a text field's text, a `<select>`'s chosen option, a range widget's `aria-valuetext` else its number, an editor's text — whitespace-collapsed and capped at 240 characters. The producer never reads any element's live `.value`, and the `dom` facet copies only an allowlist of structural / accessibility attributes (never `value`). A field whose markup is sensitive (`type="password"`, or a credential / payment `autocomplete` token, classified by core's `isSensitiveFieldAttributes` from the attributes the DOM walk records) reads `[redacted]` — never Chromium's masking bullets — and so does anything inside or around one, including a cell or button Chromium named from contents that embed it. A field the tree has no node of its own for (a disabled one with `role="none"`) is classified by its own markup all the same, through what stands in for it in the tree, its inner box or its parts (core's `fieldStandIns`), which also answer for it to an `aria-labelledby` or `aria-describedby` that points at it; in strict mode, every such field counts. `nativeTree(page, { redactInput: true })` is the strict mode: no node carries a value, and what was typed into a rich-text editor (`contenteditable`, `designMode`) — which Chromium reports as the editor's value *and* as the names of the nodes inside it — is withheld below any node Chromium marks `editable` before normalization can promote it — a node named from that text reads `[redacted]` (not empty, which would read as unlabeled), a text-only node such as a paragraph reads unnamed, a name from the page's own markup (`aria-label`, `alt`, `title`) is kept, a node that contains an editor and is named from its contents (an `<h1>` around an inline-editable `<span>`) reads `[redacted]` too, and the `dom` facet drops `href` / `src` / `poster` / `id`, with locators anchored outside the editor. Nodes carry `a11y`, and a `dom` facet when a DOM node backs them. `buildNativeTree(rawNodes, enrichment?, chrome?, options?)` is exported as the pure, browserless core of the producer.

The `dom` facet also carries a **CSS locator**, so a native finding says *where*. The DOM producer derives one on demand from the live element it still holds; the native producer runs in Node with nothing but a CDP snapshot, so it computes the path during the single `DOM.getDocument` walk it already makes — the parent and sibling links exist there and nowhere else. Both use the same builder (`buildCssPath` from `@real-a11y-dev/core`) against their own node shape, so `#panel > div > img:nth-of-type(2)` means the same thing whichever producer found the problem. Without it a native `audit` reported real defects with no address at all.

An element inside a shadow root has no whole-document selector: its path stops at the root, and on its own would read as a path from the document, where it can match another element. So it is located from its host, then ` >>> `, then its path inside the root (`#logo >>> a > img`), the way a frame's content is (below), and both producers do it alike (core's `buildElementLocator` for a live element). The walk reaches closed and user-agent roots too (a `<video controls>`'s media controls) and locates them the same way; only the user-agent root where a form control draws its value takes no prefix, since its nodes belong to the control (`fieldHost`).

**Frames.** `getFullAXTree` with no `frameId` returns the top frame's document only, so the producer also reads every frame, normalizes it as a document of its own, and grafts it under its `html-iframe` row with core's `graftNativeFrame` — at most 20 frames, 5 deep, and only a frame whose row the tree keeps. A frame of the page's own renderer process is read with `{ frameId }` (found through `Page.getFrameTree`, its row through `DOM.getFrameOwner`). Backend and AX node ids are unique within one process, so those nodes keep plain `ax-dom-<n>` ids, the one DOM walk already reaches their elements (so the field-value policy classifies them the same way), and `session.act()` reaches them unchanged. In strict mode a frame whose row sits inside an editor (a `srcdoc` written into a `contenteditable`) counts as that editor's content as a whole. A node inside a frame is located from its `<iframe>`'s own locator, then ` >>> `, then its path inside the frame: no single selector crosses a frame, and the prefix keeps an in-frame finding from taking a top-document finding's fingerprint. A frame Chromium runs in another process (under site isolation, a cross-site or `sandbox`ed `<iframe>`) is absent from the page's frame tree: Playwright attaches to it, launched or over `--cdp`, and `newCDPSession(frame)` opens a session of its own (`native-read.ts`). Backend ids restart in every process, so such a frame brings its own DOM walk, and its rows' ids carry the frame and its document (`ax-dom-8@<frameId>.<documentId>`, core's `nativeFrameSuffix`), as do the same-process frames inside it. `buildNativeTree(rawNodes, enrichment?, chrome?, options?)` takes the frames' payloads as `options.frames`, each `{ ownerId, rawNodes, enrichment?, suffix? }`.

### Acting on the native tree — `session.act()`

The native tree is no longer read-only: `session.act(request)` dispatches a **click**, **type**, or **focus** against a node, over CDP. It works because every native node id encodes its Chromium `backendDOMNodeId` (`ax-dom-<n>`): `act` parses the id, resolves it back to the live DOM element (`DOM.resolveNode`), and dispatches (`Runtime.callFunctionOn`).

A node of a frame Chromium runs in another process resolves only in that frame's own session, because backend ids restart in every process and the same number names an unrelated element anywhere else. Its id says which frame and which document it was read from (`ax-dom-8@<frameId>.<documentId>`), so `act` opens that frame's session (`native-act.ts`) and acts there. It refuses without touching the page when the frame has navigated or is gone (re-read the tree), or when a session pinned to origins wouldn't read that frame. `CdpActionBackend` holds to the same rule: constructed for one process, it refuses a node of any other.

What gets dispatched matters as much as where. The in-page functions (`src/page-actions.ts`) mirror the dispatcher `@real-a11y-dev/core` uses in the extension and Storybook panel, because real pages need all of it:

- **click** fires the full `pointerdown → mousedown → pointerup → mouseup → click` sequence, not `element.click()` — jsaction / Material-ripple handlers gate on the sequence and ignore a bare click. A click on a composite-widget wrapper (`treeitem`, `menuitem`, `option`, `tab`, `row`, …) is redirected to the interactive descendant that owns the handler, since a delegated `event.target.closest(…)` walk goes *upward* and would otherwise miss it. The press moves focus as a real one does, before the click event: to the target or its nearest focusable ancestor, or off whatever had focus when there is none, and not at all when the page cancels `mousedown`.
- **type** writes through the element's own prototype value setter plus `input`/`change`, so framework-controlled inputs (React et al.) see it. On a contenteditable it fires a cancelable `beforeinput` first and only writes `textContent` when nothing handled it — model-driven editors (ProseMirror, Lexical, Draft) insert from `beforeinput` into their own document model and would revert a raw write.
- **focus** reports whether the target actually accepts text entry (an allow-list of input types), so a caller knows whether a `type` can follow.

These functions are serialized to the page as source text, so each is written self-contained — see the module docstring for that constraint, and `page-actions.test.ts` for the parity tests that hold them level with core.

```ts
const tree = await session.nativeTree();
const button = [...tree.nodes.values()].find(
  (n) => n.a11y.role === "button" && n.a11y.name === "Save",
);
await session.act({ nodeId: button.id, action: "click" });
// → { success: true }
```

`session.currentUrl()` returns where the page is **now** — a click can navigate, so the URL `open()` returned goes stale the moment a step follows a link or submits a form. It returns `undefined` when no page is open. It is part of the `A11ySession` interface, not just the concrete class: anything that records a URL alongside an extraction has to read it at extraction time, and a consumer holding the interface needs the same guarantee.

### Seeing what an action changed — the native checkpoint

Acting is only half the loop; the other half is *what did that change for a screen reader?* `captureNativeCheckpoint(tree, url)` holds a native tree here in Node, and `diffNativeCheckpoint(checkpoint, after, afterUrl)` renders the difference. Both are pure — trees in, verdict out — so the policy is unit-testable with no browser.

```ts
const before = captureNativeCheckpoint(await session.nativeTree(), session.currentUrl() ?? "");
await session.act({ nodeId, action: "click" });

const out = diffNativeCheckpoint(before, await session.nativeTree(), session.currentUrl() ?? "");
out.kind === "diff" ? out.rendered : `the page loaded a new document: ${out.to}`;
```

Holding it in Node rather than in the page is the point. The in-page checkpoint (`checkpointTree` / `diffSinceCheckpoint`, still what `@real-a11y-dev/testing` uses) is keyed by realm-bound WeakMap ids, so it dies with the page instance — and it diffs the *DOM* producer's tree while acting targets the *native* one. A user clicks `button "Attach"` and reads a diff where that node is `textbox "Attach"`. One producer end to end removes that seam.

**Detecting that the document was replaced** is the load-bearing part, because a navigation makes both trees' ids incomparable and a diff would report the whole page removed and a new one added. The obvious detector — comparing URLs — is wrong. Measured in real Chromium:

| scenario | shared ids | url changed | correct verdict |
| --- | --- | --- | --- |
| same-document mutation | 100% | no | diff |
| SPA `pushState` | 14% | **yes** | **diff** |
| hash change | 100% | **yes** | **diff** |
| reload (same URL) | **0%** | no | **replaced** |
| real navigation | 0% | yes | replaced |

A URL check calls three of those five wrong: it suppresses the diff for a hash change and an SPA route change — where the document survived and the diff is exactly what was asked for — and it emits a garbage diff for a reload. The document's identity gets all five right: `nativeTree` stamps the main frame's loader id as `source.document`, read before and after the tree (left unset if a navigation landed in between), and `documentWasReplaced` compares that. Chromium mints a new loader id for every navigation, a reload included, and keeps it across a hash change or `pushState`. The URL is used only to report where the page ended up. `e2e/native-checkpoint.e2e.test.ts` pins all five against real Chromium, on deliberately multi-rooted fixtures.

**Why not shared element ids**, which is what this used to compare ("no backend-derived ids in common"). Both of its premises fail. A same-document change can keep *no* element: while a `showModal()` dialog is open the rest of the page is inert and leaves Chromium's tree, so a checkpoint on either side of opening or closing it shares nothing with the other, in one document (an `inert` wrapper does the same). And a new document can keep *every* id: backend ids count up per renderer process, so after a cross-site navigation into a fresh process two pages of the same shape can share them all, the `#document`'s included (seen with `page.goto` between `127.0.0.1` and `localhost`). The e2e suite pins a modal opening and closing, an `inert` wrapper set and cleared, a reload with the modal open, and that cross-site case. The shared-id test survives only as the fallback for a tree with no `source.document`.

In that fallback, only **backend-derived** ids count, and that qualifier is load-bearing. `buildNativeTree` also mints ids Chromium never issued: `ax-root`, for the synthesized root it adds whenever a page has more than one top-level node — which is the *ordinary* case, since a `<header>`/`<main>`/`<footer>` layout produces exactly that. Its id is a constant, so two entirely unrelated documents both contain it; counting it made a navigation between two normal pages read as an in-place change with a whole-page remove/add diff. (`ax-<axNodeId>` is per-document numbering and collides across documents for the same reason.) A tree with no backend-derived ids at all can't answer the question and reports "not replaced" rather than guessing.

The native tree also carries `focusedId`, promoted from Chromium's per-node `focused` property, so `serializeTree`'s `[focused]` marker and the diff's focus-move line work against it — without which a `focus` action would report a bare state flip rather than a focus move.

The write path holds the same redaction discipline as the read path: an `ActionResult` **never** carries the value typed into a field or any of the field's content — the in-page function returns only a structural marker, and errors are content-free. A node with no backing DOM element (`ax-<n>` — a synthesized document root) is refused rather than guessed at. `CdpActionBackend` and `backendNodeIdFrom` are exported for callers that hold their own CDP session.

### Parity harness

`pnpm --filter @real-a11y-dev/browser test:e2e` runs the two producers against a corpus of fixture pages in real Chromium and measures how much of the DOM tree the native tree covers (role+name overlap). Because the two are never byte-identical — Chromium vocabulary differences, plus the UA-shadow media controls only native sees — the harness asserts an overlap **floor** and logs the actual watermark, rather than equality. It runs as an **advisory** CI step for now (see `e2e/native-parity.e2e.test.ts`); divergences are a two-way signal that catch DOM-producer gaps *and* native-normalizer regressions.

## The page-bundle

The injected bundle is built here (`dist/page-bundle.iife.global.js`) from the serializers (`@real-a11y-dev/serialize`), the findings engine (`@real-a11y-dev/audit`), and the query helpers (`@real-a11y-dev/core`). It's an IIFE that installs `window.__realA11y__` with the snapshot/assertion helpers so any caller can invoke them by name inside the page.

Those names are a **published surface**, not an implementation detail — evaluating the IIFE and calling `__realA11y__.<name>` is the documented path for a page under a Trusted Types CSP, where `addScriptTag` is blocked. That cuts both ways: an export can't be withdrawn quietly, and an export nobody calls still ships into every audited page. `src/page-bundle.test.ts` pins the list against the consumer that dispatches on each name, so adding one is a decision rather than a stray import. `listByRole` is the cautionary case — category listing moved to Node with the producer migration, the in-page copy stayed, and it cost 0.37 kB gzipped of every page until anyone noticed.

The bundle is **inlined as source text** at build time, not read from disk. Every
carrier — the CLI, the MCP server, and the Playwright adapter — embeds the same
bytes and evaluates them, so a tree captured through any of the three is
identical.

It used to be a path: `BrowserSession` computed one from its own `import.meta.url`
and exported it as `PAGE_BUNDLE_PATH` for the adapter to read. That works only
while this package is its own published artifact sitting beside its own `dist/`.
Now that it is bundled into its consumers, `import.meta.url` resolves inside
THEIR dist, where the file is not — so the path became a runtime failure with
nothing to catch it. `pageBundleSource()` replaces it, and the failure mode is
gone rather than guarded.

## The timeline bundle

The timeline view (ADR-0002) lists focus moves and live-region announcements,
and the clicks, keys and typing that caused them, in the order the page met
them. That order exists only in the page, so it is
recorded there: by `core`'s `startTimeline`, the same recorder
`@real-a11y-dev/testing`'s `recordTimeline` runs in jsdom. It is **not** in the
page-bundle — there it would add about 6.4 kB gzipped to every audited page for
a view most calls never use. It is a second IIFE,
`dist/timeline-bundle.iife.global.js` (`window.__realA11yTimeline__`, exports
`start` and `stop`, pinned by `src/timeline-bundle.test.ts`), injected only
while a timeline records. It carries its own copy of `core`, which
`realmSingleton` allows. Its budget is the `timeline-bundle IIFE` entry in
`.size-limit.json`.

From Node, one call drives it, for every CDP surface:

```ts
import { startPageTimeline } from "@real-a11y-dev/browser";
import { serializeTimeline } from "@real-a11y-dev/serialize";

const timeline = await startPageTimeline(page, {
  root: "main", // CSS selector, default "body"
  interactions: true, // default: clicks, keys that type no text, typing (never what was typed)
  redactInput: false, // strict mode (ADR-0001) for focus names and editor text
  onEvents: (run) => {}, // optional: each run of events as it leaves the page
});
await page.getByRole("button", { name: "Delete draft" }).click();
const { events, end, url, truncated } = await timeline.stop();
console.log(serializeTimeline(events, { redact: [/\d+/g] }));
```

- **Streaming.** Each run of events leaves the page as its block settles,
  through a CDP binding (`Runtime.addBinding`, with a random name per
  recording). `timeline.events()` is what has arrived so far.
- **Navigation.** A navigation replaces the document and the recorder with it.
  The recording ends there, `end: "navigated"` with the new `url`, and keeps
  every event that streamed out before. `timeline.ended()` says so before
  `stop()`. On the same document `stop()` returns the page's own list, which
  also holds a block that hadn't settled yet; `end: "closed"` if the page
  closed or its renderer crashed.
- **A replaced root.** A page that swaps the root without a navigation (Turbo
  replacing `<body>`, a route change remounting `<main>`) ends the recording:
  `end: "detached"`, with what came before. Without it, a recorder on the old
  element would hear nothing again and read as a quiet page.
- **Redaction.** The field-value gates run in the page. A user's `redact`
  patterns do not: `serializeTimeline` applies them to lines, and a caller that
  hands out events (a `--json` flag, an MCP tool result) applies them itself.
- **Trust.** What leaves the page is the page's to write. Each payload is
  checked against the recording's token and each event's shape
  (`asTimelineEvent`), and no focus stop carries a `value`. At most
  `maxEvents` (default 10 000) are kept; past it, `truncated`.
- One recording per document; a second `start` throws until the first stops.
  Leaving the document (`pagehide`) stops it.

`BrowserSession.startTimeline(options)` is the same call on the session's open
page, with `stop()` joining the session's queue. The session owns its
recording: a new `startTimeline`, or `close()`, stops one whose handle was never
stopped. It is built for the CLI's
`timeline` command and the MCP's timeline tools, which go through the session,
and for `@real-a11y-dev/testing`'s Playwright adapter, which takes its `Page`
straight to `startPageTimeline`. None of them calls it yet; each lands in its own
change, and until then the API is `@internal`, not a stability promise.

## Design

This package is **the only place that touches Playwright**. Everything above it in the stack is a pure, browserless engine (`core` extraction, plus the internal `serialize` text, `audit` findings, and `snapshot` diffs); everything that needs a live page — the CLI, the MCP server, the testing Playwright adapter — composes `browser`. Isolating the real-browser concern here means nothing in the engine layer pulls Playwright into its dependency graph.
