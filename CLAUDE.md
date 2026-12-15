# CLAUDE.md

Orientation for Claude Code working in this repo.

[CONTRIBUTING.md](./CONTRIBUTING.md) is the canonical guide and it is thorough —
**read it rather than guessing** for: the surface manifest (`docs/surface.json`)
and the load-bearing `version-packages` order, `pnpm surface:plan` and
`pnpm pr:risk`, the two docs channels and `/preview`, branch naming, conventional
commits, and the stability policy.

This file carries what CONTRIBUTING doesn't: how to _operate_ in the repo without
stepping on anything, and the traps that fail silently.

## What this is

An accessibility inspection toolchain. It builds a semantic tree of a page and
gives you ways to read, diff, assert on and act through it — a matcher, a panel,
a command, a server, a browser extension.

Six of the seventeen packages are published — `cli`, `inspector`, `mcp`, `react`,
`storybook-addon`, `testing` — and the other eleven ship bundled inside them.
CONTRIBUTING's _Project structure_ carries the annotated map and the reasoning
for each seam; each `package.json`'s `private` field is the authority.

Everything depends on `core`, which is itself internal, so most real changes are
cross-package **and** invisible to semver: `core` has no published version of its
own, yet its code ships inside all six. The package with no version number is the
one whose changes reach furthest — reason about consumer impact, not about
`core`'s own bump.

## Two producers build the tree

This is the most important thing to know before changing anything about trees,
and it cuts across packages rather than along them.

|            | **`dom`**                                                                                   | **`native`**                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| What it is | in-page walk, this project's own ARIA/AccName implementation                                | Chromium's own accessibility tree, read over CDP                                                                                  |
| Lives in   | `core/src/extraction/`                                                                      | `browser/src/native-tree.ts`, `extension/src/native/`                                                                             |
| Reached by | `inspector`, `react`, the injected page bundle, the extension's TAB view, the timeline view | `cli`, `mcp` and `testing`'s Playwright `attach()` (its default) over Playwright CDP; the extension's tree over `chrome.debugger` |

Both stamp `source.producer` on every `ExtractionResult`. The intent recorded on
`TreeSource` in `core/src/types.ts` is that serializers render it into their
header **so a DOM-produced baseline and a native-produced one are never silently
compared** — but nothing in `serialize` or `snapshot` reads it today, so that is
a convention rather than an enforced check. Preserve the stamp through anything
that transforms a tree, and don't assume something downstream will catch a
cross-producer comparison for you.

Five consequences that are easy to get wrong:

- **The facets are producer-dependent.** `a11y` is always present; `dom` and
  `interaction` are optional and only the DOM producer fills them. A native tree
  has no light-DOM element to hang them on for UA-internal nodes. Code that
  reaches for `node.dom` without a guard works until it meets a native tree.
