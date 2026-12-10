---
name: release
description: >-
  Cut and publish a release of the @real-a11y-dev npm packages, and/or the
  Chrome extension. Use whenever the user asks to release, publish, ship a new
  version, cut a beta, bump versions for release, or graduate to stable. Covers
  changeset versioning, the version-bump PR, and the tag-triggered CI publish +
  Chrome Web Store handoff. Publishing is public and irreversible — this skill
  prepares everything and stops for explicit sign-off before anything ships.
---

# Release

How to cut a release in this monorepo. Publishing runs in CI — you never
`npm publish` or `pnpm publish` from a laptop. Your job is to prepare a clean
version-bump PR, then (after it merges, and only with the user's explicit go)
push the tags that trigger the publish workflows.

## Mental model — read this first

- **Changesets pre-mode.** The repo is in changesets prerelease mode on the
  `beta` tag (`.changeset/pre.json` → `mode: "pre"`). Every `changeset version`
  bumps the `-beta.N` counter; the base `0.1.0` was fixed when pre-mode was
  entered, so a `minor` changeset on `0.1.0-beta.9` becomes `0.1.0-beta.10`, not
  `0.2.0`.
- **Consumed changesets stay on disk.** In pre-mode the `.md` files are NOT
  deleted after `changeset version` — they're recorded in `pre.json.changesets`
  and all collapse into the stable version at `changeset pre exit`. Seeing dozens
  of `.md` files that look "already released" is normal. Do not delete them.
- **Linked cohort** (versions move together): `core`, `serialize`,
  `semantic-navigator-ui`, `inspector`, `react`, `storybook-addon`, `testing`.
  `validate`, `mcp`, and `cli` version independently.
- **The Chrome extension is changesets-ignored** (`.changeset/config.json`
  `ignore`). Bump its version by hand, **before** `version-packages` — see
  step 2. It ships to the Chrome Web Store, never npm.
- **Internal deps are `workspace:*`.** pnpm rewrites them to the **exact**
  version at publish time, so a release is coherent by construction
  (e.g. `mcp@x` → `testing@<exact>`). Never hand-edit internal dep ranges.
- **`latest` is advanced automatically.** `publish.yml` publishes betas under
  `--tag beta` (which never moves `latest`), then runs
  `scripts/advance-latest.mjs` to point `latest` at each package's just-published
  version. It self-guards: no-op if the publish already went to `latest`, and
  no-op once out of pre-mode (so it can never regress a stable `latest` to a
  beta). **You do not move dist-tags by hand.**

## Choose the flavor

|             | Next beta                       | Graduate to stable                                |
| ----------- | ------------------------------- | ------------------------------------------------- |
| Command     | `pnpm version-packages`         | `changeset pre exit` then `pnpm version-packages` |
| Result      | `-beta.N` → `-beta.N+1`         | all accumulated changesets collapse into `0.1.0`  |
| dist-tag    | `beta` (auto-advances `latest`) | `latest` (own publish owns it)                    |
| Reversible? | mostly (it's a beta)            | no — a stable can't be un-published               |

If the user just says "release" and it's ambiguous, **ask** which one — it sets
the versions, the tag, and whether pre-mode ends.

## Steps

### 1. Fresh branch off `main`

```bash
git fetch origin main
git checkout -b release/<label> origin/main   # e.g. release/beta.10
```

Release from `main`, not from a feature branch — the bump must reflect exactly
what's merged.

### 2. Bump the extension — **before** versioning (only if shipping it)

The extension is changesets-ignored, so bump it manually in **both** files (they
must match; `prebuild` also syncs the manifest from package.json):

- `packages/extension/package.json` → new version
- `packages/extension/public/manifest.json` → same version

Chrome Web Store versions are plain `MAJOR.MINOR.PATCH` (no `-beta`).

**Do this before step 3, and don't let the order get tidied back.** It reads
like a footnote to the npm release, so it wants to sit after it — but
changesets-ignored is not the same as invisible to the tooling.
`version-packages` runs `surface:extract` immediately after `changeset version`,
and the manifest records **every** package's version, the extension's included:

```bash
node -e "for (const p of require('./docs/surface.json').packages) if (p.name.includes('extension')) console.log(p.name, p.version)"
# → @real-a11y-dev/semantic-navigator-extension 0.1.12
```

The number is whatever the last release set; that it is there **at all** is the
point. Bump after that extract and `docs/surface.json` keeps the old one.
`surface:check` re-extracts and compares byte for byte, so the release fails its
own gate in step 4 with `docs/surface.json is out of date` — a generic
stale-manifest message that says nothing about the extension.

**The obvious repair is the trap.** Re-running `pnpm version-packages` to refresh
the manifest runs `changeset version` a second time, and it is not idempotent:
you ship `beta.N+2` where you meant `beta.N+1`, with nothing to warn you. That
cost a recovery cycle on `beta.13`; `beta.14` went clean by bumping here first.
If you do land in it, re-run only the tail of the chain — the build is already
done, and these three are deterministic:

```bash
pnpm surface:extract && pnpm surface:snapshot && pnpm surface:apply
```

Not `surface:extract` alone, which is what the failure message suggests: it
clears the gate, but `docs/surface.released.json` is a frozen **copy** of the
manifest, so it would keep the pre-bump extension version in the one file whose
job is to record what this release shipped.

### 3. Version the packages

Extension bumped already (step 2), if this release ships it.

```bash
npx changeset status            # read-only preview of what will bump
# next beta:
pnpm version-packages
# OR graduate to stable:
# npx changeset pre exit && pnpm version-packages
```

**Use `pnpm version-packages`, not `npx changeset version`.** The script builds,
runs `changeset version`, re-extracts the surface manifest, freezes
`docs/surface.released.json`, rebuilds the managed doc regions from it, and
refreshes the lockfile — in that order, which is load-bearing (see CONTRIBUTING
→ _The released surface_). It takes a few minutes because of the build.

> **If it fails partway, do not just re-run it.** `changeset version` is not
> idempotent: a second run bumps again, and you would ship `beta.13` where you
> meant `beta.12` with nothing to warn you. The build runs first precisely so
> the flakiest step cannot leave you in that state — but if the failure lands
> after the bump, reset and start the step over:
>
> ```bash
> git checkout -- packages/ .changeset/ docs/ website/ pnpm-lock.yaml
> ```
>
> **That reset takes the step 2 extension bump with it** — both files live under
> `packages/` and nothing is committed until step 5. Redo the bump before
> re-running, or the re-run extracts the old extension version and you land in
> the stale-manifest failure step 2 exists to avoid.

Calling `changeset version` directly still produces a correct-_looking_ release
— it tags and publishes fine. What you get is a stale manifest (the version
bump is not reflected in `docs/surface.json`, so `pnpm verify` fails at step 4
with "docs/surface.json is out of date") and, if you fix that by hand without
snapshotting, a site that goes on documenting `main` as though it shipped.

Then **inspect before trusting it**:

- Every publishable `packages/*/package.json` version is what you expect.
- A package with no new changeset and no changed dependency **stays put** —
  that's correct; `pnpm publish -r` will skip it (it already exists on npm).
- The generated `CHANGELOG.md` entries read well (new packages get a fresh
  `CHANGELOG.md` — remember to `git add` it).
- `docs/surface.released.json` is in the diff. Its diff against the previous
  release is the list of capabilities becoming installable — worth reading as a
  release note in its own right.

### 4. Gates

```bash
pnpm verify              # build + typecheck + format:check + lint + lint:typed + surface:check + test + test:scripts + website build + surface:check-built
pnpm packaging:check     # publint + attw on every package — catches broken exports/types
```

Both must be green. `packaging:check` matters most when a package is publishing
for the first time.

### 5. Open the release PR

Stage precisely (avoid stray untracked files), commit with a conventional
message, push, and open the PR **using the release template**:

```bash
git add -A packages/ .changeset/ docs/ website/ pnpm-lock.yaml
git status                              # confirm nothing stray, nothing missing
git commit -m "chore(release): version packages for <label>"
git push -u origin release/<label>
gh pr create --base main --template release.md   # fill in the table + notes
```

**Scoped `-A`, not a bare path list and not `-u`.** `version-packages` writes
well beyond `packages/`: the bumped manifests and changelogs, `docs/surface.json`
(re-extracted — the versions changed), the managed doc regions rebuilt from it,
`docs/surface.released.json`, and `pnpm-lock.yaml`. It also creates files that
do not exist in `HEAD` yet — `docs/surface.released.json` on the first release,
and a fresh `CHANGELOG.md` any time a package is versioned for the first time
(see the note above). `-A` catches new files; `-u` would silently skip both.
Naming the directories is what keeps it from sweeping up a stray untracked file
elsewhere in the tree, which is what the "stage precisely" caution is about.

`git status` before committing is not ceremony: it is the only step that catches
a file this list does not name.

The template (`.github/PULL_REQUEST_TEMPLATE/release.md`) has the checklist:
version-bumps table, changesets consumed, mechanical notes, `verify` +
`packaging:check` boxes, and the after-merge tags. Fill it in — don't replace it
with a freeform body.

### 6. Publish — merging the PR is the sign-off

Publishing is **public and irreversible**, and **merging the release PR starts
it**. `release-tag.yml` fires on any merged `release/*` PR: from the merge commit
it creates one tag per publishable package (`@real-a11y-dev/core@0.1.0-beta.10`,
matching the changesets convention) for every version not already tagged, then
dispatches `publish.yml` against that commit — plus `extension-v<version>` →
`extension-release.yml` when the extension version changed. So get the user's
explicit "go" **before merging**, not after; there is no second gate behind it.

**Before asking for that go, check any trusted publisher that hasn't published
yet**: one added since the last release, one re-created, or every one at once if
`publish.yml` was renamed. npm expires a trusted publisher that doesn't publish
within 2 days of being created. Its npmjs.com settings then say **Status:
Expired**, its Edit button is disabled, and the release's Publish step stops at
`ENEEDAUTH` on that package. beta.26 met exactly this: the publishers added when
publishing moved to trusted publishing (#777, merged 2026-12-04) had all expired
by the release on 2026-12-09, and its first publish run uploaded nothing. Delete
each expired one, add it again with the fields in `publish.yml`'s header, and
merge within 2 days.

The dist-tag is derived from the version, not chosen: `0.1.0-beta.N` publishes
under `beta` (then `advance-latest.mjs` moves `latest`), a plain `0.1.0` under
`latest`. Nothing to pass, nothing to remember.

A release that bumps only some packages (versions do drift — `cli`/`mcp` at
`beta.0` while the core cohort is at `beta.10`) just tags those; there is no
"which package anchors this" tag to invent. The one manual step the automation
will **not** do is touch the Chrome Web Store — `extension-release.yml` only
builds the zip and drafts the GitHub Release.

Both workflows stay runnable by hand from the Actions tab, so a merge that didn't
publish (automation bypassed, or you're recovering a failed run) is always
recoverable. To re-run **Publish to npm** from the Actions tab, set **Use
workflow from** to one of the release's package tags (e.g.
`@real-a11y-dev/core@<version>`) — the tag points at the release commit, so both
the published tree and the npm provenance attestation resolve to it. (The
automation dispatches at that tag for exactly this reason; picking `main` instead
would publish its current tip, which by recovery time may include later commits.)
Or push the break-glass aggregate tag:

```bash
# break-glass only — the automation uses per-package tags, not this:
git tag v0.1.0-beta.N && git push origin v0.1.0-beta.N
```

Then the **only** manual step: download the zip from the draft release and
upload it to the Chrome Web Store — see `docs/maintainers/publishing.md`. Publish
the draft GitHub Release once the CWS submission is in.

## Verify the publish

- The publish workflow run is green — check the **Publish** step and the
  **Advance latest dist-tag** step. The latter prints `+latest: <pkg>@<version>`
  for each move (or `warn ... already set`); that is npm's own write
  confirmation and is the source of truth.
- Confirm the tags from the registry. **`npm view` / `npm dist-tag ls` lag** —
  they read the full packument, which is CDN-cached ~5–10 min, so right after a
  publish they show the OLD `latest`. Don't trust them immediately, and don't
  "re-fix" `latest` because of a stale read. For a fresh answer hit the dedicated
  dist-tags endpoint:

  ```bash
  curl -s "https://registry.npmjs.org/-/package/@real-a11y-dev%2F<pkg>/dist-tags"
  # → {"latest":"0.1.0-beta.N","beta":"0.1.0-beta.N"}
  ```

## Gotchas

- **A publish that "skips" packages is fine** — `pnpm publish -r` skips versions
  already on npm (unchanged packages). Not an error.
- **Private packages never publish** — `pnpm publish -r` skips `private: true`
  (the extension), so it can't leak to npm.
- **Don't hand-move `latest`.** If it looks wrong (e.g. pointing at a stray
  preview build), a normal beta publish fixes it via `advance-latest.mjs` — a
  re-run of the publish is the fix, not `npm dist-tag`.
- **Publishing holds no token.** `publish.yml` authenticates with npm trusted
  publishing (OIDC). Each package's settings on npmjs.com bind it to
  `publish.yml` and must allow both `npm publish` and `npm dist-tag`; the
  workflow's header has the exact fields. `ENEEDAUTH` ("requires you to be
  logged in") in **Publish**, or an auth error in **Advance latest dist-tag**,
  means that package's binding doesn't match or has expired (step 6): fix it on
  npmjs.com and re-run the failed jobs, with no new commit. An expired one
  can't be edited: delete it, add it again, and re-run within 2 days, before
  the new one expires too.
- **A new public package needs its name reserved by hand.** Trusted publishing
  can't create a package: its binding lives in the package's own npmjs.com
  settings, which don't exist yet. The publish job stops before publishing
  anything when a public package isn't on npm (**Check every package is already
  on npm**, after the `verify` job). From an empty directory, publish a stub
  `package.json` holding only the package's `name` and a version like
  `0.0.0-placeholder` (`npm publish --access public --tag placeholder`, with
  2FA), then deprecate that one version:
  `npm deprecate <name>@0.0.0-placeholder "Placeholder, not a release"` (a bare
  `<name>` deprecates every version it has). Add its trusted publisher and
  re-run the failed jobs **within 2 days**, before the new publisher expires,
  so the real first version is CI's build, with provenance. Until then the
  stub is `latest` (npm gives a package's first version `latest` whatever
  `--tag` says), and the re-run moves it to the real version. Don't
  publish the real version by hand: `npm publish` from the workspace leaves
  `workspace:*` in its manifest, which no consumer can install, and the re-run
  would then skip it as already published.
- **`--frozen-lockfile` in CI** means the committed `pnpm-lock.yaml` must match.
  `workspace:*` bumps usually don't touch it, but if `pnpm install --lockfile-only`
  changed it, commit that too.
- **Stable graduation is a one-way door** for the version — confirm the user
  really means `changeset pre exit`, not just another beta.
