<!-- Thanks for contributing! A few quick notes before you hit Create:

1. If this is your first PR here, please skim CONTRIBUTING.md.
2. Small, focused PRs get reviewed faster than big ones.
3. If you're fixing a bug, a failing test that the fix makes pass is the gold standard.
4. If this PR is still a work-in-progress, please open it as a Draft PR.

Cutting a release or adding a package? There are tailored templates:
  gh pr create --template release.md
  gh pr create --template package.md -->

## Summary

<!-- One or two sentences describing what this PR does and why. -->

## Type of change

- [ ] Bug fix (non-breaking)
- [ ] New feature (non-breaking)
- [ ] Breaking change (API change, behavior change, dependency bump that affects consumers)
- [ ] Documentation / examples only
- [ ] Refactor / internal cleanup (no behavior change)
- [ ] CI / tooling / chore

## Packages touched

<!-- Check all that apply. An internal package ships inside its carriers — the
     list under "Changesets & release" says which. -->

- [ ] `@real-a11y-dev/core` (internal)
- [ ] `@real-a11y-dev/serialize` (internal)
- [ ] `@real-a11y-dev/audit` (internal)
- [ ] `@real-a11y-dev/snapshot` (internal)
- [ ] `@real-a11y-dev/browser` (internal)
- [ ] `@real-a11y-dev/session-registry` (internal)
- [ ] `@real-a11y-dev/validate` (internal)
- [ ] `@real-a11y-dev/semantic-navigator-ui` (internal)
- [ ] `@real-a11y-dev/inspector`
- [ ] `@real-a11y-dev/react`
- [ ] `@real-a11y-dev/testing`
- [ ] `@real-a11y-dev/storybook-addon`
- [ ] `@real-a11y-dev/cli`
- [ ] `@real-a11y-dev/mcp`
- [ ] Chrome extension
- [ ] Website / docs / examples

## Risk