- **The two will never agree byte for byte, by design.** Chromium's vocabulary
  differs (file input as `button`, `<details>` as a disclosure), name placement
  differs, and UA-shadow media controls and the content of closed author
  shadow roots (page script can't reach them) are visible only to native. The parity
  harness in `packages/browser/e2e/` therefore measures _overlap_
  (`shared / domCount`, ~89%), not equality, and a divergence is a two-way
  signal — it can be a DOM-producer gap **or** a native-normalizer bug.
- **The CLI has no `--producer` flag any more.** Each surface has exactly one
  correct producer, recorded in `producers` in `packages/cli/src/args.ts`. Nearly
  everything is `native`.
- **`tabs` is the first DOM holdout, and it is not a fallback.** A native tree
  knows per-node focusability but not the _sequence_ — `tabindex` never reaches a
  native node — so an in-page walk is the only source there is. Its `--root`
  starts that walk at an element. The native reads take `--root` too, but
  there it cuts the finished whole-document tree at the element (`rootSelector`
  in `browser`'s `nativeTree`): same flag, two mechanisms. The extension's TAB
  view is the same holdout, for the same reason, and so is
  `tabSequenceSnapshot()` on the Playwright adapter's native handle, which
  walks the page for it. Do not "unify" any of them.
- **The timeline view is the second, by
  [ADR-0002](https://app.notion.com/p/4251c354b0b581a4b080c4a3943ec5b5).** It
  lists focus moves and live-region announcements in the order the page made
  them, and that order exists only in the page: CDP has no announcement event,
  and can't see where a focus event fell among the page's own mutations. Today
  `testing`'s `recordTimeline` records one, in jsdom or a browser-mode runner,
  and so do the extension's TIMELINE view, in the top frame's content script,
  the CLI's `timeline start|stop` on a `--session`, the Storybook addon's
  Semantic Timeline panel, around each play function in the story's preview,
  MCP's act tools and `start_timeline` / `stop_timeline`, and the Playwright
  adapter's `recordTimeline`, with either tree. Each runs that same in-page
  recorder, injected only when a timeline is recorded, never into the default
  page bundle: over CDP that is `browser`'s `startPageTimeline` and its own
  `timeline-bundle`, which streams each run out of the page so a navigation
  keeps what came before. The extension is one exception: its content script
  is already on every page, and its live log runs the recorder, announcements
  only, whenever the panel observes a page (ADR-0002's one live-region rule).
  Storybook is the other: the preview is the user's own Storybook, not an
  audited page, and Storybook enters its `playing` phase as the play function
  starts (after `mount()`, for one that destructures it), too soon for a lazy
  load, so the preview bundles the recorder and attaches it only while a play
  function runs.
  It prints no
  producer header, since the ADR fixes the producer. Do not "unify" it onto the
  native tree either.

The normalization vocabulary lives in `core/src/native/` (`normalizeNativeAX`,
`ax-vocabulary.ts`) rather than in the package that does the CDP read, so a
native transport stays a thin adapter over shared vocabulary instead of growing
its own engine. Changing that vocabulary reaches every native transport at once.

**A new extension permission is a release decision, not a code change.** Every
permission added to `packages/extension/public/manifest.json` forces every
existing user to re-consent on the update that carries it, and raises the Chrome
Web Store review bar. Don't add one without an explicit product sign-off.

**The extension shows Chrome's tree, and no other.** Native mode
(`chrome.debugger`, reading Chromium's own accessibility tree over CDP) shipped
first as a dev-only dogfood build (#229), moved into the store build (#386),
became the default (#496), and since #572 is the side panel's only tree: the
extension's in-page tree is gone, with the setting that chose it and the
fallback to it. The content script still walks the page, but only for the TAB
view's tab stops and the key bar's Tab; while the A11Y view shows, each frame
sends just its skeleton (#569). The published manifest carries `activeTab`, `sidePanel`,
`webNavigation`, `debugger`, `tabs` and `storage`, all required:
`chrome.debugger` cannot be optional (Chrome enforces `kFlagCannotBeOptional`).
That re-consent was signed off for #386, and the decision is recorded in the
native-tree execution plan in Notion.

Where the gates actually are:

- **No setting.** Nothing reads `settings.nativeModeEnabled` any more: a
  `false` that 0.1.17 or earlier stored is ignored, and the service worker
  removes it when it starts (`forgetRetiredSettings()` in `native/setting.ts`),
  with the note's acknowledgment, so the note explains Chrome's bar again.
  `NativeDebuggerSession.attach()` checks no flag. Where Chrome refuses an
  attach, the panel says why (`explainUnavailable` in `native/capability.ts`);
  there is no in-page tree to fall back on. The last side panel's close
  detaches every tab still attached (`releaseDebugger()` in `native/index.ts`).
- **The senders.** `registerNativeMode()` accepts `NATIVE_*` messages only from
  the extension's own pages (`isExtensionPageSender`), never from a content
  script, and keeps `chrome.storage.local` at `TRUSTED_CONTEXTS`.
- **`__DOGFOOD__`.** A build-time constant that now gates only the dogfood
  extras: the `DogfoodPanel` diagnostics UI and the durable event log behind
  it. The store build dead-code-eliminates both and keeps no usage log. Don't
  reintroduce a build-time gate on `chrome.debugger` itself.

## Working in this repo

**Branch in a worktree under `.claude/worktrees/`, never in the main checkout.**
Concurrent sessions share one working tree and one HEAD — a `git checkout -b` in
place can move the branch out from under another agent mid-edit.

**Never `git stash`.** In a shared checkout it pockets someone else's uncommitted
work along with yours.

**Update a branch by rebasing onto `origin/main`** (force-push with lease), never
a merge commit. Regenerate a11y baselines fresh afterwards rather than carrying
the pre-rebase ones.

**Node 22.12.0 (Volta-pinned) and pnpm 9.15.0.** The root `engines` says
`>=22.12`, Vitest 5's floor; the published packages still say `>=20`, which no
CI job runs their tests on. The `verify` matrix runs 22.12 and the newest 22, and
a separate `packages-node24` job exercises the libraries on 24 — so a Node 24-only
failure can and does come from CI. Work on 22.12+; the docs build has worked on
22.22, but VitePress 1.6 can hit `ERR_REQUIRE_CYCLE_MODULE` on some 22.x/24.x
(see CONTRIBUTING), where Node 20 still builds it.
If a package fails to build in a worktree with implicit-`any` or dts errors in
code you never touched, its deps aren't materialized: run `pnpm install` **in the
worktree**.

Both git hooks are real gates, but neither is the full one: `pre-commit` runs
lint-staged, and `pre-push` runs `pnpm format:check` and `pnpm lint` — only the
build-free checks, because a longer hook outlasts the push's connection to the
remote and kills it with every check green (`.husky/pre-push` has the details).
So **the gate is yours to run: `pnpm verify` and `pnpm size-limit`, before you
push anything substantial.** A green push proves formatting and lint, nothing
more, and on a feature branch with no PR open yet nothing else has run either —
`test.yml` triggers on PRs to main and pushes to main, not on your branch.
Do not reach for `--no-verify` either — every time it has looked like the answer
here, the failure was real.

## What `pnpm verify` does not cover

`verify` is build → typecheck → format:check → lint → lint:typed → surface:check
→ test → test:scripts → website build → surface:check-built. What it leaves out
has bitten this repo more than once:

- **Every `test:e2e` suite.** Root `test` runs each package's `test`, not
  `test:e2e`. The CI `e2e` job separately runs `testing`, `mcp`, `cli`, and —
  both advisory — `browser` and `extension`. After any change to CLI output, a renderer, an MCP tool
  schema, or the injected page bundle, run the relevant suite by hand —
  otherwise CI's `e2e` job is where you find out.
- **Windows.** The `verify` matrix is ubuntu + macos only, so a Windows-fragile
  test (usually a tight timing bound) fails for you and passes CI. The hook will
  not show you this one — it runs no tests — so you meet it when you run `verify`
  yourself. Confirm it fails on `origin/main` too before concluding your change
  caused it, then fix the test rather than routing around the gate.
- **The website e2e / a11y baselines**, which have their own suite and their own
  regeneration gotchas (networkidle wait; commit new pages first so `lastUpdated`
  is right; a sidebar change moves every page's baseline).

## Private packages: `noExternal` and `dts.resolve` are one change

npm can never resolve an internal package, so a published package that uses one
must **bundle** it (`noExternal` in `tsup.config.ts`) and hold it as a
`devDependency` — a published `dependencies` entry breaks every install.

`noExternal` alone bundles the JS and leaves the types behind. The emitted
`.d.ts` keeps `from "@real-a11y-dev/<internal>"`, which is `TS2307` for a
consumer — or, under the usual `skipLibCheck: true`, **types silently degrading
to `any`**. The build does not fail. Add the package to `dts.resolve` as well,
which inlines the declaration text instead.

**The test is "does any emitted declaration _name_ it", not "do we re-export
it".** A structural reference is enough: `mcp`'s `renderAudit(findings: Finding[])`
emits `from "@real-a11y-dev/audit"` with no `export … from` statement anywhere.
Checking `index.ts` for re-exports, finding none, and skipping `dts.resolve` is
how an unresolvable specifier ships.

Verify by reading module **specifiers**, not type names — `dts.resolve` inlines
declaration text, so grepping for `SemanticNode` proves nothing either way:

```bash
pnpm build && grep -rlE "(from|import\(|reference types=) *[\"']@real-a11y-dev/(core|browser|audit|serialize|snapshot|validate|session-registry|semantic-navigator-ui)" packages/{cli,inspector,mcp,react,storybook-addon,testing}/dist --include="*.d.ts" --include="*.d.cts"
```

Expect no output. Any hit is a package whose `dts.resolve` is missing a name.
Both halves of that command have to move together whenever a package is
privatised — the pattern lists the internal packages, the directory list the
published ones, and a name left in the wrong half silently stops checking
anything. Two more things make it report false positives if you shortcut them:

- **Build first.** A `dist/` older than the `tsup.config.ts` that fixed it will
  keep reporting the bug you already fixed.
- **Only published packages are checked**, hence the explicit directory list
  rather than `packages/*/dist`. A private package's declarations may name
  another private package freely — nobody can install either one, so there is no
  reader to break. `snapshot` does exactly this today and is not a defect.

Related: **tsup externalizes only `dependencies`.** Moving a package to
`devDependencies` makes esbuild walk into it, which is how `core` was once
silently inlined into `cli` and `mcp`. Declare what you actually want inlined
rather than relying on where a dep happens to sit.

## `core` runs as more than one copy

Now that `core` is internal, every published package that uses it bundles its own
copy rather than importing a shared one — so **two or more copies of `core`
loaded at once is the normal case**, not an edge case. An app using `react` and
`testing` together has two.

Consequence: **module-scope state in `core` is a bug.** Two copies each get their
own, and anything keyed across them stops matching — a node id minted by one copy
resolves to nothing in another, so `dispatch()` returns having done nothing and
_nothing errors_.

So state that has to survive a package boundary goes through
`realmSingleton()` in `core/src/utils/realm-singleton.ts`, which hangs one store
off `globalThis` under `Symbol.for("@real-a11y-dev/core.realm-singletons.v1")` —
the same symbol for every copy of the code in the realm. The element ref map and
the node-id counter are the two that already use it.

Two things about that key are deliberate:

- **Realm, not process.** An iframe or a worker gets its own store, which matches
  the DOM it describes — `Element` identity doesn't cross those either.
- **The `v1` is a _shape_ tag, not a version.** Bump it when what's in the store
  changes shape, so copies that disagree fall back to one store each rather than
  corrupting a shared one. Never bump it per release: that would stop two betas
  in one app from sharing a map, which is the bug this exists to prevent.

New shared state in `core` goes in that registry. Reaching for module scope
instead compiles, passes its unit tests, and fails only across a bundle boundary.

## When a size-limit budget may go up

Raising a budget is sometimes right and sometimes a cover-up, and the symptom is
identical. The discriminator is one question: **did the same code get inlined
twice into one artifact?**

- **Legitimate:** something that was an external the consumer resolved separately
  is now bundled. Delivered bytes go _down_ overall even though the artifact
  grows — the consumer no longer downloads it as a second package.
- **A bug:** the same code landed twice in one bundle. An esbuild `define` is
  inlined at _every_ occurrence, which is how the inspector once shipped its
  stylesheet twice.

If a budget fails by more than your change plausibly weighs, look for duplication
before touching `.size-limit.json`.

## Changesets: the exceptions

CONTRIBUTING covers the normal flow. Two things it doesn't:

- **The extension takes no changeset** — it's in the `ignore` list in
  `.changeset/config.json`. It needs a `packages/extension/CHANGELOG.md`
  `## Unreleased` entry with a PR link instead. Being changesets-ignored means it
  is not _versioned_ automatically, not that it ships separately: npm and the
  extension go out in one release PR. Bump it by hand in **both**
  `packages/extension/package.json` and `packages/extension/public/manifest.json`
  (they must match), and do it **before `pnpm version-packages`**, not after.
  `version-packages` runs `surface:extract`, and `docs/surface.json` records the
  extension's version like any other package's — bump afterwards and the manifest
  is stale, so `surface:check` fails inside the release gate. Recovery is nasty
  because `changeset version` is not idempotent and a second run silently bumps
  an extra beta — which cost a recovery cycle on beta.13. The `release` skill's
  step 2 is the full version of this, including the surgical repair.
- **Release before privatizing a package.** In prerelease mode a changeset entry
  lands in the changelog of the packages it names; privatize first and that
  changelog stops being published, so the entry is silently lost.

## Risk, review, and what an agent may do

`pnpm pr:risk` grades the branch and CI applies it as a blocking check. It grades
blast radius, not correctness — a one-character typo in `publish.yml` is high.

- 🟢 **low** — an agent may merge it (`--squash`; `--auto` is unavailable here).
- 🟡 **medium** / 🔴 **high** — stop and hand it back.

In a GitHub stack, each layer is graded against its parent, but merging a layer
lands every unmerged PR below it — so the merge counts as the highest label among
them, and a 🟢 layer on a 🟡 one is not an agent's to merge.

**Run the passes the tier calls for** — `/code-review` on 🟡, plus
`/security-review` on 🔴. Both are agent-runnable; they look for different things
and neither substitutes for the other. `/code-review ultra`, the multi-agent
cloud review, is user-triggered and billed — an agent cannot launch it.

**On 🔴, applying `reviewed:deep` is yours, and it is the last thing you do.**
The `pr-risk` check stays red until the label is there, so leaving it off strands
the PR with a failing check nobody realises is theirs to clear. But the label
clears on every push, and a review round that prompted fixes no longer describes
the diff those fixes produced — so apply it only after the final push, never to a
diff that changed after you read it. Name the passes you ran in the PR body too;
the label records that a diff was reviewed, the body records how.

Open normal, non-draft PRs — no "don't merge yet" or WIP tags. Every PR
description needs a `## How to verify / test` section with copy-pasteable steps
and expected output. Public-surface changes update README and the website
markdown **in the same PR**; that's what keeps the docs from drifting.

Do not reference the improvement audit or its finding numbers in a PR title or
body — a bare `#N` mislinks to an unrelated PR. Describe the bug on its own terms.

## Agent skills

Configuration the `mattpocock-skills` engineering skills read. These files
describe existing conventions; they do not add process.

### Issue tracker

Tickets live in the **Tasks** database in Notion, reached with the `notion-*` MCP
tools — not in GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles are options on a `Triage` select property on the
Tasks data source. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `CONTEXT.md` (created lazily) plus the ADRs, which live
in **Notion** (Engineering → ADRs), not in `docs/adr/`. See
`docs/agents/domain.md`.

### Decision rubric

When an issue leaves more than one sound fix, choose with
`docs/agents/decision-rubric.md`: what the tools are for, the tiebreak order
(the spec, then Chromium, then truthful output, then the purpose test), what is
not up for decision, and the `## Decisions` record a PR carries. The triage and
issue-resolver routines both work from it.
