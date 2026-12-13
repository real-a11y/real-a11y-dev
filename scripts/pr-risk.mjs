// What a pull request here is risking — computed from its diff, not judged.
//
//   node scripts/pr-risk.mjs                        the tier + why, as text
//   node scripts/pr-risk.mjs --format markdown      the PR comment body
//   node scripts/pr-risk.mjs --format json          for a workflow to read
//   node scripts/pr-risk.mjs --gate --reviewed      exit 1 if high risk is unreviewed
//
// Three tiers, and the tier decides two things: how deep the review goes
// (`.claude/skills/pr/SKILL.md` §3a) and whether an agent may merge the PR
// itself instead of leaving it for a human (§9b).
//
// IN CI THIS RUNS FROM THE BASE BRANCH, not from the pull request — see the
// header of `.github/workflows/pr-risk.yml`. A rubric a PR can edit is a rubric
// that PR can switch off, and `--repo` exists for exactly that separation.
//
// It fails CLOSED. Anything it needs and cannot read is an error, never an empty
// answer: an empty diff matches no rule, grades low, and exits 0.
//
// It is a rubric rather than a score on purpose. A number invites tuning until
// the thing you wanted to catch falls under the threshold; a named reason —
// "this touches publish.yml, which can mint npm's publish token" — either applies or
// doesn't, and a reviewer can argue with it. Every rule below cites the concrete
// damage it is guarding against, and a rule nobody can justify that way should
// be deleted rather than down-weighted.
//
// **It classifies blast radius, not correctness.** A one-character typo in
// `publish.yml` is high; a 2,000-line docs rewrite is low. Nothing here reads
// the diff for whether the change is any *good* — that is the review's job, and
// the tier only decides how much review to spend.
//
// Node core and `git` only, no `node_modules` — same constraint as
// `surface plan`, for the same reason: the CI job that runs this skips the
// install, and a top-level import of anything installed would make it fail with
// ERR_MODULE_NOT_FOUND on precisely the run that matters.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * The repository being graded — NOT necessarily where this file lives.
 *
 * The CI gate deliberately runs the BASE branch's copy of this script out of
 * `$RUNNER_TEMP`, because a rubric checked out from the pull request is a rubric
 * the pull request can rewrite. Deriving the root from `import.meta.url` would
 * then resolve to the temp directory and every git call would run against the
 * wrong tree — so the root is an argument, and only falls back to this file's
 * own location for the ordinary `pnpm pr:risk` case.
 */
let repoRoot = resolve(fileURLToPath(import.meta.url), "../..");

/** Bare enough to be obvious in CI logs; the detail is in the failure body. */
function die(lines) {
  console.error(`\n${lines.join("\n")}\n`);
  process.exit(1);
}