<!-- `pnpm pr:risk` prints the tier and why. The `pr-risk` check computes the same
     answer (from main's copy of the rubric) and labels the PR, so this section is
     for what the rubric can't see: which review passes you ran, and anything you
     think it under- or over-graded.

     🟢 low     CI is the review; may be merged without a human once green
     🟡 medium  /code-review before pushing for review
     🔴 high    /code-review + /security-review, then the `reviewed:deep` label —
                the check stays red until it is there, and the label is dropped
                again automatically on every push

     To waive a rule that misfired, add the `risk-override` label AND a line here:
       risk-override: <reason>
       risk-override: <rule-id>[, <rule-id>] — <reason>
     The check reads that line back and fails without it. -->

- **Tier:** <!-- low | medium | high -->
- **Review passes run:** <!-- none (low) | /code-review | /code-review + /security-review -->
- [ ] Escalated or overrode the computed tier, because: <!-- leave unchecked if the rubric got it right -->

## How to verify

<!-- Concrete steps a reviewer can run on a fresh checkout of this branch: the
     commands to run and what they should see. (These double as your own test
     record — run them before opening.) For a bug fix, point at the regression
     test that fails without the change.

     Example:
       pnpm i && pnpm --filter @real-a11y-dev/cli build
       node packages/cli/dist/index.js audit https://example.com
         -> exits 1 and lists the unlabeled-button finding

     UI / docs: pnpm --filter @real-a11y-dev/website dev -> open the page ->
       confirm the change renders (check the console and dark mode too).

     IF A PERSON CAN SEE THE CHANGE, put the by-hand walkthrough FIRST — it is
     the part a reviewer cannot get from CI. Numbered steps from a clean start,
     and a before/after table saying what the old behaviour does at that same
     step. Write down what YOU saw running both sides; that table is the
     deliverable.

       pnpm i
       pnpm --filter "@real-a11y-dev/semantic-navigator-extension^..." build
       pnpm --filter @real-a11y-dev/semantic-navigator-extension build
       chrome://extensions -> Load unpacked -> packages/extension/dist
       open <fixture url> -> click X
         before: the panel jumps to the wrong row and the mode switches off
         after:  the row stays put, status bar reads "Failed: ..."

     (The `^...` build is not optional on a fresh checkout — the workspace deps
     resolve to dist/, so building the package alone fails.)

     To let them reproduce the "before", point at a throwaway worktree cut at
     your branch point:
       BEFORE=$(mktemp -d)
       git worktree add --detach "$BEFORE" "$(git merge-base origin/main HEAD)"
       HERE=$(pwd)
       cd "$BEFORE" && pnpm i     # then build and repeat the steps here
       cd "$HERE" && git worktree remove --force "$BEFORE"

     NOT `git checkout origin/main -- <files>`. It overwrites uncommitted work
     irrecoverably; naming a branch-new path makes it revert nothing at all
     while a directory pathspec reverts the edits but keeps your new files, so
     either way you can be looking at the AFTER and calling it the before; and
     it stages the revert, so a later `git commit -am` undoes your own fix.

     Prefer a fixture that already exists in the repo over one the reviewer
     must invent. This is IN ADDITION to the tests, not instead of them. -->

- [ ] The steps above run clean on a fresh checkout of this branch
- [ ] A by-hand before/after is included
- [ ] Not needed, because: <!-- e.g. internal refactor — nothing observable changed -->
- [ ] `pnpm verify` passes (build + typecheck + format:check + lint + lint:typed + surface:check + test + test:scripts + website build + surface:check-built — the gate CI runs it; the pre-push hook runs `pnpm format:check` and `pnpm lint` only, so run it yourself)
- [ ] Added / updated tests where appropriate

## Changesets & release

<!-- Skip only for docs / examples / CI-only PRs. -->

- [ ] Changeset added for every published-package change (`pnpm changeset`; confirm with `pnpm changeset:status`)
- [ ] Changed a **bundled** package? Release the change in every carrier that imports or runs the code you changed — **including one whose own output doesn't change**, whose changelog line then says so — so nothing ships a stale engine (confirm with `pnpm changeset:status`). Leave a carrier out only when it never imports or runs that code, and say which and why under _Notes for reviewers_. The extension takes a `packages/extension/CHANGELOG.md` `## Unreleased` entry instead of a changeset. Carriers — what each published package's tsup `noExternal` bundles, directly or through another internal package, plus the extension's dependencies, which Vite bundles whole (`scripts/carriers.test.mjs` fails when this line drifts from them):
      `core` → `cli`, `inspector`, `mcp`, `react`, `storybook-addon`, `testing`, the extension · `serialize` → `cli`, `mcp`, `storybook-addon`, `testing`, the extension · `audit`, `browser` → `cli`, `mcp`, `testing` · `semantic-navigator-ui` → `inspector`, `storybook-addon`, the extension · `session-registry`, `snapshot` → `cli`, `mcp` · `validate` → `testing`
- [ ] The internal packages — `audit`, `browser`, `core`, `semantic-navigator-ui`, `serialize`, `session-registry`, `snapshot`, `validate` — are not published. A changeset names the **carriers** that bundle them, never the packages themselves. Both wrong forms fail quietly in different ways: mixing a private package in with published ones makes `pnpm changeset:status` throw, and naming one _alone_ is accepted and then silently ignored, so the fix ships with no version bump and no changelog line anywhere a user reads

## Test scenarios

<!-- The Regression (pre-publish, `scenarios/regression/R*`) and Dogfood
     (post-publish, `scenarios/dogfood/D*`) suites live in the repo, so they
     diff alongside the code that breaks them: `pnpm surface:check` rejects a
     `covers:` path that isn't in `docs/surface.json`, and fails when a shipped
     command or MCP tool has no Active row at all. Notion now holds only the
     per-run `Result` / `Notes`; nothing there is authoritative about what a
     scenario says.

     What no check can see is whether a row still describes a *sensible* test.
     That part is editorial and rots the way docs do, so name the IDs. "None"
     is a fine answer; a blank is not, because a blank is indistinguishable
     from having forgotten.

     `pnpm surface:plan` prints this block ready to paste — IDs resolved from
     each row's `covers:`, version stamps filled in from your changesets. Format
     and rules: `scenarios/README.md` and `.claude/skills/pr/SKILL.md` §4b. -->

- **Added:** <!-- R23 — CLI act path -->
- **Updated:** <!-- R8 — tool list is now 20 -->
- **Deprecated:** <!-- R11 — compare_producers removed; validUntil: mcp ≤ 0.1.0-beta.2 -->
- [ ] None needed, because: <!-- e.g. internal refactor, no user-visible change -->

New scenarios carry `validFrom` **package-qualified** (`cli ≥ 0.1.0-beta.2`) —
packages version independently here, so a bare version number is ambiguous. A
deprecated row keeps its `covers:` and gains a matching `validUntil`.

## Linked issues

<!-- "Fixes #123" or "Related to #456" -->

## Notes for reviewers

<!-- Anything reviewers should pay extra attention to, or context that isn't obvious from the diff -->