async function git(args) {
  const { stdout } = await run("git", args, {
    cwd: repoRoot,
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

/**
 * Run git, and DIE if it fails. This is the default for anything whose absence
 * would change the verdict.
 *
 * The version this replaced returned a benign fallback everywhere, which made
 * the required gate fail **open**: a `git diff` that errored for any reason
 * produced an empty file list, an empty file list matches no rule, no rule means
 * 🟢 low, and low exits 0 — silently, with the report cheerfully stating "0
 * files changed". A control that reports "nothing to see here" when it cannot
 * see is worse than no control, because the green check is evidence to whoever
 * reads it.
 *
 * `gitOr` still exists below for the two reads where an empty answer is a real,
 * expected answer rather than a failure.
 */
async function gitOrDie(args, what) {
  try {
    return await git(args);
  } catch (error) {
    die([
      `Can't read ${what} from git — refusing to grade this diff.`,
      ``,
      `  git ${args.join(" ")}`,
      `  ${error.shortMessage ?? error.message}`,
      ``,
      `  This exits non-zero on purpose. The alternative is reporting an empty`,
      `  diff, which is indistinguishable from a clean PR and would pass the gate.`,
    ]);
  }
}

/**
 * Run git, tolerate failure.
 *
 * Only for reads where "it didn't work" and "there is nothing there" are the
 * same answer and neither can hide a risk — `git show <base>:<path>` for a file
 * that legitimately did not exist at the base, which means "new", not "broken".
 */
async function gitOr(args, fallback) {
  try {
    return await git(args);
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

/**
 * Path-safe `git diff`.
 *
 * Three git defaults each quietly defeat every `^`-anchored rule in the rubric,
 * and all three are ordinary things to hit rather than exotic ones:
 *
 * - **rename detection** (on by default since 2.9) reports only a renamed file's
 *   NEW path, so `git mv .github/workflows/publish.yml docs/publish.yml` grades
 *   🟢 low while the identical change as `rm` + add grades 🔴 high;
 * - **core.quotePath** wraps any non-ASCII path in literal double quotes, so the
 *   leading `"` breaks the anchor — `packages/core/src/José.ts` grades low where
 *   `Jose.ts` grades medium;
 * - **newline-separated output** is ambiguous for paths containing newlines.
 *
 * `-z` + `core.quotePath=false` + `--no-renames` closes all three, which is why
 * they travel together here instead of being applied per call site.
 */
function diffArgs(extra) {
  return ["-c", "core.quotePath=false", "diff", "--no-renames", "-z", ...extra];
}

/** NUL-separated git output → array. */
const splitZ = (out) => out.split("\0").filter(Boolean);

/**
 * The rubric's own source and its tests — see the `excludeSelf` rule flag. The
 * tests are here because they must write the names a rule hunts into fixture
 * code to prove the rule fires, so they match for the same reason this file
 * does. Nothing is lost: `scripts/` grades 🔴 high on its own.
 */
const SELF_PATHS = new Set(["scripts/pr-risk.mjs", "scripts/pr-risk.test.mjs"]);

/**
 * The file types a code-reading rule scans — see `touchedCode` below.
 *
 * Every extension `TEST_FILE` accepts has to be here. Without `mts`, `cts`,
 * `cjs` and `jsx`, a `.skip` added to `x.test.mts` graded 🟢 low because no
 * rule could read it, while the identical line in `x.test.ts` graded 🟡.
 */
const CODE_EXTENSIONS = [
  "ts",
  "tsx",
  "mts",
  "cts",
  "mjs",
  "cjs",
  "js",
  "jsx",
  "yml",
  "yaml",
];

/**
 * The path a `diff --git` section is about, or `undefined` if the header is in
 * a shape this doesn't know.
 *
 * `core.quotePath=false` stops git quoting non-ASCII, but a `"`, `\`, tab or
 * newline in a path still gets the C-quoted form — `"a/x\"y.ts" "b/x\"y.ts"`.
 * Refusing that shape would make one oddly named file stop every future run
 * on the PR, with no label that clears it.
 */
function headerPath(section) {
  const plain = section.match(/^a\/(.*?) b\//);
  if (plain) return plain[1];
  const quoted = section.match(/^"a\/((?:[^"\\]|\\.)*)" "b\//);
  if (!quoted) return undefined;
  const escapes = {
    a: "\x07",
    b: "\b",
    f: "\f",
    n: "\n",
    r: "\r",
    t: "\t",
    v: "\v",
  };
  return quoted[1].replace(/\\([0-7]{3}|.)/g, (_, c) =>
    /^[0-7]{3}$/.test(c)
      ? String.fromCharCode(parseInt(c, 8))
      : (escapes[c] ?? c),
  );
}

/**
 * What a code-reading rule scans in one file's `-U0` diff: every changed line,
 * plus — for a hunk that sits inside a declaration — that declaration's line.
 *
 * The second half is what lets a rule see an edit INSIDE a gate. Git's hunk
 * header carries the nearest column-0 line above the hunk (its default
 * funcname for any path `.gitattributes` gives no diff driver), which for
 * indented code is the enclosing `const X = new Set([` or `function x(`. A PR
 * that widens an allowlist by one string literal has no changed line naming
 * the allowlist — the header is the only place its name appears.
 *
 * "Nearest column-0 line above" is not always an enclosing one, though: a new
 * top-level block appended after a gate, an edit to the docblock of whatever
 * follows it, or a change in an import list is reported under the declaration
 * that precedes it. So the header counts only when the hunk's first non-blank
 * changed line is indented by a tab or at least two spaces — i.e. the change
 * starts inside a body or a literal. One space is a top-level JSDoc line
 * (` * …`), not a body.
 *
 * Git cuts the header at 80 characters, so a name that sits late on a long
 * declaration line is lost. Every gate named below comes first on its line.
 *
 * Lines before the first `@@` are the file header. A content line is anything
 * after it, which is why a removed `--i;` (rendered `---i;`) is not mistaken
 * for one.
 */
function scannable(section) {
  const out = [];
  let hunk = null;
  const flush = () => {
    if (!hunk) return;
    const first = hunk.lines.find((l) => l.slice(1).trim());
    if (first && /^[+-](\t| {2})/.test(first)) out.push(hunk.header);
    out.push(...hunk.lines);
  };
  for (const line of section.split("\n")) {
    if (line.startsWith("@@")) {
      flush();
      hunk = { header: line.replace(/^@@[^@]*@@ ?/, ""), lines: [] };
    } else if (hunk && (line.startsWith("+") || line.startsWith("-"))) {
      hunk.lines.push(line);
    }
  }
  flush();
  return out.join("\n");
}

/**
 * Everything the rules are allowed to look at, gathered once.
 *
 * Deliberately a flat bag of already-answered questions rather than a handle a
 * rule can run more git against: a rule that shells out is a rule whose cost
 * depends on how many other rules ran first, and the ordering then matters for
 * reasons that have nothing to do with risk.
 */
async function collectFacts(base) {
  if (
    !(await gitOr(["rev-parse", "--verify", "--quiet", `${base}^{commit}`]))
  ) {
    die([
      `Can't resolve \`${base}\`.`,
      ``,
      `  In CI this usually means the checkout's refspec never created the`,
      `  remote-tracking ref. Fetch it explicitly:`,
      ``,
      `    git fetch --no-tags origin +refs/heads/<branch>:refs/remotes/origin/<branch>`,
      ``,
      `  Locally: git fetch origin, or pass --base <ref>.`,
    ]);
  }

  // The merge base, so the answer is what THIS branch did rather than
  // everything that has landed on main since it forked. Without it, a branch
  // that is merely behind reads as high risk because main's own release commits
  // show up in its diff — the exact PRs this is supposed to wave through.
  const mergeBase = (await gitOr(["merge-base", base, "HEAD"], "")).trim();
  if (!mergeBase) {
    die([
      `\`${base}\` and HEAD have no common ancestor.`,
      ``,
      `  A shallow clone is the usual cause — this needs enough history to find`,
      `  the merge base (actions/checkout with fetch-depth: 0).`,
    ]);
  }

  // Two-dot against the merge base — i.e. compared to the WORKING TREE, not to
  // HEAD. In CI those are the same thing, so the answer there is unchanged; the
  // difference is local, where the author runs this before committing and a
  // HEAD-only diff would report an empty PR. Untracked files are added
  // separately because `git diff` cannot see them, and a brand-new workflow file
  // is exactly the kind of thing this must not miss on its first run.
  //
  // The manifest rules below read the working tree too. Mixing the two scopes is
  // what this replaced: `files` came from HEAD while `rootPackageKeys` came from
  // disk, so an uncommitted change reported "0 files changed" and a high tier in
  // the same breath.
  //
  // `--name-status` rather than `--name-only`, so the same read also says which
  // paths this branch DELETED — `files` alone can't tell a deletion from an
  // edit, and a deleted test is coverage that stopped running. Under
  // `diffArgs`'s `--no-renames` on purpose: a test moved somewhere its runner
  // no longer collects is a deletion as far as coverage goes, and rename
  // detection would report it as a harmless move. It also keeps every entry a
  // `<status>\0<path>` pair, with no two-path rename rows to misread.
  const status = splitZ(
    await gitOrDie(
      diffArgs(["--name-status", mergeBase]),
      "the list of changed files",
    ),
  );
  if (status.length % 2) {
    die([
      `Can't pair \`git diff --name-status\` output — refusing to grade this diff.`,
      ``,
      `  ${JSON.stringify(status.slice(0, 6))}`,
    ]);
  }
  const tracked = [];
  const deleted = [];
  for (let i = 0; i < status.length; i += 2) {
    tracked.push(status[i + 1]);
    if (status[i] === "D") deleted.push(status[i + 1]);
  }
  const untracked = splitZ(
    await gitOrDie(
      [
        "-c",
        "core.quotePath=false",
        "ls-files",
        "--others",
        "-z",
        "--exclude-standard",
      ],
      "the list of untracked files",
    ),
  );
  const files = [...new Set([...tracked, ...untracked])];

  // `--numstat` cannot see untracked files, so counting only it made the header
  // contradict itself — a new uncommitted 800-line workflow reported
  // "1 files, 0 lines". The tier was right and the number was a lie, which is
  // exactly what the commit "stop the risk report counting its own output"
  // exists to prevent. So untracked files are counted by reading them.
  const numstat = splitZ(
    await gitOrDie(diffArgs(["--numstat", mergeBase]), "the diff line counts"),
  );
  let lines = numstat.reduce((n, row) => {
    const [added, removed] = row.split("\t");
    // Binary files report `-`; they contribute files but not lines.
    return n + (Number(added) || 0) + (Number(removed) || 0);
  }, 0);
  const untrackedText = new Map();
  for (const file of untracked) {
    try {
      const text = await readFile(resolve(repoRoot, file), "utf8");
      lines += text.length ? text.split("\n").length : 0;
      untrackedText.set(file, text);
    } catch {
      // Unreadable or binary — it still counts as a file, just not as lines.
    }
  }

  // Only the file types that can carry a secret or a redaction boundary. Scoped
  // this narrowly because the alternative — the whole diff — is unbounded on a
  // PR that regenerates a snapshot fixture, and the rule reading it cares about
  // code, not data.
  //
  // BOTH sides, not just additions. Scanning `+` lines alone meant that
  // *removing* a `redactUrl()` call — the single most direct way to reintroduce
  // the leak the rule exists for — graded LOWER than adding one. `-U0` keeps
  // this bounded to changed lines.
  //
  // The output format is pinned, not left to whoever runs this. The parse below
  // needs `a/` `b/` prefixes, a bare `diff --git` at column 0 and one hunk per
  // change, and `diff.mnemonicPrefix` (`c/` `w/`), `diff.noprefix`,
  // `color.diff=always`, `diff.external` and `diff.interHunkContext` each break
  // one of those. Every one of them used to leave the code scan empty — both
  // redaction rules silently off on that machine while CI, which has no such
  // config, disagreed.
  //
  // `--text` for the same reason, from the other direction: a `-diff`
  // attribute or one NUL byte turns a file's diff into "Binary files differ",
  // which hides every line of it. Those are the two ways a PR itself could
  // take a gate out of this scan, so neither gets a say. The cost is a real
  // binary with a code extension diffing as text, which is bounded by
  // `maxBuffer` and dies loudly past it rather than grading anything.
  const codeDiff = await gitOrDie(
    [
      "-c",
      "core.quotePath=false",
      "diff",
      "--text",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      "--inter-hunk-context=0",
      "--no-renames",
      "-U0",
      mergeBase,
      "--",
      ...CODE_EXTENSIONS.map((ext) => `*.${ext}`),
    ],
    "the code diff",
  );

  // Kept per-file so a rule can say where it matched, and can opt out of
  // scanning the rubric's own source (see `excludeSelf`). Splitting on the
  // `diff --git` header is safe here because `--no-renames` means the two
  // sides always match, and a content line always starts with `+`, `-`, ` `
  // or `\`.
  const sections = codeDiff.split(/^diff --git /m).filter(Boolean);
  const touchedCode = [];
  // Each file's hunk ranges, which `scannable` drops: see `baseLine`.
  const hunks = new Map();
  for (const section of sections) {
    const path = headerPath(section);
    // Fails CLOSED. A section this can't attribute is a diff format this parse
    // doesn't understand, and skipping it is the empty-scan failure above.
    if (!path) {
      die([
        `Can't read a file path out of the code diff — refusing to grade this diff.`,
        ``,
        `  ${JSON.stringify(section.slice(0, 120))}`,
        ``,
        `  The git call above pins its output format; something it doesn't pin`,
        `  has changed it. Skipping the section would switch the redaction rules`,
        `  off for this file without saying so.`,
      ]);
    }
    touchedCode.push([path, scannable(section)]);
    hunks.set(path, hunkRanges(section));
  }
  // `git diff` cannot see an untracked file, so a new gate written before
  // `git add` would grade lower here than in CI. Every line of it is new.
  // (So is any stray untracked copy lying in the checkout — local only, since
  // CI's is clean, and such a path already grades as unrecognised.)
  for (const [path, text] of untrackedText) {
    if (!CODE_EXTENSIONS.some((ext) => path.endsWith(`.${ext}`))) continue;
    touchedCode.push([path, text.replace(/^/gm, "+")]);
  }

  return {
    base,
    mergeBase,
    files,
    deleted,
    lines,
    touchedCode,
    touchedCodeExcludingSelf: touchedCode.filter(
      ([path]) => !SELF_PATHS.has(path),
    ),
    changesets: await readChangesets(files),
    rootPackageKeys: await changedRootPackageKeys(mergeBase),
    packageManifests: await changedPackageManifests(mergeBase, files),
    surfaceRemovals: await surfaceRemovals(mergeBase, files),
    suppressionGrowth: await suppressionGrowth(mergeBase, files),
    fileLengthGrowth: await fileLengthGrowth(mergeBase, files),
    // Not this file's own: it names the directives in order to look for them.
    budgetDirectiveGrowth: await budgetDirectiveGrowth(
      mergeBase,
      touchedCode.filter(([path]) => !SELF_PATHS.has(path)),
      hunks,
    ),
  };
}

/**
 * The bump levels this branch's pending changesets declare.
 *
 * Read straight off disk rather than through `@changesets/read`, to hold the
 * no-`node_modules` line. The format that matters here is two `---` fences
 * around `"pkg": bump` lines, which is stable and trivially parsed; anything
 * more exotic is a changeset this rule declines to have an opinion about rather
 * than one it guesses at.
 */
async function readChangesets(files) {
  // THIS BRANCH's changesets — intersected with the diff, not read off disk.
  //
  // Reading the whole directory meant one pending `major` anywhere in
  // `.changeset/` marked EVERY pull request in the repo 🔴 high, citing a file
  // the PR never touched. Latent only because the repo currently holds 132
  // pending entries at 0 major; the first `major` to land would have failed a
  // required check on every docs typo for the rest of the beta, leaving
  // `risk-override` as the only way through — and an override applied to
  // everything stops meaning anything on the PR where it matters.
  //
  // Every neighbouring fact was already scoped this way, and the docstring
  // above already claimed it. It is also ~400 fewer reads per workflow event.
  const entries = files.filter(
    (f) => /^\.changeset\/[^/]+\.md$/.test(f) && !/\/readme\.md$/i.test(f),
  );

  const out = [];
  for (const path of entries) {
    const name = path.slice(".changeset/".length);
    let text;
    try {
      text = await readFile(resolve(repoRoot, path), "utf8");
    } catch {
      // Deleted by this branch — nothing left to declare.
      continue;
    }
    const fence = text.split(/^---\s*$/m);
    if (fence.length < 3) continue;
    for (const line of fence[1].split("\n")) {
      const m = line.match(
        /^\s*["']?(@?[^"':]+)["']?\s*:\s*(major|minor|patch)/,
      );
      if (m) out.push({ file: name, package: m[1].trim(), bump: m[2] });
    }
  }
  return out;
}

/**
 * Which top-level keys of the ROOT package.json this branch changed.
 *
 * The root manifest is edited constantly — a new script, a bumped devDependency
 * — and treating every touch as high risk would put most chores in the tier
 * that can never auto-merge, which is how a rubric stops being read. So the
 * rule below asks which keys moved, and only the ones that change what gets
 * built, published, or run count.
 */
async function changedRootPackageKeys(mergeBase) {
  const before = await gitOr(["show", `${mergeBase}:package.json`], null);
  if (before === null) return [];
  let a, b;
  try {
    a = JSON.parse(before);
    b = JSON.parse(await readFile(resolve(repoRoot, "package.json"), "utf8"));
  } catch {
    // Unparseable on either side is itself worth a human — say so by naming the
    // whole file rather than silently reporting "nothing changed".
    return ["<unparseable>"];
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/**
 * Publish-shaping keys — what a consumer can observe after `npm install`.
 *
 * `scripts` is here because a published package's `postinstall` runs arbitrary
 * code on **every consumer's machine at install time**. The root manifest's
 * `scripts` was already graded high for defining what `pnpm verify` runs in this
 * repo; a package's is strictly the larger radius and was graded by nothing —
 * adding a `postinstall` to `packages/cli` came out 🟢 low, "an agent may merge
 * it".
 *
 * `dependencies` and `peerDependencies` are deliberately NOT here. They made
 * every weekly grouped Dependabot PR 🔴 high — ten `packages/<pkg>/package.json` at
 * a time, three of them `private` and never published — from a bot author that
 * cannot label itself, so the repo's most frequent PR stalled every week on a
 * hand-applied `reviewed:deep`. That is the habituation this file's header warns
 * about. A dependency change still reaches 🟡 medium through the `dependencies`
 * rule on `pnpm-lock.yaml`, which is where a version change becomes real, and
 * that now matches what SKILL.md's medium row has always said.
 */
const PACKAGING_KEYS = [
  "name",
  "version",
  "private",
  "main",
  "module",
  "types",
  "typesVersions",
  "exports",
  "files",
  "bin",
  "scripts",
  "publishConfig",
  "engines",
  "sideEffects",
];

/**
 * Per-package manifests whose PUBLISHING shape moved.
 *
 * Same idea as the root, different key set: a devDependency bump inside
 * `packages/cli` changes nothing a consumer can observe, while `exports` or
 * `files` decides whether an import resolves at all for everyone who installs it.
 *
 * The rest of the workspace — `examples/*` and `website` — publishes nothing,
 * but its `scripts` still EXECUTE in the release jobs: `pnpm install` runs every
 * workspace project's install lifecycle, and root `build` is `pnpm -r` with an
 * exclusion list, so an example nobody excluded has its `build` run too. Both
 * happen in `publish.yml`'s job holding npm's Trusted Publisher token, and
 * both directories grade 🟢 low, so a `postinstall` added to an example was
 * agent-mergeable code with publish rights. Only `scripts` counts there: no
 * other key of a private, unpublished manifest reaches anyone.
 */
async function changedPackageManifests(mergeBase, files) {
  const touched = files.filter((f) =>
    /^((packages|examples)\/[^/]+|website)\/package\.json$/.test(f),
  );
  const out = [];
  for (const file of touched) {
    const before = await gitOr(["show", `${mergeBase}:${file}`], null);
    let a = {};
    let b = {};
    try {
      if (before !== null) a = JSON.parse(before);
      b = JSON.parse(await readFile(resolve(repoRoot, file), "utf8"));
    } catch {
      out.push({ file, keys: ["<unparseable>"] });
      continue;
    }
    const watched = file.startsWith("packages/") ? PACKAGING_KEYS : ["scripts"];
    const keys = watched.filter(
      (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]),
    );
    if (keys.length) out.push({ file, keys });
  }
  return out;
}

/**
 * Public surface present at the merge base and gone on HEAD.
 *
 * A removal is the one surface movement that breaks somebody who has already
 * shipped against it, which is why it is graded apart from an addition.
 * `surface:check` guarantees the committed manifest is current on any PR that
 * passes CI, so this can be read straight out of git rather than rebuilt.
 *
 * **The comparison is delegated to `scripts/surface/plan/diff.mjs`, not
 * reimplemented here.** The hand-rolled version this replaced flattened only
 * top-level names, so the removals people actually ship — a CLI flag, an MCP
 * tool parameter, an exit code — were invisible: `pnpm surface:plan` reported
 * `[removed] cli.commands.audit.flags.--chrome-path` while `pnpm pr:risk` graded
 * the same diff 🟡 medium and exited 0, skipping the §4b deprecation obligation
 * this rule exists to trigger. Two differs also drifted on their own key format,
 * and the local one emitted the literal string `"undefined"` for a missing
 * subpath — a phantom removal, i.e. a false 🔴.
 *
 * `diff.mjs` has zero imports, so it stays inside this file's node-core-only
 * constraint; `surface/index.mjs` imports it statically for that same reason.
 */
async function surfaceRemovals(mergeBase, files) {
  if (!files.includes("docs/surface.json")) return [];

  const before = await gitOr(["show", `${mergeBase}:docs/surface.json`], null);
  // Absent at the base is the honest "everything is new" case, not a failure.
  if (before === null) return [];

  // Fails CLOSED, both sides. The version this replaced caught every parse
  // error and returned `[]`, which meant DESTROYING the manifest graded LOWER
  // (medium, exit 0) than removing a single export from it (high, exit 1) — and
  // the base side counts, so the author needn't even touch the file.
  // `changedRootPackageKeys` already got this right and says why: unparseable on
  // either side is itself worth a human.
  let a, b;
  try {
    a = JSON.parse(before);
  } catch {
    return ["docs/surface.json at the merge base isn't valid JSON"];
  }
  try {
    b = JSON.parse(
      await readFile(resolve(repoRoot, "docs/surface.json"), "utf8"),
    );
  } catch {
    return ["docs/surface.json on this branch is missing or isn't valid JSON"];
  }

  let diffManifests;
  try {
    ({ diffManifests } = await import("./surface/plan/diff.mjs"));
  } catch (error) {
    // Also fails closed. In CI this file runs from a copy of the base branch's
    // `scripts/` tree, so a missing sibling means the workflow's extraction step
    // stopped matching this file's imports — which must be loud, not silent.
    die([
      `Can't load the surface differ — refusing to grade this diff.`,
      ``,
      `  ${error.message}`,
      ``,
      `  In CI, \`.github/workflows/pr-risk.yml\` extracts the base branch's whole`,
      `  \`scripts/\` tree so this import resolves. If you added an import here,`,
      `  make sure that step still covers it.`,
    ]);
  }

  return diffManifests(a, b)
    .filter((c) => c.kind === "removed")
    .map((c) => c.path);
}

/**
 * Lint suppressions this branch adds or raises in `eslint-suppressions.json`.
 *
 * The file grandfathers the size and complexity violations that existed when
 * those budgets were switched on: `{ "<file>": { "<rule>": { "count": n } } }`,
 * and ESLint stays quiet about a file while its violations of a rule number no
 * more than `n`. So the direction of a change is everything. A count that went
 * down, or an entry that went away, is code that got simpler — `pnpm lint`
 * insists on that prune, and it is nothing to review. A count that went up, or
 * an entry that appeared, is a budget raised for one file, and the diff passes
 * every check by construction, because this file is what tells the check not
 * to report.
 *
 * Per file and per rule, because that is what ESLint enforces: moving
 * complexity from one file to another is growth in the second. A renamed file
 * reads the same way, as a new entry, which costs a review rather than hiding
 * one.
 *
 * Fails CLOSED like `surfaceRemovals`: unparseable on either side, or a count
 * that isn't a number, is evidence. Deleting the file outright is not growth —
 * every violation it held is then reported again.
 */
const suppressionGrowth = (mergeBase, files) =>
  budgetFileGrowth(
    mergeBase,
    files,
    "eslint-suppressions.json",
    (json) => json,
  );

/**
 * File-length ceilings this branch adds or raises in
 * `eslint-file-lengths.json`.
 *
 * The same ratchet for the one budget a count can't hold, since `max-lines`
 * reports a file once however long it is: `{ "<file>": <lines> }`, each file
 * held to the length it had when the budget was switched on. Read as counts of
 * a `max-lines` rule, so a ceiling lowered or dropped is the prune `pnpm lint`
 * demands and one raised or added is a budget raised, exactly as above.
 */
const fileLengthGrowth = (mergeBase, files) =>
  budgetFileGrowth(mergeBase, files, "eslint-file-lengths.json", (json) =>
    Object.fromEntries(
      Object.entries(json ?? {}).map(([file, lines]) => [
        file,
        { "max-lines": { count: lines } },
      ]),
    ),
  );

/**
 * What `suppressionGrowth` and `fileLengthGrowth` share: `path` at the merge
 * base and on the branch, each read through `asCounts` into the suppressions'
 * own shape, and every count that grew.
 */
async function budgetFileGrowth(mergeBase, files, path, asCounts) {
  if (!files.includes(path)) return [];

  let after;
  try {
    after = await readFile(resolve(repoRoot, path), "utf8");
  } catch {
    return [];
  }
  const before = await gitOr(["show", `${mergeBase}:${path}`], null);

  let a = {};
  let b;
  if (before !== null) {
    try {
      a = JSON.parse(before);
    } catch {
      return [`${path} at the merge base isn't valid JSON`];
    }
  }
  try {
    b = JSON.parse(after);
  } catch {
    return [`${path} on this branch isn't valid JSON`];
  }

  return grownSuppressions(asCounts(a), asCounts(b)).map(
    ({ file, rule, was, count }) =>
      `${path} → ${file}: ${rule} ${was} → ${count}`,
  );
}

/** Every file × rule whose count in `after` exceeds the one in `before`. */
function grownSuppressions(before, after) {
  const out = [];
  for (const [file, rules] of Object.entries(after ?? {})) {
    for (const [rule, entry] of Object.entries(rules ?? {})) {
      const count = entry?.count;
      const was = before?.[file]?.[rule]?.count ?? 0;
      // `!(count <= was)` rather than `count > was`, so a count that isn't a
      // number reads as growth instead of slipping past both comparisons.
      if (!(count <= was)) out.push({ file, rule, was, count });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The rubric
// ---------------------------------------------------------------------------

const any = (files, re) => files.filter((f) => re.test(f));

/** A file a test runner collects, wherever it sits. */
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** A test-only directory inside a package's `src`, at any depth. */
const SRC_TEST_DIR =
  /^packages\/[^/]+\/src\/(?:.*\/)?__(tests|fixtures|snapshots)__\//;

/**
 * Test code and test data, which no published artifact can contain.
 *
 * That is a fact about the build, checked rather than assumed: every published
 * package ships `files: ["dist"]` (plus a LICENSE and storybook-addon's two
 * root shims), every tsup and vite config names its entry points explicitly
 * rather than globbing `src/`, and `npm pack --dry-run` of all six lists no
 * test-shaped path. What would break it is a source file importing one — a
 * `__fixtures__` JSON is the plausible case — and `eslint.config.mjs` refuses
 * that import, so the fact is a lint gate rather than something somebody once
 * checked.
 *
 * The `changeset` job in `test.yml` excludes the same set from "published
 * source" with its own grep, and has to stay in step: a path graded low here
 * but counted there is a PR an agent may merge that CI won't let merge.
 *
 * Shipping by being RUN is the other half. Test code executes in the release
 * workflows, and `publish.yml`'s publish job can mint npm's Trusted Publisher
 * token — so both release workflows run their tests in a `verify` job that
 * holds no credential, and build what they release in a separate job, from
 * source, without the pnpm cache test runs on `main` write to. A release job
 * that runs a test, or restores that cache, makes this function's premise
 * false.
 */
const isTestShaped = (f) => TEST_FILE.test(f) || SRC_TEST_DIR.test(f);

/**
 * A file some runner here COLLECTS — wider than `TEST_FILE` by Jest's default
 * `testMatch`, which takes anything under a `__tests__/` directory, anywhere.
 * `examples/testing-jest` runs under root `pnpm test`, so a test there needs
 * no `.test.` in its name to be one. Fixtures are data, not tests, and stay
 * out: deleting one breaks the test that reads it, loudly.
 */
const isTestCode = (f) => TEST_FILE.test(f) || /(^|\/)__tests__\//.test(f);

/**
 * The ways to stop a test running without failing anything: `it.skip`,
 * `describe.only`, `test.describe.fixme`, `it.skipIf(…)`, Playwright's
 * `test.fail()`, the in-body `ctx.skip()` and its destructured `skip()`, the
 * jasmine-style `xit(`, and Vitest's options object — `it("x", { skip: true },
 * fn)`, which names no runner method at all.
 *
 * Any `.skip(` counts, not just a runner context's. That over-reads an
 * iterator's `.skip(2)`, and the trade is deliberate: a false 🟡 costs one
 * human look, while a miss is a switched-off test an agent merges unseen —
 * and tests here call no other `.skip` today. The options keys are held
 * tighter, because `only` is real data here (`{ only: "findings" }` in the CLI
 * diff tests): `only`/`todo`/`fails` count with a literal `true`, `skip` with
 * anything but `false` — `skip: process.platform === "win32"` is the shape.
 *
 * Nothing for `it.each(cases).skip(…)`: `each` returns a plain function, so
 * that throws at collection and fails CI by itself. The parameterized forms
 * that work, `it.skip.each` and `describe.only.each`, match the first branch.
 */
const TEST_DISABLER =
  /(?<![\w$.])(?:(?:it|test|describe|suite|bench)(?:\.\w+)*\.(?:skip|only|todo|fails?|fixme|skipIf|runIf)\b|(?:[\w$]+\.)*skip\s*\(|x(?:it|test|describe)\s*\(|skip\s*:(?!\s*false\b)|(?:only|todo|fails)\s*:\s*true\b)/g;

/**
 * One evidence line per file, `<path> → hit, hit`, for each file whose text
 * `re` matches — `hit` picks the part of a match worth printing. `re` must be
 * global. Shared so every code-reading rule cites a file the same way, which
 * `cited()` relies on.
 */
function hitsPerFile(code, re, hit) {
  const out = [];
  for (const [path, text] of code) {
    const hits = new Set([...text.matchAll(re)].map(hit));
    if (hits.size) out.push(`${path} → ${[...hits].join(", ")}`);
  }
  return out;
}

/**
 * Which test files gained a disabler. ADDED lines only: a `-` line carrying
 * `.skip` is a test being switched back on.
 */
const addedTestDisablers = (code) =>
  hitsPerFile(
    code
      .filter(([path]) => isTestCode(path))
      .map(([path, text]) => [
        path,
        text
          .split("\n")
          .filter((l) => l.startsWith("+"))
          .join("\n"),
      ]),
    TEST_DISABLER,
    (m) => m[0].replace(/\s*\($/, "").replace(/^(\w+)\s*:.*$/, "{ $1 }"),
  );

/**
 * An ESLint comment directive: `eslint-disable`, `-next-line`, `-line`,
 * `eslint-enable`, or an inline `/* eslint complexity: … *\/` config. Group 1
 * or 3 is the keyword (absent for a config comment), group 2 or 4 the rest of
 * the comment. A block comment runs to its `*\/`, across lines, because ESLint
 * reads a rule list that continues onto the next one. `eslint-env` doesn't
 * match: what follows `eslint` must be one of those keywords or whitespace.
 */
const ESLINT_DIRECTIVE =
  /\/\*\s*eslint(-disable(?:-next-line|-line)?|-enable)?(?![\w-])([\s\S]*?)\*\/|\/\/\s*eslint(-disable(?:-next-line|-line)?|-enable)?(?![\w-])([^\n]*)/g;

/**
 * The size and complexity budgets `eslint-suppressions.json` ratchets, and the
 * file length `eslint-file-lengths.json` does. `max-lines-per-function` comes
 * first, since `max-lines` is the start of it.
 */
const BUDGET_RULE =
  /(?<![\w/-])(complexity|max-depth|max-params|max-lines-per-function|max-lines|max-nested-callbacks)(?![\w-])/g;

/**
 * Which budgets one directive switches off. Its rule list stops at `--`, after
 * which comes the stated reason, so a reason that merely mentions "complexity"
 * is not read as a rule. A disable with no rule list at all switches off every
 * rule, budgets included.
 */
function budgetsSwitchedOff(keyword, body) {
  const list = body.split("--")[0];
  if (keyword && !list.replace(/[\s,]/g, "")) return ["(every rule)"];
  return [...list.matchAll(BUDGET_RULE)].map(([rule]) => rule);
}

/**
 * What the budget layer in `eslint.config.mjs` exempts — its `ignores`, kept
 * in step by hand. A directive there lifts no budget, because none applies.
 */
const BUDGET_EXEMPT =
  /\.(test|spec)\.|(^|\/)(e2e|__tests__|__fixtures__)\/|^website\/tests\//;

/** A changed line that could touch a budget directive, opener or rule list. */
const MAY_TOUCH_DIRECTIVE =
  /eslint|complexity|max-depth|max-params|max-lines|max-nested-callbacks/;

/** The 1-based line `index` falls on in `text`. */
const lineOf = (text, index) => text.slice(0, index).split("\n").length;

/**
 * The line a directive's reach starts on: its own for `-disable-line`,
 * otherwise the first non-blank one after the comment. A config comment
 * configures the whole file wherever it sits, so it has none.
 */
function reachLine(text, m, keyword) {
  if (!keyword) return null;
  if (keyword === "-disable-line") return lineOf(text, m.index);
  const end = m.index + m[0].length;
  const next = text.slice(end).search(/\S/);
  return lineOf(text, next < 0 ? text.length : end + next);
}

/** Each line of `text`, trimmed, by 1-based line number; past the end, "". */
function lineTexts(text) {
  const lines = text.split("\n");
  return (line) => lines[line - 1]?.trim() ?? "";
}

/**
 * Each hunk of one file's `-U0` diff, as `[oldStart, oldCount, newStart,
 * newCount]`. A count git leaves out is 1.
 */
const hunkRanges = (section) =>
  [...section.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map(
    (m) => [Number(m[1]), Number(m[2] ?? 1), Number(m[3]), Number(m[4] ?? 1)],
  );

/**
 * Where a branch line sits at the merge base, through the file's `hunks`:
 * `{ at }`, the base line an unchanged one is, or `{ hunk }`, the hunk that
 * added it. A hunk that adds nothing sits after its `newStart`, which is why
 * the first line after it is one on.
 */
function baseLine(hunks, line) {
  let shift = 0;
  for (const hunk of hunks) {
    const [, oldCount, newStart, newCount] = hunk;
    const start = newCount ? newStart : newStart + 1;
    if (line < start) break;
    if (line < start + newCount) return { hunk };
    shift += oldCount - newCount;
  }
  return { at: line + shift };
}

/** The trimmed base lines one hunk removes. */
const removedBy = ([oldStart, oldCount], atBase) =>
  Array.from({ length: oldCount }, (_, i) => atBase(oldStart + i));

/** The trimmed branch lines every one of the file's `hunks` adds. */
const addedBy = (hunks, here) =>
  hunks.flatMap(([, , newStart, newCount]) =>
    Array.from({ length: newCount }, (_, i) => here(newStart + i)),
  );

/** Whether one of the file's `hunks` removes base line `line`. */
const removes = (hunks, line) =>
  hunks.some(
    ([oldStart, oldCount]) => line >= oldStart && line < oldStart + oldCount,
  );

/**
 * How alike two lines are: the characters they share at the start plus those
 * they share at the end, none counted twice.
 */
function likeness(a, b) {
  const most = Math.min(a.length, b.length);
  let head = 0;
  while (head < most && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < most - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  return head + tail;
}

/** The one line of `pool` most like `line`, or `undefined` on a tie or none. */
function closest(line, pool) {
  let best;
  let score = -1;
  let tied = false;
  for (const other of pool) {
    const s = likeness(line, other);
    if (s === score) tied = true;
    if (s > score) [best, score, tied] = [other, s, false];
  }
  return tied ? undefined : best;
}

/**
 * The base line an added one is an edit of, or `null` if it is new code.
 *
 * It is the line of `pool` it is most like. The caller asks first of the
 * lines its own hunk removed, the code that sat where it sits now: a line
 * inserted where nothing was removed takes over no line, however like one
 * deleted elsewhere it is, and two identical lines edited apart are told apart
 * by where they were. Failing that, of the lines a merge-base directive
 * covered that the diff removed, for a directive that moved along with the
 * code it covers and had that code edited on the way.
 *
 * Then both ways across the whole file, `changed` holding every line the diff
 * removed and every one it added. No other added line may be more like that
 * base line than this one is: a line moved elsewhere is most like its own
 * copy, so whatever took its place is new, and of two edited functions that
 * traded places, each is most like the other's old self. No other removed
 * line may be more like this one: that is where it came from. A copy as like
 * it doesn't count against it, as when two identical lines get the same edit.
 * And the two must share at least half their text.
 */
function editOf(line, pool, { removed, added }) {
  const was = closest(line, pool);
  if (was === undefined) return null;
  const mine = likeness(was, line);
  if (added.some((other) => likeness(was, other) > mine)) return null;
  if (removed.some((other) => likeness(line, other) > mine)) return null;
  return 2 * mine >= Math.max(line.length, was.length) ? was : null;
}

/**
 * Every budget directive in `text`, one entry per rule it names, keyed by what
 * it does and where its reach starts: `<keyword> <rule> @ <anchor>`, the
 * anchor being what `anchorOf` reads off `line`, the line the reach starts
 * on. The keyword is empty for a config comment, which reaches the whole file
 * and so has no line.
 */
function budgetDirectives(text, anchorOf) {
  const keys = [];
  for (const m of text.matchAll(ESLINT_DIRECTIVE)) {
    const keyword = m[1] ?? m[3] ?? "";
    const line = reachLine(text, m, keyword);
    const anchor = line === null ? "(file)" : anchorOf(line);
    for (const rule of budgetsSwitchedOff(keyword, m[2] ?? m[4] ?? "")) {
      keys.push({ keyword, rule, line, key: `${keyword} ${rule} @ ${anchor}` });
    }
  }
  return keys;
}

/**
 * How to read a branch line's anchor, given the file's `hunks` and the merge
 * base's directives: the merge base's text for an unchanged line, or for an
 * added one `editOf` finds is an edit of a base line, and the branch's own
 * otherwise.
 */
function branchAnchors(hunks, atBase, here, before) {
  const changed = {
    removed: hunks.flatMap((hunk) => removedBy(hunk, atBase)),
    added: addedBy(hunks, here),
  };
  const covered = new Set(before.map(({ line }) => line));
  const leftBehind = [...covered]
    .filter((line) => line !== null && removes(hunks, line))
    .map(atBase);
  return (line) => {
    const { at, hunk } = baseLine(hunks, line);
    if (!hunk) return atBase(at);
    const now = here(line);
    return (
      editOf(now, removedBy(hunk, atBase), changed) ??
      editOf(now, leftBehind, changed) ??
      now
    );
  };
}

/** How many of `entries` carry each key. */
const tally = (entries) => {
  const counts = new Map();
  for (const { key } of entries) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
};

/**
 * Budgets a touched file's `eslint` directives lift on this branch.
 *
 * The whole file at the merge base and on the branch, not the changed lines.
 * A directive is a comment, and a `-U0` diff shows only the lines that changed:
 * an edit to one line of a multi-line `/* eslint-disable … *\/` or
 * `/* eslint-enable … *\/` leaves the rest of it out of the diff. Each
 * directive is keyed by its keyword, rule, and the text of the line its reach
 * starts on, so the comparison sees reach as well as count:
 *
 *   - a disable or config comment whose key is new lifts its rule. That covers
 *     one added, one with a rule added to its list, one moved onto other
 *     code, and a `-next-line` one widened to the rest of the file;
 *   - an `eslint-enable` whose key is gone lifts its rule too: the region it
 *     closed now runs on.
 *
 * That text is the merge base's wherever the line has a merge-base
 * counterpart: an unchanged line, or an added one that `editOf` finds is an
 * edit of a removed one. So renaming the function under an unchanged
 * `-next-line`, alone or with the lines below it, leaves its key alone, as
 * does moving the directive along with that function, while code inserted
 * under a directive, or left under it by a deletion, a move or a swap, is
 * other text and a new key. Text rather than a line number,
 * because git may show an `eslint-enable` moved down past a line as that line
 * moved up instead, leaving the enable's own line unchanged.
 *
 * The other two directions, a disable gone or an enable added, only narrow an
 * exemption and lift nothing. A directive whose key changed reads as one gone
 * and one added, so an edit that narrows a disable still grades as lifting;
 * telling those apart is the reviewer's job, and budget directives are rare
 * enough that the false 🔴 costs little. A base version git can't show reads
 * as empty, failing toward 🔴.
 *
 * A file's merge-base version is read only when the branch's holds a budget
 * directive or a changed line mentions `eslint` or a budget rule, so a large
 * diff costs few extra git calls. Code edited under a directive mentions
 * neither, which is why the branch's directives count; a directive only the
 * merge base has was taken out by a changed line that names it. A file the
 * budget layer exempts is skipped, since no budget applies there.
 */
async function budgetDirectiveGrowth(mergeBase, touchedCode, hunks) {
  const out = [];
  for (const [path, diff] of touchedCode) {
    if (BUDGET_EXEMPT.test(path)) continue;
    const text = await readFile(resolve(repoRoot, path), "utf8").catch(
      () => "",
    );
    const holdsOne = budgetDirectives(text, () => "").length > 0;
    if (!holdsOne && !MAY_TOUCH_DIRECTIVE.test(diff)) continue;
    const baseText = await gitOr(["show", `${mergeBase}:${path}`], "");
    const atBase = lineTexts(baseText);
    const here = lineTexts(text);
    const fileHunks = hunks.get(path) ?? [];
    const before = budgetDirectives(baseText, atBase);
    const after = budgetDirectives(
      text,
      branchAnchors(fileHunks, atBase, here, before),
    );
    const rules = new Set([
      ...outnumbered(after, before, (k) => k !== "-enable"),
      ...outnumbered(before, after, (k) => k === "-enable"),
    ]);
    if (rules.size)
      out.push(`${path} → eslint-disable ${[...rules].join(", ")}`);
  }
  return out;
}

/**
 * Rules of the `entries` whose keyword `pick` accepts and whose key `others`
 * holds fewer of.
 */
function outnumbered(entries, others, pick) {
  const theirs = tally(others);
  const ours = tally(entries);
  return entries
    .filter(
      ({ keyword, key }) =>
        pick(keyword) && ours.get(key) > (theirs.get(key) ?? 0),
    )
    .map(({ rule }) => rule);
}

/**
 * Which of `names` (a regex alternation) the touched code reaches, one evidence
 * line per file: `<path> → name, name`.
 *
 * The boundary is `(?<![A-Za-z0-9])` on the left and nothing on the right.
 * Neither `\b` nor the pair this replaced, `(?<![A-Za-z0-9_])…(?![A-Za-z0-9])`,
 * lets a name be extended, and extending a name is how this repo spells the
 * next helper: `redactUrlsIn` (the bulk form of `redactUrl`, on every error
 * message `mcp` and the CLI daemon print), `storageStatePath`,
 * `MY_NPM_TOKEN`, `NATIVE_REDACTED_VALUE`, `isSensitiveFieldAttributes`. The
 * old comment here claimed those were caught; none of them was. The left side
 * still refuses a letter or digit, so `xredactUrl` is not `redactUrl`.
 */
function touchedNames(code, names) {
  const re = new RegExp(`(?<![A-Za-z0-9])(${names})`, "g");
  return hitsPerFile(code, re, (m) => m[1]);
}

/**
 * The named gates that enforce R1 — which of a user's field values a tree, or
 * an act report, may carry. As of ADR-0001 that is none from a
 * sensitive field (`type="password"`, the credential and payment
 * `autocomplete` tokens), none at all under the `redactInput` strict mode,
 * and never the text an act step typed.
 *
 * Names, not paths: the gates live in four packages, and the files that hold
 * them are mostly about something else. A PR that adds a gate adds its name
 * here; a PR that renames one grades high on the old name's `-` lines, which
 * is the moment to move this list with it.
 */
const FIELD_VALUE_GATES = [
  // The native producer, `browser/src/native-tree.ts`: what a node may carry.
  "DOM_ATTR_ALLOWLIST",
  "allowlistAttributes",
  "DETAIL_PROPS",
  // Core's shared native normalizer (`core/src/native/ax-normalize.ts`), which
  // every native transport inherits: a node that `carriesValue` never lends
  // its text to a name, and the field roles in `NATIVE_AX_AUTHOR_NAMED_ROLES`
  // never take a name from the text inside them — a typed value either way.
  // This replaced the browser's own `redactedName` backstop (#418), which is
  // why that name is not here. `carriesAXValue` is the name rule's own test of
  // the same thing (`value-regions.ts`): two functions, both gates.
  "carriesValue",
  "carriesAXValue",
  "NATIVE_AX_AUTHOR_NAMED_ROLES",
  // Core's rule for a sensitive field's value in OTHER nodes' names
  // (`core/src/native/value-regions.ts`), shared by both native transports:
  // the entry point, which fields count (`givesValueAway` — an empty one
  // withholds nothing), and the two kinds of field a transport counts without
  // an in-page verdict — Chromium's password mask, and a value nothing
  // classified.
  "withholdSensitiveFieldNames",
  "givesValueAway",
  "isNativePasswordMask",
  "holdsUnclassifiedValue",
  // The DOM producer, `core/src/extraction/dom-extractor.ts`: the attributes a
  // node copies verbatim, where the live `.value` is read — and the definition
  // of "sensitive" the extension imports rather than restates.
  "KEY_ATTRIBUTES",
  "getKeyAttributes",
  "isSensitiveField",
  "SENSITIVE_AUTOCOMPLETE_TOKENS",
  "REDACTED_VALUE",
  // The DOM producer's flat tree, which every one of its text walks reads: a
  // `<textarea>` renders no children, so none of them finds its markup
  // default — which, for a sensitive field, is the secret itself.
  "isTextarea",
  // Both producers finish a value through `finishAnnouncedValue`, which is
  // where a sensitive field's text becomes `[redacted]`.
  "finishAnnouncedValue",
  // The native producer's sensitivity classification (ADR-0001): which values
  // a sensitive field withholds — its own, one inside or around it — and
  // which names built from them go with it. `holdsContent` decides that an
  // empty field withholds nothing, and `leavesOut` which labels around a field
  // skip its own value (`typedIn`, what is typed in it), so loosening either
  // withholds less. `labelLending` decides which controls lend a value
  // through their `<label>`s (`labelsRead`, and `domLabels` for a hidden
  // one), so loosening it withholds less too.
  "fieldSensitivity",
  "valueRegions",
  "withholdRegionNames",
  "withoutChoiceMarkup",
  "holdsContent|leavesOut|typedIn|labelLending|labelsRead|domLabels",
  // The strict mode (`redactInput`): every value and all rich-text editor
  // content withheld. The switch itself — its option, the CLI flag and config
  // key, the MCP server's env var — then the gates it turns on in the native
  // producer, and in the DOM producer (`core/src/extraction/strict-mode.ts`):
  // which text a name withholds as typed, which attributes, states and text
  // previews a strict node never records, when a live tree re-reads all of it,
  // and where a strict tree's findings say they are (`audit`). One alternation
  // per group: the list is joined with `|`.
  "redactInput|REAL_A11Y_REDACT_INPUT",
  "strictValueRoots|nodesInsideEditable|redactEditableContent|withoutEditableContent",
  // With them, which embedded control values reach a DOM name (AccName 2C),
  // and which of those strict mode keeps as page state.
  "holdsTypedText|nameText|insideEditor|inChoiceField|holdsEnteredValue|hasAXText|embeddedControlText|EMBEDDED_VALUE_ROLES|PAGE_STATE_VALUE_ROLES",
  "withholdsState|withholdStates|withheldAttributes|textPreviews|forcesFullExtraction|STRICT_DOM_ADAPTER",
  // A sensitive field's choice, which says what it holds: a choice state
  // (`isChoiceState`: `selected`, a choice item's `checked`, `pressed`,
  // `current`) in the popup it controls, owns, points `aria-activedescendant`
  // into or sits in a combobox with, and the names and descriptions that read
  // that popup. The
  // DOM producer (`core/src/extraction/choice-withholding.ts`, which
  // `withholdsState` and `withholdsLentValue` ask), the rule both native
  // transports share (`core/src/native/sensitive-popup.ts`,
  // `sensitive-names.ts`), with what the transports' document walks add where
  // Chromium drops a relation (`dom-choice-targets.ts`), and the live
  // refresh's triggers for it (`core/src/observation/live-tree-attrs.ts`).
  "inSensitiveChoice|lendsSensitiveChoice|isSensitiveChoiceHost|holdsSensitiveField|pageMayHoldSensitiveField|controlledBySensitiveField|indexSensitiveRelations|choiceContainerOf|searchAbove|readsSensitivePopup|withholdPopupDescription|holdsChoice|isChosen|withholdsLentValue|POPUP_CHOICE_ROLES|sensitivePopupRoots|fieldRelationRoots|sensitiveChoiceRoots|sensitiveChoiceReach|sensitiveChoiceHosts|popupChoiceRegions|withholdPopupChoiceNames|FIELD_RELATIONS|movesSensitiveChoice|bringsSensitivePopup|hasPopupRelation|domChoiceTargets|choiceTarget|activeContainers|insideSensitiveField|namesCombobox|pageScopes|RelationReach|withheldSuppliedAttrs|elementsWithId|addHostTargets|choiceContainerIn|seePage|idSearchRoot|closedRoots|safeDocumentElement|withReadIndexes|isChoiceState|CHOICE_ITEM_ROLES|marksChoice|CHOICE_AX_STATES|CHOICE_ATTRS|readKeyAttributes|withholdsChecked|REQUIRED_CHOICE_STATES|domChoiceReads|marksChosen|choiceWithheld|nativeStateMoved|movedNativeStates|choiceContainersOf|CHECKED_ROLES|WithheldStates|bringsActiveDescendant|choiceFacet|withheldChoiceStates|withholdsChoiceItem|isSensitiveChoiceItem|asStop|STOP_ATTRIBUTES|tabRowTarget",
  // The extension's native path, which reads a live value and redacts it in
  // the page (`extension/src/native/native-core.ts`) for the roles in its
  // `VALUE_BEARING_ROLES`.
  "pageReadValue",
  "VALUE_BEARING_ROLES",
  // What it keeps from that verdict: no value inside a sensitive field
  // (`withholdInsideSensitive`), nor in what it controls
  // (`controlledRegion`), and the fail-closed flag a consumer reads
  // (`fieldValueWithheld`). The option picker marks no current option for a
  // withheld select (`pickerCurrentOption`), and the feedback after a choice
  // names the field rather than the option (`describeSelection`), in both
  // producers' panels, and so does selecting an option row straight from the
  // native tree (`selectFeedback`). The edit box a typable native row opens
  // masks what is typed into a withheld field, empty or not (`masksRetype`).
  "withholdInsideSensitive|controlledRegion|dropChoiceStates|carriesChoiceState",
  "fieldValueWithheld",
  // Which fields the extension hands that name rule: `nameWithholdingRoots`,
  // and the fields outside the tree it reads because a name points at them —
  // the targets (`referencedOutsideTree`), which of them may hide one
  // (`hidesUnreadNode`), and the fields inside each (`fieldsWithin`).
  "nameWithholdingRoots",
  "referencedOutsideTree",
  "hidesUnreadNode",
  "fieldsWithin",
  // What a withheld field withholds above it, where the in-page read can't
  // see: a closed shadow root, what a `<slot>` shows, what `aria-owns` moves
  // in. Every candidate a withheld field sits in is withheld
  // (`withholdAboveWithheld`): up Chromium's tree from the fields
  // `withheldFields` gathers (core's `valueRegions`, by the climb every value
  // rule there rides, `nativeAncestry`), among them what stands in for a
  // field with no node of its own (core's `fieldStandIns`), but never a part
  // of a field's own internals (core's `opensFieldInternals`, over
  // `FIELD_HOSTS`), and every element the document has one in
  // (`holdsSensitive`, from `fieldInternals`'s walk, by the markup
  // `isSensitiveMarkup` reads on the tags in `FIELD_TAGS`).
  "withholdAboveWithheld",
  "withheldFields",
  "nativeAncestry",
  "fieldStandIns",
  "opensFieldInternals",
  "FIELD_HOSTS",
  "fieldInternals",
  "holdsSensitive",
  "isSensitiveMarkup",
  "FIELD_TAGS",
  "pickerCurrentOption",
  "describeSelection",
  "selectFeedback",
  "masksRetype",
  // The text reads that must skip a control's child text, which for a
  // `<textarea>` is its markup default — the secret itself, for a sensitive
  // field: core's `pageText` (the live-region line the extension sends the
  // panel, an editor's field state, `testing`'s timeline announcements) and
  // core's field-text walk (an editor's value).
  // Both ask `ignoresChildText`, which reads `CONTROL_TEXT_TAGS`.
  "pageText",
  "ignoresChildText",
  "CONTROL_TEXT_TAGS",
  // The in-page tree's edit box: the field state the content script reads for
  // it withholds a sensitive field's value, and an editor's that holds one,
  // and says so (`computeFieldState`); the box hides what is typed into every
  // such field, empty or not, and cancels an untouched Enter rather than type
  // "" over the value it couldn't show (`domTextInputState`).
  "computeFieldState",
  "domTextInputState",
  // The act path: `pageType` in `browser` and its in-page mirror in the
  // extension return a marker, never the value; the CLI masks a `type` step.
  "pageType",
  "redactStepText",
  "‹hidden›",
].join("|");

/**
 * Ordered high → medium. Every rule names the damage it guards, because a rule
 * that can't name one is a rule that will eventually be argued away.
 *
 * `match` returns the evidence (an array of strings) or a falsy value. The
 * evidence is printed, so it has to be the thing a reader would go look at.
 */
const RULES = [
  {
    id: "ci-workflows",
    tier: "high",
    title: "CI or Actions machinery",
    why: "`publish.yml` can mint npm's publish token and pushes to the registry; `release-tag.yml` cuts tags. A wrong line here publishes, deletes, or leaks — and none of it is caught by the test suite, because the test suite is the thing being edited.",
    match: (f) => any(f.files, /^\.github\/(workflows|actions)\//),
  },
  {
    id: "review-policy",
    tier: "high",
    title: "Review or branch policy",
    why: "CODEOWNERS, the PR templates and this repo's agent skills decide who — or what — has to look at the next change. Weakening them is the one edit that makes every future edit less reviewed, and `.claude/skills/pr/SKILL.md` is where an agent's authority to merge without a human is granted. `CLAUDE.md` is that same authority in a different file: it is loaded into every agent session here and carries the merge rule itself (\"🟢 low — an agent may merge it\"), so widening that sentence hands agents the pull requests a human was meant to see.",
    match: (f) =>
      any(
        f.files,
        /^(\.github\/(CODEOWNERS|PULL_REQUEST_TEMPLATE|dependabot\.yml)|\.claude\/)/,
      ).concat(
        // Its own alternation because the anchor is different: `CLAUDE.md` is
        // matched by BASENAME, not by a root prefix, so a nested one — which
        // Claude Code loads for the subtree it sits in, with the same force —
        // grades the same as the root file. Only the root one exists today.
        //
        // It graded 🟡 medium as an unrecognised path until #328 put it on main,
        // which meant the file that tells every agent here when it may merge
        // without a human got LESS review than `.claude/`, and a PR editing only
        // it read as "the rubric has never heard of this" rather than as policy.
        //
        // Case-INSENSITIVE, for the reason the `breaking` rule below is: on a
        // case-insensitive checkout (macOS and Windows, git's default
        // `core.ignorecase`) a `git mv CLAUDE.md Claude.md` still loads for every
        // agent — the read resolves — while a case-sensitive pattern quietly
        // stops matching. A rule switched off by a capitalisation slip is the
        // failure mode that already cost this file a `Feat!:` escape.
        any(f.files, /(^|\/)CLAUDE\.md$/i),
      ),
  },
  {
    id: "verification-machinery",
    tier: "high",
    title: "What the gate actually checks",
    why: "`scripts/` is run by the workflows (`advance-latest.mjs` in the job that can mint npm's publish token, `list-publishable-packages.mjs` deciding what gets tagged), and `vitest.workspace.ts`, `tsconfig*`, `eslint.config.mjs`, `.size-limit.json` and `.husky/` decide what `pnpm verify` covers. Deleting one workspace entry makes `pnpm test` pass green while running none of that package's tests — the same damage the root manifest rule names, one level down.",
    match: (f) =>
      any(
        f.files,
        /^(scripts\/|\.husky\/|vitest\.workspace\.|tsconfig[^/]*\.json$|eslint\.config\.|\.size-limit\.json$|\.prettierrc|\.prettierignore$)/,
      ).concat(
        // At any depth, not just the root: git reads a nested one for the
        // subtree it sits in, and a `diff=` driver there changes the hunk
        // headers the redaction rules read to find the gate an edit is in.
        // None has ever existed here, so this costs nothing until one does.
        any(f.files, /(^|\/)\.gitattributes$/),
      ),
  },
  {
    id: "lint-budget-raised",
    tier: "high",
    title: "Size or complexity budget raised",
    why: "`eslint-suppressions.json` holds the complexity and size violations that predate those budgets, per file and per rule, and ESLint reports nothing in a file while it stays within its count; `eslint-file-lengths.json` holds each file that was already over the length budget to the length it had. Raising a count or a ceiling, or adding an entry to either, is raising a budget — the same call as raising `.size-limit.json` — and it passes every check by construction, because the file is what tells ESLint not to report. An added `eslint-disable` naming one of those rules does the same for one spot, and so does one naming no rule at all, which switches every rule off — as do moving a disable onto other code, widening a `-next-line` one to the rest of the file, and deleting the `eslint-enable` that closed a region. Lowering a count or a ceiling is the prune `pnpm lint` demands after a fix, and grades nothing.",
    // Watched, so a prune-only diff reads as considered rather than unknown:
    // `match` returns nothing when every count went down.
    watches: /^eslint-(suppressions|file-lengths)\.json$/,
    match: (f) => [
      ...f.suppressionGrowth,
      ...f.fileLengthGrowth,
      ...f.budgetDirectiveGrowth,
    ],
  },
  {
    id: "release-config",
    tier: "high",
    title: "Release configuration",
    why: "`.changeset/config.json` decides which packages are `linked` and which are `ignore`d — i.e. what the next release publishes, and at what version. `pre.json` decides whether the repo is in prerelease mode at all.",
    match: (f) =>
      any(f.files, /^\.changeset\/(config|pre)\.json$/).concat(
        any(f.files, /^(pnpm-workspace\.yaml|\.npmrc)$/),
      ),
  },
  {
    id: "root-manifest",
    tier: "high",
    title: "Root manifest — build/publish keys",
    why: "The root `scripts`, `packageManager`, `engines` and `pnpm` overrides define what `pnpm verify` and the pre-push hook actually run. A change here can make CI pass by doing less.",
    // The first rule to watch a path it can then decline to fire on: the key
    // filter below ignores everything outside the build/publish set, so a root
    // `devDependencies` bump matches no rule and is in no `LOW_SHAPED` entry.
    // It therefore landed under "paths the rubric doesn't recognise", advising
    // the reader to add the ROOT MANIFEST to a list documented as harmless.
    //
    // `watches` says "considered, and deliberately not interesting" — distinct
    // from "never heard of it", which is what that section is for. Any future
    // rule that filters a watched path down to no evidence needs one too, as
    // `lint-budget-raised` does for a prune; every other rule today either
    // cites the path it matched or is scoped to a LOW_SHAPED one.
    watches: /^package\.json$/,
    match: (f) =>
      f.rootPackageKeys
        .filter((k) =>
          [
            "scripts",
            "packageManager",
            "engines",
            "pnpm",
            "workspaces",
            "<unparseable>",
          ].includes(k),
        )
        .map((k) => `package.json → ${k}`),
  },
  {
    id: "breaking",
    tier: "high",
    title: "Declared breaking change",
    why: "A `major` changeset, a `!` in the conventional subject, or a `BREAKING CHANGE:` footer is the author stating that consumers will have to change their code. That is the definition of needing a human.",
    match: (f) => [
      ...f.changesets
        .filter((c) => c.bump === "major")
        .map((c) => `${c.file} → ${c.package}: major`),
      // Case-INSENSITIVE. `feat!:` fired and `Feat!:` did not, and because the
      // repo squash-merges, the PR title becomes the only commit subject — so a
      // capitalisation slip silently switched off the rule whose own `why` reads
      // "the definition of needing a human". commitlint governs commit messages,
      // not PR titles, and GitHub doesn't normalise title case.
      ...[f.title ?? "", ...(f.subjects ?? [])]
        .filter((s) => /^[a-z]+(\([^)]*\))?!:/i.test(s))
        .map((s) => `subject: ${s}`),
      // Conventional Commits treats `!` and a `BREAKING CHANGE:` footer as
      // equivalent declarations. `f.body` is the PR description; `f.commitBodies`
      // is the commits' own, which `--format=%s` used to drop entirely — so a
      // commit declaring the break only in its footer graded 🟢 low.
      ...(/BREAKING[ -]CHANGE/.test(f.body ?? "")
        ? ["PR description: BREAKING CHANGE"]
        : []),
      ...(/BREAKING[ -]CHANGE/.test(f.commitBodies ?? "")
        ? ["commit body: BREAKING CHANGE"]
        : []),
    ],
  },
  {
    id: "release-pr",
    tier: "high",
    title: "Release cut",
    why: "A version-bump PR publishes to npm the moment it lands. It has its own workflow (`.claude/skills/release/SKILL.md`) which stops for explicit sign-off, and nothing here should route around that.",
    match: (f) => [
      ...(/^chore\(release\)/.test(f.title ?? "") ? [`title: ${f.title}`] : []),
      ...any(f.files, /^\.changeset\/pre\.json$/),
      ...any(f.files, /^docs\/surface\.released\.json$/),
    ],
  },
  {
    id: "extension-permissions",
    tier: "high",
    title: "Chrome extension manifest",
    why: "Permissions and host access in the extension manifest are a user-trust surface and a Chrome Web Store re-review trigger. The store release is manual and can't be rolled back by reverting a commit.",
    match: (f) =>
      any(f.files, /^packages\/extension\/.*manifest.*\.(json|ts)$/i),
  },
  {
    id: "packaging",
    tier: "high",
    title: "Package publishing shape",
    why: "`exports`, `files`, `types` and `private` decide whether an import resolves for everyone who installs the package — and a wrong `dts.resolve` half silently degrades published types to `any` rather than failing the build. An example's or the website's `scripts` count too: `pnpm install` and root `build` run them inside the release job that can publish to npm.",
    match: (f) =>
      f.packageManifests.map((m) => `${m.file} → ${m.keys.join(", ")}`),
  },
  {
    id: "build-config",
    tier: "high",
    title: "Package build configuration",
    why: "Same blast radius as the manifest: what tsup emits is what consumers get, and the failure mode is a published artifact that imports cleanly and is wrong, not a red build.",
    // A NAMED config too — `tsup.<name>.config.*`, built by `tsup --config`.
    // browser's page-bundle (injected into every audited page) and
    // timeline-bundle (injected while a timeline records) ship inlined in
    // cli, mcp and testing, and testing's reporter config builds its published
    // `/reporter` entries. With `.config.` required straight after the tool,
    // an edit to one of those graded 🟡 medium as an unrecognised path, whose
    // printed advice is to add it to `LOW_SHAPED`. A name segment is dot-led,
    // so `vitest.config.ts` stays out: `vite` must be followed by a dot.
    match: (f) =>
      any(f.files, /^packages\/[^/]+\/(tsup|vite|rollup)(\.[^/.]+)*\.config\./),
  },
  {
    id: "surface-removal",
    tier: "high",
    title: "Public surface removed",
    why: "Something in the manifest at the merge base is gone on HEAD. Additions are free; removals break whoever already shipped against them, and oblige a deprecation in the scenario suites (§4b).",
    match: (f) => f.surfaceRemovals,
  },
  {
    id: "secrets-and-redaction",
    tier: "high",
    title: "Redaction boundary or credential handling",
    why: "Preview URLs carry tokens, and this tool writes files that get posted into PR comments. A field derived from a raw url next to one derived from the redacted url is the signature of a leak — it shipped twice in one PR here. Removing a redaction call counts too, and is the most direct way to bring the leak back.",
    // See `touchedNames` for the boundary, and `scannable` for why an edit
    // inside `redactUrl` counts even when no changed line names it.
    match: (f) =>
      touchedNames(
        f.touchedCode,
        "redactUrl|sanitizeUrl|storageState|NPM_TOKEN|GITHUB_TOKEN|CHROME_[A-Z_]*(?:TOKEN|SECRET)|client_secret|refresh_token",
      ),
    // A rule whose pattern lists the very tokens it hunts will always match its
    // own source. It did: the PR introducing this rule was graded 🔴 by the rule
    // matching itself, and the public comment carried seven meaningless bullets.
    // Seven bullets of noise on the first PR is how a rule stops being read.
    excludeSelf: true,
  },
  {
    id: "field-value-redaction",
    tier: "high",
    title: "Field-value redaction (R1)",
    why: "R1 decides which of a user's field values a tree may carry, and these trees go into CLI output, MCP responses an agent reads, committed snapshots and CI logs. It is enforced by a handful of named gates — the native producer's attribute allowlist, the DOM producer's `isSensitiveField`, the extension's in-page value read, the act path's echo mask — and a leak can be one string literal added to an allowlist. Without this rule a change to those gates grades 🟡 medium as ordinary package source: a branch here that changed what the native tree withholds from CLI and MCP output did exactly that.",
    match: (f) => touchedNames(f.touchedCode, FIELD_VALUE_GATES),
    // Same reason as above: the name list is in this file.
    excludeSelf: true,
  },

  {
    id: "published-src",
    tier: "medium",
    title: "Published package source",
    why: "Anything under a published package's `src` reaches users at the next release. Covered by the suite, so the tier is medium rather than high — but it is not a change the CI gate alone should be trusted to bless.",
    // Minus test code and test data, which cannot reach users (see
    // `isTestShaped`). Without this, a co-located `*.test.tsx` graded 🟡 here
    // before `LOW_SHAPED` was ever consulted: its `tests` entry never got a
    // say for those paths, and its `test fixtures` entry could only ever match
    // paths this rule had already graded — dead on arrival. A test-only flake
    // fix went to a human, while the same edit to an `e2e/*.spec.ts` one
    // directory over was agent-mergeable.
    match: (f) =>
      any(f.files, /^packages\/[^/]+\/src\//).filter((p) => !isTestShaped(p)),
  },
  {
    id: "tests-disabled",
    tier: "medium",
    title: "A test switched off or deleted",
    why: "Test-only changes grade low because nothing in them can ship — but they can stop a test running, and then the suite stays green over whatever that test guarded, with nothing in CI to say so. `.skip`, `.todo`, `.fails`, a `skipIf`, or deleting the file all pass every check by construction, which is the whole problem; and skipping the flaky test is the flake fix an agent is most tempted to merge itself.",
    match: (f) => [
      ...f.deleted.filter((p) => isTestCode(p)).map((p) => `${p} → deleted`),
      ...addedTestDisablers(f.touchedCode),
    ],
    // The rubric's own tests have to write these calls into fixtures.
    excludeSelf: true,
  },
  {
    id: "surface-addition",
    tier: "medium",
    title: "Public surface added or changed",
    why: "A new command, tool, flag, export or env var is a support obligation from the moment it ships, and §4/§4b oblige docs and a scenario in the same PR.",
    match: (f) => any(f.files, /^docs\/surface\.json$/),
  },
  {
    id: "dependencies",
    tier: "medium",
    title: "Dependency graph",
    why: "A transitive bump can change runtime behaviour with no diff in this repo at all. The lockfile is where that becomes real.",
    match: (f) => any(f.files, /^pnpm-lock\.yaml$/),
  },
  {
    id: "scenarios",
    tier: "medium",
    title: "Release test scenarios",
    why: "The Regression and Dogfood suites are how a release gets checked by a human. Editing one changes what the next release is allowed to conclude.",
    match: (f) => any(f.files, /^scenarios\//),
  },
];

/**
 * The paths a 🟢 low verdict is allowed to be made of — an ALLOW-LIST.
 *
 * This is the difference between "the rubric found nothing" and "the rubric
 * recognised everything". Previously anything unmatched fell into an `"other"`
 * bucket that still graded low, so any path the rubric had never heard of was
 * agent-mergeable by default — which for a control whose entire job is blast
 * radius is the wrong way round. Unknown now means 🟡 medium: a human looks, and
 * whoever adds the path here says which bucket it belongs in.
 */
const LOW_SHAPED = [
  [/^website\//, "docs site"],
  [
    /^(README|CONTRIBUTING|CHANGELOG|SUPPORT|CODE_OF_CONDUCT|SECURITY)\.md$/,
    "root docs",
  ],
  [/^packages\/[^/]+\/(README|CHANGELOG)\.md$/, "package docs"],
  [/^docs\/(?!surface).*\.md$/, "internal docs"],
  [/^examples\//, "examples"],
  [TEST_FILE, "tests"],
  [SRC_TEST_DIR, "test fixtures"],
  [/^\.changeset\/[^/]+\.md$/, "changeset entries"],
  [/^\.github\/ISSUE_TEMPLATE\//, "issue templates"],
];

/**
 * Did a named rule already point at this file?
 *
 * A path a rule cited is, by definition, recognised, so it must not also appear
 * under "paths the rubric doesn't recognise". It did: every rule-matched path was
 * printed in BOTH sections of the same comment — #320 listed its two scenario
 * files directly beneath the "Release test scenarios" rule that named them, and
 * #318 did it for seven of nine, including the extension manifest.
 *
 * The grade was never wrong. Every entry in `RULES` is high or medium, so a
 * matched file already forces at least medium on its own and `unrecognised`
 * added nothing. The harm was the advice attached to that section — "add the path
 * to `LOW_SHAPED` if it genuinely is [harmless]" — which, followed to quiet the
 * noise, moves every package manifest or scenario file into a list documented as
 * harmless. A control that invites you to mislabel the paths it cares most about
 * is worse than one that says nothing.
 *
 * Evidence is free text rather than paths, so this matches by prefix: rules emit
 * bare paths from `any(f.files, …)` next to decorated forms (`<path> → version`,
 * `<path> → <pkg>: major`) and tokens that are not paths at all (`title: …`,
 * `subject: …`). Requiring a SPACE after the path is what stops `a/foo.json`
 * from claiming `a/foo.json.bak → version`.
 */
function cited(evidenceSeen, file) {
  if (evidenceSeen.has(file)) return true;
  for (const e of evidenceSeen) if (e.startsWith(`${file} `)) return true;
  return false;
}

function classify(facts) {
  const reasons = [];
  // Every evidence string any rule produced, UNtruncated — `cited()` reads this
  // rather than `reason.evidence`, which is sliced to 12 for display. Reusing the
  // display copy would leave file 13 of a wide rule looking unclassified.
  const evidenceSeen = new Set();
  for (const rule of RULES) {
    // A rule flagged `excludeSelf` is scanned against a diff with this file's
    // own hunks removed, so a pattern listing the tokens it hunts cannot match
    // its own source text.
    const view = rule.excludeSelf
      ? { ...facts, touchedCode: facts.touchedCodeExcludingSelf }
      : facts;
    const evidence = rule.match(view);
    if (evidence && evidence.length) {
      const unique = [...new Set(evidence)];
      for (const e of unique) evidenceSeen.add(e);
      reasons.push({ ...rule, evidence: unique.slice(0, 12) });
    }
  }

  // What a verdict is made of, and — for anything unrecognised — the paths that
  // forced it up a tier, so the fix (classify the path) is obvious.
  //
  // Three ways a path counts as recognised, in order: it is low-shaped, a rule
  // cited it, or a rule WATCHES it but declined to fire. Only the third needs
  // explaining — see `watches` on `root-manifest`.
  const shape = new Set();
  const unrecognised = [];
  for (const file of facts.files) {
    const low = LOW_SHAPED.find(([re]) => re.test(file));
    if (low) {
      shape.add(low[1]);
      continue;
    }
    if (cited(evidenceSeen, file)) continue;
    const watcher = RULES.find((r) => r.watches?.test(file));
    if (watcher) {
      shape.add(watcher.id);
      continue;
    }
    unrecognised.push(file);
  }
  if (unrecognised.length) shape.add("unrecognised");

  const tier = reasons.some((r) => r.tier === "high")
    ? "high"
    : reasons.length || unrecognised.length
      ? "medium"
      : "low";

  return { tier, reasons, shape: [...shape], unrecognised };
}

// ---------------------------------------------------------------------------
// Which CI jobs this diff can actually affect
// ---------------------------------------------------------------------------

/**
 * A DIFFERENT question from the tier, deliberately kept apart.
 *
 * "How much review does this need" and "which test jobs can this break" are not
 * the same axis, and conflating them gets both wrong: a `.github/workflows` edit
 * is 🔴 high and runs no package code, while a one-line `packages/core/src` fix
 * is 🟡 medium and must run everything. So `test.yml` reads this, not `tier`.
 *
 * It lives here rather than in the workflow because the repo's path taxonomy
 * should have ONE definition. Two lists of "what counts as docs" drift, and the
 * drift is invisible until the day the skipped job was the one that mattered.
 *
 * Everything not proven inert counts as code. That direction is the whole point:
 * the cost of a wrong "inert" is a real failure that never ran, and the cost of a
 * wrong "code" is a few wasted minutes.
 */
const CI_INERT = [
  /^(README|CONTRIBUTING|CHANGELOG|SUPPORT|CODE_OF_CONDUCT|SECURITY)\.md$/,
  /^packages\/[^/]+\/(README|CHANGELOG)\.md$/,
  /^docs\/(?!surface).*\.md$/,
  /^\.changeset\/[^/]+\.md$/,
  // Templates, ownership and bot config: reviewed carefully (they are 🔴 high),
  // but they cannot change what any test asserts. `.github/workflows/` is NOT
  // here — a workflow edit may be the very thing that needs exercising.
  /^\.github\/(ISSUE_TEMPLATE\/|PULL_REQUEST_TEMPLATE)/,
  /^\.github\/(CODEOWNERS|FUNDING\.yml|dependabot\.yml)$/,
  /^\.claude\//,
  // Same bucket as `.claude/`, and for the same reason: agent instruction is
  // 🔴 high to review and asserted by no test. Both halves of the taxonomy have
  // to name it — leaving it out here would run the full matrix, e2e included,
  // on a PR that edits one paragraph of prose. Cased like the rule above so the
  // two halves cannot disagree about what the same path is.
  /(^|\/)CLAUDE\.md$/i,
  /^scenarios\//,
  /^\.vscode\//,
  /^\.idea\//,
];

function ciNeeds(files) {
  const website = files.some((f) => /^website\//.test(f));
  const code = files.some(
    (f) => !/^website\//.test(f) && !CI_INERT.some((re) => re.test(f)),
  );
  return {
    // The package matrix, e2e, the example apps, Node 24 — everything that
    // exercises built output.
    code,
    // The docs site's own axe baselines and dead-link build.
    website,
    // `verify` always runs at least once: it carries format:check and lint,
    // which any text file can break. Only its BREADTH is conditional.
    matrix: code
      ? { node: ["22.12", "22"], os: ["ubuntu-latest", "macos-latest"] }
      : { node: ["22.12"], os: ["ubuntu-latest"] },
  };
}

// ---------------------------------------------------------------------------
// What the tier means
// ---------------------------------------------------------------------------

const POLICY = {
  low: {
    review: "CI only — no deep review pass.",
    merge:
      "An agent may merge it: wait for green (`gh pr checks --watch`), confirm `mergeStateStatus` is `CLEAN`, then `gh pr merge --squash --delete-branch`.",
  },
  medium: {
    review:
      "Run `/code-review` over the branch diff before pushing for review.",
    merge: "A human merges. An agent must not.",
  },
  high: {
    // Names ONLY skills that exist. This used to name `/a11y-review`, which is
    // not a repo skill and not a session one — so every high PR got a blocking
    // check whose one documented clearance instruction could not be carried out,
    // and §3a's "say which ran" could only be answered falsely. A gate whose
    // clearance step is unrunnable teaches people to route around the gate,
    // which is the exact failure this file's header is built against.
    review:
      "Run `/code-review` and `/security-review`, and work §4b's scenario table explicitly. Say in the PR body which ran.",
    merge:
      "A human merges, after the deep review is on record (`reviewed:deep`).",
  },
};

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

const BADGE = { low: "🟢 low", medium: "🟡 medium", high: "🔴 high" };

function renderText({ tier, reasons, shape, unrecognised }, facts) {
  const out = [
    ``,
    `Risk: ${BADGE[tier].toUpperCase()}  (${facts.files.length} files, ${facts.lines} lines, vs ${facts.base})`,
    ``,
    `  Review: ${POLICY[tier].review}`,
    `  Merge:  ${POLICY[tier].merge}`,
    ``,
  ];
  if (reasons.length) {
    out.push(`Why:`, ``);
    for (const r of reasons) {
      out.push(`  [${r.tier}] ${r.title}`);
      for (const e of r.evidence) out.push(`      ${e}`);
      out.push(``);
    }
  }
  if (unrecognised.length) {
    out.push(
      `Paths the rubric doesn't recognise (medium until one of us classifies them):`,
      ``,
      ...unrecognised.slice(0, 12).map((f) => `      ${f}`),
      ``,
    );
  }
  if (!reasons.length && !unrecognised.length) {
    out.push(
      `Nothing in the rubric matched. The diff is: ${shape.join(", ")}.`,
      ``,
    );
  }
  return out.join("\n");
}

/**
 * Author-written text, rendered so it cannot become markup.
 *
 * Evidence quotes the PR title and commit subjects — attacker-controlled text,
 * as this file's own header says, which is the realisation that already forced
 * the argv parser rewrite. The same input was still trusted one layer down: the
 * fence was hard-coded at two backticks, and CommonMark closes a two-backtick
 * span at the next run of exactly two. A title containing ``two`` therefore
 * escaped the span, so a link rendered live, `@everyone` became a real mention,
 * and `</summary>` closed the `<details>` block and let the author replace the
 * risk verdict with their own text — under `github-actions[bot]`'s identity, on
 * the comment §0 tells reviewers and agents to read.
 *
 * HTML-escaping into a literal `<code>` needs no fence arithmetic and cannot be
 * closed from the inside, so there is no n+1 rule to get wrong later.
 */
const asCode = (s) =>
  `<code>${String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</code>`;

function renderMarkdown({ tier, reasons, shape, unrecognised }, facts) {
  const out = [
    `### ${BADGE[tier]} risk`,
    ``,
    `${facts.files.length} files, ${facts.lines} lines changed against \`${facts.base}\`.`,
    ``,
    `| | |`,
    `| --- | --- |`,
    `| **Review** | ${POLICY[tier].review} |`,
    `| **Merge** | ${POLICY[tier].merge} |`,
    ``,
  ];

  if (reasons.length) {
    out.push(`<details open><summary><b>Why</b></summary>`, ``);
    for (const r of reasons) {
      out.push(
        `**${BADGE[r.tier].split(" ")[0]} ${r.title}** — ${r.why}`,
        ``,
        ...r.evidence.map((e) => `- ${asCode(e)}`),
        ``,
      );
    }
    out.push(`</details>`, ``);
  }

  if (unrecognised.length) {
    out.push(
      `<details><summary><b>${unrecognised.length} path(s) the rubric doesn't recognise</b> — medium until classified</summary>`,
      ``,
      ...unrecognised.slice(0, 12).map((f) => `- ${asCode(f)}`),
      ``,
      `Unknown paths grade 🟡 medium rather than 🟢 low on purpose: for a control that measures blast radius, "never heard of it" is not the same as "harmless". Add the path to \`LOW_SHAPED\` in \`scripts/pr-risk.mjs\` if it genuinely is.`,
      ``,
      `</details>`,
      ``,
    );
  }

  if (!reasons.length && !unrecognised.length) {
    out.push(
      `No rule matched: the diff is ${shape.map((s) => `_${s}_`).join(", ")}.`,
      ``,
    );
  }

  if (tier === "high") {
    out.push(
      `> This check stays red until the deep review is on record. Run the review passes named above, then add the **\`reviewed:deep\`** label — it counts only for the commit it was applied at, so it always means "reviewed at this diff". If a rule fired on something genuinely inert, add **\`risk-override\`** and put the reason in the description; the check reads it back.`,
      ``,
    );
  }

  out.push(
    `_Rubric: \`scripts/pr-risk.mjs\`. Tiers and what they oblige: the \`pr\` skill, §0. Run it yourself with \`pnpm pr:risk\`._`,
  );
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/**
 * Flags that take a value, and flags that are on/off. Both sets are closed, and
 * that is the security-relevant part rather than a tidiness one.
 *
 * The parser this replaced was `argv.indexOf('--x')`, which cannot tell a flag
 * from a flag's VALUE — and the workflow passes the PR title, which the PR
 * author writes. A pull request titled `--override` put that string in argv, the
 * `indexOf` found it, and the high-risk gate passed. Titling it `--reviewed` did
 * the same. So the one check standing between "touches publish.yml" and "merged
 * unreviewed" could be turned off by anyone who could open a PR.
 *
 * Consuming the next argv item as an opaque value is what fixes it: after
 * `--title`, whatever follows is data and is never read as a flag again.
 */
const VALUE_FLAGS = new Set(["base", "format", "title", "body", "repo"]);
const BOOL_FLAGS = new Set(["gate", "reviewed", "override"]);

function parseArgs(argv) {
  const values = new Map();
  const bools = new Set();

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--")
      ? arg.slice(2, eq === -1 ? undefined : eq)
      : null;

    if (name === null || (!VALUE_FLAGS.has(name) && !BOOL_FLAGS.has(name))) {
      die([
        `Unknown argument: ${arg}`,
        ``,
        `  usage: node scripts/pr-risk.mjs [--base <ref>] [--format text|markdown|json]`,
        `                                  [--repo <path>] [--title <s>] [--body <s>]`,
        `                                  [--gate] [--reviewed] [--override]`,
      ]);
    }

    if (VALUE_FLAGS.has(name)) {
      // `--name=value` or `--name value`. The latter takes whatever is next,
      // dash-prefixed or not — see above.
      values.set(name, eq === -1 ? (argv[++i] ?? "") : arg.slice(eq + 1));
    } else {
      bools.add(name);
    }
  }

  return { values, bools };
}

const { values, bools } = parseArgs(process.argv.slice(2));
const flag = (name, fallback) => values.get(name) ?? fallback;

const base = flag("base", "origin/main");
const format = flag("format", "text");
// Set before anything touches git — every read below runs with `cwd: repoRoot`.
if (values.has("repo")) repoRoot = resolve(flag("repo"));

const facts = await collectFacts(base);

// Locally there is no PR, so this branch's own commit subjects stand in for a
// title — a `feat!:` commit should read as breaking before the PR carrying it
// exists. Scoped to `<mergeBase>..HEAD` rather than `-1 HEAD`: on a branch with
// no commits yet, `-1` returns main's tip, which is somebody else's subject and
// has fired this rule for a `refactor(...)!:` the author had nothing to do with.
//
// All of them, not just the newest. A branch whose middle commit is the breaking
// one is still a breaking branch, and squash-merge means that subject may well be
// the only place it was ever written down.
facts.subjects = splitZ(
  await gitOrDie(
    ["log", `${facts.mergeBase}..HEAD`, "-z", "--format=%s"],
    "this branch's commit subjects",
  ),
).filter(Boolean);

// The commits' own message BODIES, separately from their subjects. Conventional
// Commits treats a `BREAKING CHANGE:` footer as equivalent to `!`, and it lives
// in the body — which `--format=%s` dropped entirely, so a commit declaring the
// break only in its footer graded 🟢 low. NUL-separated so a multi-line body
// can't be mistaken for several commits.
facts.commitBodies = splitZ(
  await gitOrDie(
    ["log", `${facts.mergeBase}..HEAD`, "-z", "--format=%b"],
    "this branch's commit bodies",
  ),
).join("\n");

facts.title = flag("title") ?? facts.subjects[0] ?? "";
facts.body = flag("body", "");

const result = classify(facts);

if (format === "json") {
  console.log(
    JSON.stringify(
      {
        tier: result.tier,
        shape: result.shape,
        unrecognised: result.unrecognised,
        files: facts.files.length,
        lines: facts.lines,
        reasons: result.reasons.map(({ id, tier, title, evidence }) => ({
          id,
          tier,
          title,
          evidence,
        })),
        policy: POLICY[result.tier],
        ci: ciNeeds(facts.files),
      },
      null,
      2,
    ),
  );
} else if (format === "markdown") {
  console.log(renderMarkdown(result, facts));
} else {
  console.log(renderText(result, facts));
}

// The gate, and the only path that exits non-zero. A high-risk PR is not a
// failure — an UNREVIEWED high-risk PR is, and the difference is the label,
// which is why this is a flag rather than a property of the tier.
if (bools.has("gate")) {
  const reviewed = bools.has("reviewed");

  // `risk-override` demands a written reason, and may name the rules it waives.
  //
  // The label alone used to clear the gate while `renderMarkdown` claimed "the
  // override is recorded, not silent" — but nothing read the body, so the only
  // artifact was a label the same person could remove after merge. Reading the
  // reason back is what makes that sentence true. Naming rules is optional and
  // narrows the waiver, so overriding one misfiring rule stops silently waiving
  // `ci-workflows`, `packaging` and both redaction rules alongside it.
  //
  //   risk-override: the workflow edit is a comment typo
  //   risk-override: packaging — version bump only, no exports moved
  let overridden = false;
  if (bools.has("override")) {
    const line = (facts.body ?? "").match(/^\s*risk-override:\s*(.+)$/im)?.[1];
    if (!line?.trim()) {
      die([
        `The \`risk-override\` label is set, but no reason is recorded.`,
        ``,
        `  Put a line in the PR description saying what misfired and why it is inert:`,
        ``,
        `    risk-override: <reason>`,
        `    risk-override: <rule-id>[, <rule-id>] — <reason>`,
        ``,
        `  Rules that fired: ${result.reasons
          .filter((r) => r.tier === "high")
          .map((r) => r.id)
          .join(", ")}`,
        ``,
        `  A waiver nobody has to justify is one that gets applied by habit, and`,
        `  then it means nothing on the PR where it mattered.`,
      ]);
    }

    const [, named, reason] = line.match(/^([^—:]*?)\s*[—:]\s*(.+)$/) ?? [];
    const ids = (named ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => RULES.some((r) => r.id === s));

    if (ids.length) {
      const remaining = result.reasons.filter(
        (r) => r.tier === "high" && !ids.includes(r.id),
      );
      overridden = remaining.length === 0;
      if (!overridden) {
        die([
          `\`risk-override\` waives ${ids.join(", ")}, but other high rules fired:`,
          ``,
          ...remaining.map((r) => `    ${r.id} — ${r.title}`),
          ``,
          `  Name them too, or review them. Reason on record: ${reason}`,
        ]);
      }
      console.log(`\nOverride accepted for ${ids.join(", ")} — ${reason}\n`);
    } else {
      overridden = true;
      console.log(`\nOverride accepted (all rules) — ${line.trim()}\n`);
    }
  }

  if (result.tier === "high" && !reviewed && !overridden) {
    die([
      `High-risk change without a recorded deep review.`,
      ``,
      `  ${result.reasons
        .filter((r) => r.tier === "high")
        .map((r) => r.title)
        .join(", ")}`,
      ``,
      `  Run the passes named above, then add the \`reviewed:deep\` label — it`,
      `  counts only for the commit it was applied at, so it always means`,
      `  "reviewed at this diff" rather than "reviewed once".`,
      ``,
      `  If a rule fired on something inert, \`risk-override\` plus a reason in the`,
      `  description clears it. The reason is required: the check reads the body`,
      `  back and refuses an empty one, and a reason naming rule ids waives only`,
      `  those.`,
    ]);
  }
}
