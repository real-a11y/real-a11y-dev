// What the rubric grades, asserted rather than described.
//
//   pnpm test:scripts                        all of them (and part of `pnpm verify`)
//   node --test scripts/pr-risk.test.mjs     just this file
//
// `test:scripts` is `cd scripts && node --test`, and the `cd` is load-bearing:
// `node --test <dir>` scans that directory on Node 20 but treats it as a FILE TO
// RUN from Node 21 on, so the tidier-looking `node --test scripts/` died with
// `Cannot find module …/scripts` on the CI matrix's Node 22 legs while passing
// every local run and both Node 20 legs. With no positional argument, every
// version discovers test files under the working directory the same way.
//
// BLACK BOX, on purpose. `pr-risk.mjs` is a script, not a module — it collects
// facts and prints at import time — so there is nothing to import and stub. Each
// case therefore builds a throwaway git repository, commits a base, commits a
// diff on top, and runs the real rubric against it with `--repo`. That is the
// same entry point `.github/workflows/pr-risk.yml` uses, so a case passing here
// is a case that passes in CI rather than one that passes against a seam.
//
// It also means these tests cost git processes, not microseconds. Keep the cases
// few and make each one carry a decision somebody could otherwise silently
// reverse — the point is that a classification cannot be deleted without a red
// test, not that every path in the rubric has a row here.
//
// Node's own test runner, and node core only: this file sits in the tree that
// `pr-risk.yml` extracts and runs with no `pnpm install`, and a devDependency
// import here would be one more thing that can break that job.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

const RUBRIC = fileURLToPath(new URL("./pr-risk.mjs", import.meta.url));

/**
 * The environment with git's repo-location variables STRIPPED.
 *
 * This bit once, and the mechanism has not gone anywhere. `pnpm verify` ran from
 * the `pre-push` hook, git exports `GIT_DIR` and `GIT_INDEX_FILE` into a hook's
 * environment, and those beat `cwd` — so every `git init` here silently
 * addressed the real repository instead of its own temp directory, and the whole
 * suite died on `fatal: this operation must be run in a work tree`. Green from a
 * plain shell, red from the hook: the one place a fixture must not inherit
 * ambient state. The hook is `format:check` and `lint` only now, so it no longer
 * reaches these tests — but anything invoked from a hook, or a shell that
 * exports these by hand, reproduces it exactly, and the failure mode is a
 * fixture writing to the real repository.
 *
 * The identity pairs go too. `GIT_AUTHOR_NAME` and friends outrank the `-c`
 * flags below, so a contributor who exports them would otherwise author these
 * throwaway commits.
 */
const HERMETIC_ENV = { ...process.env };
for (const name of [
  "GIT_DIR",
  "GIT_COMMON_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CEILING_DIRECTORIES",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_AUTHOR_DATE",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "GIT_COMMITTER_DATE",
]) {
  delete HERMETIC_ENV[name];
}

/** A repo whose config cannot depend on whose machine is running the suite. */
async function git(cwd, args) {
  await run(
    "git",
    [
      "-c",
      "user.name=pr-risk test",
      "-c",
      "user.email=pr-risk@example.invalid",
      "-c",
      "commit.gpgsign=false",
      // Windows: without this, git rewrites line endings and warns on every
      // add, which is noise in a failure report and nothing this asserts.
      "-c",
      "core.autocrlf=false",
      ...args,
    ],
    { cwd, env: HERMETIC_ENV },
  );
}

let root;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "pr-risk-"));

  // Refuse to run if anything still redirects git, and refuse BEFORE the first
  // `git init` rather than after.
  //
  // This is not defensive dressing. `git init` under a stray `GIT_DIR`
  // REINITIALISES the repository that variable names — and with no work tree in
  // scope it writes `core.bare = true` into that repo's shared config, which for
  // a repo with linked worktrees breaks the main checkout and every worktree at
  // once, for every session using them. That is what happened here, from the
  // `pre-push` hook, before `HERMETIC_ENV` above existed.
  //
  // So the check is a probe rather than a list: stripping the variables I know
  // about cannot cover one a future git adds, but "git already resolves a
  // repository in an empty directory" catches any of them. `GIT_CEILING_DIRECTORIES`
  // stops the ordinary upward walk, so a hit means redirection and not merely a
  // temp directory that happens to sit inside a checkout — which is harmless,
  // since `git init` would create a fresh repo there rather than touch the
  // ancestor.
  let redirected = null;
  try {
    const { stdout } = await run("git", ["rev-parse", "--absolute-git-dir"], {
      cwd: root,
      env: { ...HERMETIC_ENV, GIT_CEILING_DIRECTORIES: dirname(root) },
    });
    redirected = stdout.trim();
  } catch {
    // The expected path: a fresh temp directory is not a repository.
  }
  if (redirected) {
    throw new Error(
      `git resolves ${root} to the repository at ${redirected}. Something is ` +
        `still redirecting it, and \`git init\` would reinitialise that ` +
        `repository rather than build a fixture. Refusing to run.`,
    );
  }
});

after(async () => {
  // `maxRetries` because git may still hold a handle on Windows for a moment.
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

let n = 0;

/**
 * A repository holding a diff to grade: `files` is what this imaginary pull
 * request writes — an array
 * of paths (each gets placeholder content), or `{ path: content }` when the
 * rule under test reads the code rather than the path. A `null` content
 * deletes that path from `base`.
 *
 * `base` is committed first and never appears in the answer — the rubric diffs
 * against the merge base, so the base commit's own contents are invisible to it.
 * That is what lets a case name exactly the paths it is about, and it is how a
 * case edits a file rather than creating one.
 *
 * `commit: false` leaves the change in the working tree — a new file stays
 * untracked — which is what `pnpm pr:risk` sees before the author commits.
 * `config` is written into the fixture's own `.git/config`, where the rubric's
 * git calls will read it, standing in for whatever the person running it has.
 */
async function fixture(files, { base = {}, commit = true, config = {} } = {}) {
  const dir = join(root, `case-${++n}`);
  await mkdir(dir, { recursive: true });

  const write = async (path, content) => {
    const file = resolve(dir, path);
    if (content === null) return rm(file);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  };

  await git(dir, ["init", "-q", "-b", "main"]);
  await write("seed", "base\n");
  for (const [path, content] of Object.entries(base)) {
    await write(path, content);
  }
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-q", "--no-verify", "-m", "chore: seed"]);

  await git(dir, ["checkout", "-q", "-b", "topic"]);
  const changes = Array.isArray(files)
    ? files.map((path) => [path, "changed\n"])
    : Object.entries(files);
  for (const [path, content] of changes) {
    await write(path, content);
  }
  if (commit) {
    await git(dir, ["add", "-A"]);
    await git(dir, ["commit", "-q", "--no-verify", "-m", "chore: change"]);
  }
  for (const [key, value] of Object.entries(config)) {
    await git(dir, ["config", key, value]);
  }
  return dir;
}

/** Grade a diff — `fixture` says what `files` and the options mean. */
async function grade(files, options) {
  const dir = await fixture(files, options);

  // Same stripped environment: the rubric runs its own git with `cwd: repoRoot`,
  // and an inherited `GIT_DIR` would point every one of those reads at the repo
  // this suite happens to be running inside rather than at the fixture.
  const { stdout } = await run(
    process.execPath,
    [RUBRIC, "--repo", dir, "--base", "main", "--format", "json"],
    { maxBuffer: 16 * 1024 * 1024, env: HERMETIC_ENV },
  );
  return JSON.parse(stdout);
}

const ruleIds = (result) => result.reasons.map((r) => r.id);
const evidenceFor = (result, id) =>
  result.reasons.find((r) => r.id === id)?.evidence ?? [];

describe("agent instruction grades as review policy", () => {
  it("grades the root CLAUDE.md 🔴 high, citing it by path", async () => {
    const result = await grade(["CLAUDE.md"]);

    assert.equal(result.tier, "high");
    assert.ok(
      ruleIds(result).includes("review-policy"),
      `expected review-policy to fire, got: ${ruleIds(result).join(", ") || "no rules"}`,
    );
    assert.deepEqual(evidenceFor(result, "review-policy"), ["CLAUDE.md"]);
  });

  it("says nothing about the path being unrecognised", async () => {
    // The state this replaced: no rule matched, so CLAUDE.md fell through to
    // "paths the rubric doesn't recognise (medium until one of us classifies
    // them)" — whose printed advice is to add the path to LOW_SHAPED, i.e. to
    // the list documented as harmless. Being cited by a rule is what keeps that
    // advice off a file that is anything but.
    const result = await grade(["CLAUDE.md"]);

    assert.deepEqual(result.unrecognised, []);
    assert.ok(!result.shape.includes("unrecognised"));
  });

  it("grades a nested CLAUDE.md the same — the anchor is the basename", async () => {
    // None exists today. The rule is anchored this way because Claude Code loads
    // a nested CLAUDE.md for the subtree it sits in, with the same force as the
    // root one, so the day somebody adds `packages/extension/CLAUDE.md` it must
    // not arrive graded as an unclassified path.
    const result = await grade(["packages/extension/CLAUDE.md"]);

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "review-policy"), [
      "packages/extension/CLAUDE.md",
    ]);
  });

  it("is not switched off by a capitalisation slip", async () => {
    // On macOS and Windows the read still resolves, so `Claude.md` keeps every
    // bit of its authority over agent sessions while a case-sensitive pattern
    // silently stops matching it. Same failure the `breaking` rule was fixed for
    // when `feat!:` fired and `Feat!:` did not.
    const result = await grade(["Claude.md"]);

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "review-policy"), ["Claude.md"]);
    assert.equal(result.ci.code, false);
  });

  it("grades it the same as the .claude/ skills it shares authority with", async () => {
    // The reason this file's classification is worth a test at all: the two
    // carry the same kind of authority over how agents behave here, and graded
    // apart, the one that is easier to edit is the one that gets less review.
    const skill = await grade([".claude/skills/pr/SKILL.md"]);
    const claudeMd = await grade(["CLAUDE.md"]);

    assert.equal(claudeMd.tier, skill.tier);
    assert.deepEqual(ruleIds(claudeMd), ruleIds(skill));
  });
});

describe("the basename anchor does not spread", () => {
  it("leaves ordinary root docs 🟢 low", async () => {
    const result = await grade(["README.md"]);

    assert.equal(result.tier, "low");
    assert.deepEqual(result.reasons, []);
    assert.ok(result.shape.includes("root docs"));
  });

  it("leaves a doc that merely contains the word 🟢 low", async () => {
    // `(^|/)CLAUDE\.md$` rather than a bare `CLAUDE\.md`: without both anchors a
    // note about the file grades as the file.
    const result = await grade(["docs/my-CLAUDE.md", "docs/CLAUDE.md.bak.md"]);

    assert.equal(result.tier, "low");
    assert.deepEqual(result.reasons, []);
  });
});

describe("the CI axis classifies it too", () => {
  it("treats a CLAUDE.md-only diff as inert for the test matrix", async () => {
    // A different question from the tier, and both halves have to name the path:
    // 🔴 high to review, and incapable of changing what any test asserts. Left
    // out of CI_INERT it would run e2e, the example apps and Node 24 over a
    // paragraph of prose.
    const result = await grade(["CLAUDE.md"]);

    assert.equal(result.ci.code, false);
    assert.equal(result.ci.website, false);
    // "the one narrow leg", not "Node 20" — the version floor moves for reasons
    // that have nothing to do with this file, and a test that fails on that bump
    // teaches the person bumping it to edit the expectation without reading it.
    assert.equal(result.ci.matrix.node.length, 1);
  });

  it("still runs everything when real source moves alongside it", async () => {
    const result = await grade(["CLAUDE.md", "packages/core/src/index.ts"]);

    assert.equal(result.ci.code, true);
    assert.equal(result.tier, "high");
  });
});

// Trimmed to the shape of the real files. What matters is which lines sit at
// column 0, because that is what git reports as the declaration a hunk is in.
const NATIVE_TREE_PATH = "packages/browser/src/native-tree.ts";
const NATIVE_TREE = `/**
 * The native producer.
 */
const DOM_ATTR_ALLOWLIST = new Set([
  "role",
  "href",
  "placeholder",
]);

export function allowlistAttributes(flat: string[]): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (let i = 0; i + 1 < flat.length; i += 2) {
    if (DOM_ATTR_ALLOWLIST.has(flat[i])) attributes[flat[i]] = flat[i + 1];
  }
  return attributes;
}

/**
 * Build the tree from CDP's flat node list.
 */
export function buildNativeTree(nodes: RawNode[]): NativeNode[] {
  // One pass over CDP's flat list; parents arrive before their children.
  return nodes.map((node) => ({
    id: node.nodeId,
    attributes: allowlistAttributes(node.attributes ?? []),
  }));
}
`;

const DOM_EXTRACTOR_PATH = "packages/core/src/extraction/dom-extractor.ts";
const DOM_EXTRACTOR = `const SENSITIVE_AUTOCOMPLETE_TOKENS: ReadonlySet<string> = new Set([
  "current-password",
  "cc-number",
]);

export function isSensitiveField(element: Element): boolean {
  if (element.getAttribute("type") === "password") return true;
  const tokens = (element.getAttribute("autocomplete") ?? "").split(/\\s+/);
  return tokens.some((t) => SENSITIVE_AUTOCOMPLETE_TOKENS.has(t));
}

export function getDescendantText(element: Element): string {
  return element.textContent ?? "";
}
`;

/** Edit one file of the base: `[path, content, from, to]` → a graded diff. */
const gradeEdit = (path, content, from, to) => {
  assert.ok(content.includes(from), `fixture has no ${JSON.stringify(from)}`);
  return grade(
    { [path]: content.replace(from, to) },
    { base: { [path]: content } },
  );
};

describe("field-value redaction (R1) grades as a redaction boundary", () => {
  it("grades widening the native allowlist 🔴 high, though no changed line names it", async () => {
    // The shape a real leak takes. A PR here once added two entries to
    // DOM_ATTR_ALLOWLIST, and its whole diff under `-U0` was two indented
    // string literals — nothing on a changed line names the allowlist, so a
    // rule reading only changed lines cannot see it. Git's hunk header can:
    // it names the declaration the hunk sits inside. Add `"value"` here and
    // the `dom` facet carries a field's `value` attribute into CLI and MCP
    // output — which React keeps in sync with what the user typed.
    const result = await gradeEdit(
      NATIVE_TREE_PATH,
      NATIVE_TREE,
      `  "placeholder",\n`,
      `  "placeholder",\n  "value",\n`,
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${NATIVE_TREE_PATH} → DOM_ATTR_ALLOWLIST`,
    ]);
  });

  it("grades routing around allowlistAttributes 🔴 high — the removal side counts", async () => {
    // Same reasoning as removing a `redactUrl()` call: taking the gate out is
    // the most direct way to bring the leak back, and the only trace of it in
    // the diff is the `-` line.
    const result = await gradeEdit(
      NATIVE_TREE_PATH,
      NATIVE_TREE,
      `allowlistAttributes(node.attributes ?? [])`,
      `Object.fromEntries(pairs(node.attributes ?? []))`,
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${NATIVE_TREE_PATH} → allowlistAttributes`,
    ]);
  });

  it("grades an edit inside isSensitiveField 🔴 high — the DOM producer's gate", async () => {
    // Dropping the password check names nothing but the attribute it tested.
    const result = await gradeEdit(
      DOM_EXTRACTOR_PATH,
      DOM_EXTRACTOR,
      `  if (element.getAttribute("type") === "password") return true;\n`,
      ``,
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${DOM_EXTRACTOR_PATH} → isSensitiveField`,
    ]);
  });
});

describe("field-value redaction covers each producer's own allowlists", () => {
  it("grades literal-only edits to KEY_ATTRIBUTES and NATIVE_AX_AUTHOR_NAMED_ROLES 🔴 high", async () => {
    // The DOM producer's twin of DOM_ATTR_ALLOWLIST, and the first tier of the
    // native producer's defence against promoting a typed value into a field's
    // name. Both are string literals in a Set or array, so the hunk header is
    // the only place either name appears — the same shape as the allowlist
    // case above, one producer over.
    const keyAttrs = `export const KEY_ATTRIBUTES = [\n  "id",\n  "role",\n];\n`;
    const authorNamed = `export const NATIVE_AX_AUTHOR_NAMED_ROLES: ReadonlySet<string> = new Set([\n  "image",\n  "combobox",\n  "textbox",\n]);\n`;
    const keyAttrsPath = "packages/core/src/extraction/dom-extractor.ts";
    const authorNamedPath = "packages/core/src/native/ax-vocabulary.ts";
    const result = await grade(
      {
        [keyAttrsPath]: keyAttrs.replace(
          `  "role",\n`,
          `  "role",\n  "value",\n`,
        ),
        [authorNamedPath]: authorNamed.replace(`  "combobox",\n`, ``),
      },
      { base: { [keyAttrsPath]: keyAttrs, [authorNamedPath]: authorNamed } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${keyAttrsPath} → KEY_ATTRIBUTES`,
      `${authorNamedPath} → NATIVE_AX_AUTHOR_NAMED_ROLES`,
    ]);
  });
});

describe("field-value redaction covers the extension's page-text reads", () => {
  it("grades letting a textarea's text back into a live region or an editor 🔴 high", async () => {
    // A `<textarea>`'s child text is its markup default — for a sensitive
    // field, the secret. The live-region observer sends what it reads to the
    // panel, so either edit puts that secret on the extension's message
    // channel: dropping the tag from core's set names only the set, through
    // the hunk header, and going back to raw `textContent` names only the
    // helper it replaced.
    const textPath = "packages/core/src/extraction/dom-extractor.ts";
    const text = `const CONTROL_TEXT_TAGS: ReadonlySet<string> = new Set([\n  "select",\n  "textarea",\n  "datalist",\n]);\n`;
    const contentPath = "packages/extension/src/content.ts";
    const content = `for (const region of regions) {\n  const text = pageText(region, { announced: true }).trim();\n  send(text);\n}\n`;
    const result = await grade(
      {
        [textPath]: text.replace(`  "textarea",\n`, ``),
        [contentPath]: content.replace(
          `pageText(region, { announced: true })`,
          `(region.textContent || "")`,
        ),
      },
      { base: { [textPath]: text, [contentPath]: content } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${textPath} → CONTROL_TEXT_TAGS`,
      `${contentPath} → pageText`,
    ]);
  });
});

describe("field-value redaction covers the names around a sensitive field", () => {
  it("grades loosening core's name rule, by its renamed and new names, 🔴 high", async () => {
    // A field's value in another node's name: an empty field gives nothing
    // away, so widening "empty" withholds less, and the renamed value test
    // decides what a field holds at all. Each edit names only its gate.
    const rulePath = "packages/core/src/native/value-regions.ts";
    const rule = `export function carriesAXValue(raw) {\n  return nonEmptyAXText(raw.value?.value) !== undefined;\n}\n\nexport function givesValueAway(field, byId) {\n  return field.ignored === true || holdsContent(field, byId, false);\n}\n`;
    const result = await grade(
      {
        [rulePath]: rule
          .replace(
            "nonEmptyAXText(raw.value?.value) !== undefined",
            'typeof raw.value?.value === "string"',
          )
          .replace("field.ignored === true || ", ""),
      },
      { base: { [rulePath]: rule } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${rulePath} → carriesAXValue, givesValueAway, holdsContent`,
    ]);
  });

  it("still grades loosening the normalizer's own carriesValue 🔴 high", async () => {
    // A different function from carriesAXValue: the normalizer's rule that a
    // node holding a value never lends its text to a name.
    const normPath = "packages/core/src/native/ax-normalize.ts";
    const norm = `function carriesValue(node) {\n  return nonEmptyAXText(node.value?.value) !== undefined;\n}\n`;
    const result = await grade(
      { [normPath]: norm.replace("!== undefined", "=== null") },
      { base: { [normPath]: norm } },
    );
    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${normPath} → carriesValue`,
    ]);
  });

  it("grades narrowing which fields the extension hands that rule 🔴 high", async () => {
    // Drop the mask from the extension's roots, or stop looking inside a
    // target that hides an ignored node, and a password's length or a hidden
    // card's number names the node around it again.
    const corePath = "packages/extension/src/native/native-core.ts";
    const core = `function nameWithholdingRoots(rawNodes, withheld) {\n  const roots = new Set(withheld);\n  for (const raw of rawNodes) {\n    if (isNativePasswordMask(raw.value?.value)) roots.add(raw.nodeId);\n  }\n  return [...roots];\n}\n\nfunction hidesUnreadNode(target, byId, read) {\n  return target.ignored === true || anyChildIgnored(target, byId, read);\n}\n`;
    const result = await grade(
      {
        [corePath]: core
          .replace(
            "    if (isNativePasswordMask(raw.value?.value)) roots.add(raw.nodeId);\n",
            "",
          )
          .replace("target.ignored === true || ", ""),
      },
      { base: { [corePath]: core } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${corePath} → nameWithholdingRoots, isNativePasswordMask, hidesUnreadNode`,
    ]);
  });
});

describe("field-value redaction covers the extension's option picker", () => {
  it("grades marking a withheld select's current option, or naming the choice, 🔴 high", async () => {
    // A sensitive select's chosen option IS its value. Letting the picker
    // mark it, or the feedback name it, puts the value on screen: either
    // edit names only the gate it loosens.
    const gatePath = "packages/extension/src/native/native-actions.ts";
    const gate = `export function pickerCurrentOption(select, options) {\n  if (select.valueWithheld !== false) return undefined;\n  return options.find((o) => o.states?.selected === true);\n}\n`;
    const feedbackPath = "packages/extension/src/sidepanel/action-feedback.ts";
    const feedback = `export function describeSelection(field, option, valueWithheld) {\n  return valueWithheld ? \`Selected an option in \${field}\` : \`Selected: \${option}\`;\n}\n`;
    const result = await grade(
      {
        [gatePath]: gate.replace(
          "  if (select.valueWithheld !== false) return undefined;\n",
          "",
        ),
        [feedbackPath]: feedback.replace(
          "valueWithheld ? `Selected an option in ${field}` : ",
          "",
        ),
      },
      { base: { [gatePath]: gate, [feedbackPath]: feedback } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${gatePath} → pickerCurrentOption`,
      `${feedbackPath} → describeSelection`,
    ]);
  });

  it("grades narrowing the states withheld where a sensitive field's choice is made 🔴 high", async () => {
    // An option's `selected` under a sensitive select names the value, and a
    // menu item's `checked` in its popup. Both producers read the one rule,
    // so narrowing it is the leak.
    const rulePath = "packages/core/src/extraction/sensitivity.ts";
    const rule =
      `export function isChoiceState(state: string, role: string): boolean {\n` +
      `  if (state === "checked") return CHOICE_ITEM_ROLES.has(role);\n` +
      `  return state === "selected" || state === "pressed";\n}\n`;
    const result = await grade(
      { [rulePath]: rule.replace(' || state === "pressed"', "") },
      { base: { [rulePath]: rule } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${rulePath} → isChoiceState`,
    ]);
  });

  it("grades narrowing what a sensitive field controls 🔴 high", async () => {
    // An ARIA combobox's listbox isn't its descendant; the region it
    // controls is withheld through `controlledRegion`, so stopping that walk
    // short is the leak.
    const corePath = "packages/extension/src/native/native-core.ts";
    const core = `export function controlledRegion(raw, rawNodes, keptIds) {\n  for (const childId of node.childIds ?? []) stack.push(childId);\n}\n`;
    const result = await grade(
      { [corePath]: core.replace("stack.push(childId)", "void childId") },
      { base: { [corePath]: core } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${corePath} → controlledRegion`,
    ]);
  });

  it("grades loosening the native verdict's fail-closed flag 🔴 high", async () => {
    const corePath = "packages/extension/src/native/native-core.ts";
    const core = `export function fieldValueWithheld(read) {\n  return !(read.classified === true && read.sensitive !== true);\n}\n`;
    const result = await grade(
      {
        [corePath]: core.replace("read.classified === true && ", ""),
      },
      { base: { [corePath]: core } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${corePath} → fieldValueWithheld`,
    ]);
  });
});

describe("field-value redaction covers what a withheld field withholds above it", () => {
  it("grades narrowing the climb, the fields it climbs from or the walk's markup 🔴 high", async () => {
    // The in-page read can't see into a closed shadow root, so a custom
    // textbox around a password there is withheld outside the page: every
    // candidate a withheld field sits in (`withholdAboveWithheld`), up
    // Chromium's tree (core's `valueRegions`, by `nativeAncestry`) from the
    // fields `withheldFields` gathers, among them what stands in for one
    // (core's `fieldStandIns`) but no part of a field's own internals (core's
    // `opensFieldInternals`), and every element the document has one in
    // (`holdsSensitive`, from `fieldInternals`'s walk, by the markup
    // `isSensitiveMarkup` reads over `FIELD_TAGS`). Each edit below leaves
    // such a host unwithheld, and none names the in-page gate.
    const extension = "packages/extension/src/native/native-core.ts";
    const extensionBase = [
      `const FIELD_TAGS = new Set(["input", "textarea", "select"]);`,
      ``,
      `function isSensitiveMarkup(node) {`,
      `  const tag = node.localName ?? "";`,
      `  if (!FIELD_TAGS.has(tag)) return false;`,
      `  return hasSensitiveAttribute(node, tag);`,
      `}`,
      ``,
      `async function fieldInternals(transport) {`,
      `  const found = await walk(transport);`,
      `  return { ...found, holdsSensitive: climb(found) };`,
      `}`,
      ``,
      `export function withheldFields(reads, standIns, rawNodes) {`,
      `  return new Set([...rootsOf(reads), ...idsOf(standIns), ...markedIn(rawNodes)]);`,
      `}`,
      ``,
      `export function withholdAboveWithheld(reads, byNodeId, fields, elements) {`,
      `  markEach(reads, climbFrom(fields, byNodeId), elements);`,
      `}`,
      ``,
    ].join("\n");
    const core = "packages/core/src/native/value-regions.ts";
    const coreBase = [
      `export function* nativeAncestry(raw, byId) {`,
      `  for (let cur = raw; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) {`,
      `    yield cur;`,
      `  }`,
      `}`,
      ``,
      `export function fieldStandIns(index, hostOf) {`,
      `  return topmostInternals(index, hostOf);`,
      `}`,
      ``,
      `export function opensFieldInternals(tag, type) {`,
      `  return type === "user-agent" && isFieldHost(tag);`,
      `}`,
      ``,
    ].join("\n");
    const result = await grade(
      {
        [extension]: extensionBase
          .replace(`"input", "textarea", "select"`, `"input", "textarea"`)
          .replace(
            `  return hasSensitiveAttribute(node, tag);`,
            `  return false;`,
          )
          .replace(`holdsSensitive: climb(found)`, `holdsSensitive: new Set()`)
          .replace(`...idsOf(standIns), `, ``)
          .replace(`climbFrom(fields, byNodeId)`, `new Set()`),
        [core]: coreBase
          .replace(
            `cur = cur.parentId ? byId.get(cur.parentId) : undefined`,
            `cur = undefined`,
          )
          .replace(`  return topmostInternals(index, hostOf);`, `  return [];`)
          .replace(`isFieldHost(tag)`, `tag !== "slot"`),
      },
      { base: { [extension]: extensionBase, [core]: coreBase } },
    );
    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction").sort(), [
      `${core} → nativeAncestry, fieldStandIns, opensFieldInternals`,
      `${extension} → FIELD_TAGS, isSensitiveMarkup, fieldInternals, holdsSensitive, withheldFields, withholdAboveWithheld`,
    ]);
  });
});

describe("field-value redaction covers selecting an option row", () => {
  it("grades naming a withheld select's option from its row 🔴 high", async () => {
    // A sensitive select's chosen option IS its value: the feedback after a
    // row's own Select must name only the field.
    const path = "packages/extension/src/sidepanel/native-feedback.ts";
    const base = `export function selectFeedback(option, nodes) {\n  const withheld = ownerWithholds(option, nodes);\n  return describeSelection(fieldName(option, nodes), option.name, withheld);\n}\n`;
    const result = await grade(
      {
        [path]: base.replace(
          "const withheld = ownerWithholds(option, nodes);",
          "const withheld = false;",
        ),
      },
      { base: { [path]: base } },
    );
    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${path} → selectFeedback`,
    ]);
  });
});

describe("field-value redaction covers the native edit box", () => {
  it("grades unmasking a withheld field's edit box 🔴 high", async () => {
    // An empty password reads no `[redacted]`, so an edit box masked by
    // `redacted` alone shows the password as it is typed. The edit names
    // only the gate it narrows.
    const path = "packages/extension/src/native/native-actions.ts";
    const base = `export function masksRetype(node) {\n  return node.redacted === true || node.valueWithheld !== false;\n}\n`;
    const result = await gradeEdit(
      path,
      base,
      " || node.valueWithheld !== false",
      "",
    );
    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${path} → masksRetype`,
    ]);
  });
});

describe("field-value redaction covers the redactInput strict mode", () => {
  it("grades narrowing strictValueRoots or dropping the switch 🔴 high", async () => {
    // Under `redactInput` the native producer withholds all an editing root
    // holds, and `strictValueRoots` decides which roots count. Deleting a kind
    // of root puts that editor's text back in the output, and the deleted line
    // names only what it tested — the hunk header carries the gate. The CLI
    // side is the switch itself: stop passing it through and the flag is
    // accepted and does nothing.
    const strictPath = "packages/browser/src/native-tree.ts";
    const strict = `export function strictValueRoots(raw: RawNode[]): Set<string> {\n  const roots = new Set<string>();\n  for (const node of raw) {\n    if (isEditingRoot(node)) roots.add(node.nodeId);\n    if (node.value) roots.add(node.nodeId);\n  }\n  return roots;\n}\n`;
    const cliPath = "packages/cli/src/commands/tree.ts";
    const cli = `export async function runTree(page: Page, opts: Options) {\n  const tree = await readNative(page, { redactInput: opts.redactInput });\n  return render(tree);\n}\n`;
    const result = await grade(
      {
        [strictPath]: strict.replace(
          `    if (isEditingRoot(node)) roots.add(node.nodeId);\n`,
          ``,
        ),
        [cliPath]: cli.replace(
          `readNative(page, { redactInput: opts.redactInput })`,
          `readNative(page, {})`,
        ),
      },
      { base: { [strictPath]: strict, [cliPath]: cli } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${strictPath} → strictValueRoots`,
      `${cliPath} → redactInput`,
    ]);
  });
});

describe("field-value redaction covers the DOM producer's flat tree", () => {
  it("grades dropping the <textarea> guard from flatChildNodes 🔴 high", async () => {
    // A <textarea>'s child text is its markup default, and for a sensitive
    // field that default is the secret. Every DOM-producer text walk — a
    // node's text preview, an ancestor's, a name or a description by
    // reference — reads children through `flatChildNodes`, so this one line
    // keeps it out of the tree, and deleting it names nothing but the guard.
    const path = "packages/core/src/extraction/flat-tree.ts";
    const flatTree = `export function flatChildNodes(node: Node): Node[] {\n  if (isTextarea(node)) return [];\n  if (isClosedDetails(node)) return summaryOf(node);\n  return [...node.childNodes];\n}\n`;
    const result = await gradeEdit(
      path,
      flatTree,
      `  if (isTextarea(node)) return [];\n`,
      ``,
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${path} → isTextarea`,
    ]);
  });
});

describe("field-value redaction covers the in-page tree's edit box", () => {
  it("grades dropping a field state's withheld flag 🔴 high", async () => {
    // A card field is a text input, so its edit box hides what is typed only
    // because its field state says the value is withheld. The edit names no
    // gate on a changed line, only in the hunk's header.
    const path = "packages/extension/src/field-state.ts";
    const base = `export function computeFieldState(el) {\n  const sensitive = classify(el);\n  return {\n    value: sensitive ? "" : el.value,\n    ...(sensitive ? { valueWithheld: true } : {}),\n  };\n}\n`;
    const result = await gradeEdit(
      path,
      base,
      `    ...(sensitive ? { valueWithheld: true } : {}),\n`,
      ``,
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${path} → computeFieldState`,
    ]);
  });

  it("grades unmasking a withheld field's edit box 🔴 high", async () => {
    const path = "packages/extension/src/sidepanel/InputPanel.tsx";
    const base = `export function domTextInputState(nodeId, label, field) {\n  const withheld = field.valueWithheld === true;\n  return {\n    inputType: withheld ? "password" : field.type,\n  };\n}\n`;
    const result = await gradeEdit(
      path,
      base,
      `withheld ? "password" : field.type`,
      `field.type`,
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${path} → domTextInputState`,
    ]);
  });
});

describe("field-value redaction stays on the gates, not the files", () => {
  it("leaves an unrelated comment edit in native-tree.ts 🟡 medium", async () => {
    // Why this rule matches the gates by name rather than native-tree.ts by
    // path: most of that file builds the tree, and the gates it holds are one
    // of four places R1 is enforced — the DOM producer, the extension's native
    // path and the act path's echo mask are the others. A path rule fires on
    // this edit and misses all three.
    const result = await gradeEdit(
      NATIVE_TREE_PATH,
      NATIVE_TREE,
      `// One pass over CDP's flat list; parents arrive before their children.`,
      `// A single pass over CDP's flat list — parents always precede children.`,
    );

    assert.equal(result.tier, "medium");
    assert.deepEqual(ruleIds(result), ["published-src"]);
  });

  it("does not attribute a new declaration to the gate it was appended after", async () => {
    // A hunk header names the nearest column-0 line ABOVE the hunk, which is
    // not always a declaration the hunk is inside: a new top-level block
    // inserted after `isSensitiveField` is reported under it. Trusting the
    // header only when the hunk's first changed line is indented is what keeps
    // a neighbour of a gate from grading as the gate.
    const result = await gradeEdit(
      DOM_EXTRACTOR_PATH,
      DOM_EXTRACTOR,
      `}\n\nexport function getDescendantText`,
      `}\n\n/**\n * Tags that end a line of collapsed text.\n */\nexport const LINE_BREAKING_TAGS = ["br", "hr"];\n\nexport function getDescendantText`,
    );

    assert.equal(result.tier, "medium");
    assert.deepEqual(ruleIds(result), ["published-src"]);
  });

  it("does not attribute a docblock to the gate above it", async () => {
    // The same trap one space in: ` * …` is indented, but it is a top-level
    // JSDoc line, and the column-0 line above it is the gate that ends just
    // before — `}` and `/**` are never a hunk header. In the real file that
    // put `nativeAXView`'s docblock under `redactedName`.
    const result = await gradeEdit(
      NATIVE_TREE_PATH,
      NATIVE_TREE,
      ` * Build the tree from CDP's flat node list.`,
      ` * Build the tree from Chromium's flat AX node list.`,
    );

    assert.equal(result.tier, "medium");
    assert.deepEqual(ruleIds(result), ["published-src"]);
  });
});

describe("the code scan cannot be switched off by where it runs", () => {
  it("reads through git config that reshapes diff output", async () => {
    // The parse needs `a/` `b/` prefixes and a bare `diff --git` line. Before
    // the rubric pinned its diff format, `diff.mnemonicPrefix` (`c/` `w/`)
    // or `color.diff=always` on the author's machine left the code scan
    // empty: this same allowlist edit graded 🟡 locally and 🔴 in CI.
    const edit = [`  "placeholder",\n`, `  "placeholder",\n  "value",\n`];
    for (const config of [
      { "diff.mnemonicPrefix": "true" },
      { "diff.noprefix": "true" },
      { "color.diff": "always", "color.ui": "always" },
    ]) {
      const result = await grade(
        { [NATIVE_TREE_PATH]: NATIVE_TREE.replace(...edit) },
        { base: { [NATIVE_TREE_PATH]: NATIVE_TREE }, config },
      );
      assert.equal(result.tier, "high", JSON.stringify(config));
      assert.deepEqual(
        evidenceFor(result, "field-value-redaction"),
        [`${NATIVE_TREE_PATH} → DOM_ATTR_ALLOWLIST`],
        JSON.stringify(config),
      );
    }
  });

  it("reads through a -diff attribute that makes a gate binary", async () => {
    // "Binary files differ" has no lines to scan. With the attribute already
    // on the base, a PR widening the allowlist showed nothing to either
    // redaction rule — so the diff is forced to text.
    const edit = [`  "placeholder",\n`, `  "placeholder",\n  "value",\n`];
    const result = await grade(
      { [NATIVE_TREE_PATH]: NATIVE_TREE.replace(...edit) },
      {
        base: {
          [NATIVE_TREE_PATH]: NATIVE_TREE,
          "packages/browser/src/.gitattributes": "native-tree.ts -diff\n",
        },
      },
    );

    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${NATIVE_TREE_PATH} → DOM_ATTR_ALLOWLIST`,
    ]);
  });

  it("grades a nested .gitattributes 🔴 high, like the root one", async () => {
    const result = await grade(["packages/browser/src/.gitattributes"]);

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "verification-machinery"), [
      "packages/browser/src/.gitattributes",
    ]);
  });

  it("reads a path git has to quote, instead of refusing to grade", async () => {
    // A `"` in a path makes git C-quote the `diff --git` header, which the
    // plain `a/… b/…` parse can't read — and an unreadable section stops the
    // whole run, on purpose. So the quoted form has to parse, or one oddly
    // named file wedges every future run on the PR.
    //
    // Built with plumbing because Windows can't create the file on disk. The
    // path never reaches the working tree, so the rubric sees it deleted —
    // every base line on the `-` side, which is enough to prove the parse.
    const dir = join(root, `case-${++n}`);
    await mkdir(dir, { recursive: true });
    await git(dir, ["init", "-q", "-b", "main"]);
    // On by default on Windows, where it refuses a `"` in any index path.
    await git(dir, ["config", "core.protectNTFS", "false"]);
    const blob = join(dir, "blob");
    await writeFile(blob, NATIVE_TREE);
    const { stdout: sha } = await run("git", ["hash-object", "-w", blob], {
      cwd: dir,
      env: HERMETIC_ENV,
    });
    const odd = 'packages/browser/src/native"tree.ts';
    await git(dir, [
      "update-index",
      "--add",
      "--cacheinfo",
      `100644,${sha.trim()},${odd}`,
    ]);
    await git(dir, ["commit", "-q", "--no-verify", "-m", "chore: seed"]);
    await git(dir, ["checkout", "-q", "-b", "topic"]);

    const { stdout } = await run(
      process.execPath,
      [RUBRIC, "--repo", dir, "--base", "main", "--format", "json"],
      { env: HERMETIC_ENV },
    );

    assert.deepEqual(evidenceFor(JSON.parse(stdout), "field-value-redaction"), [
      `${odd} → DOM_ATTR_ALLOWLIST, allowlistAttributes`,
    ]);
  });

  it("reads a new file before it is committed", async () => {
    // `git diff` cannot see an untracked file, and `pnpm pr:risk` is meant to
    // be run before the commit exists.
    const result = await grade(
      { "packages/browser/src/field-gate.ts": NATIVE_TREE },
      { commit: false },
    );

    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      "packages/browser/src/field-gate.ts → DOM_ATTR_ALLOWLIST, allowlistAttributes",
    ]);
  });

  it("does not scan the rubric's own tests, which must name every gate", async () => {
    // `excludeSelf` exists because a rule listing the names it hunts matches
    // its own source. These tests have to write those names into fixtures, so
    // without the exclusion every PR touching them carries a bullet per gate.
    const result = await grade({
      "scripts/pr-risk.test.mjs": `const gates = ["isSensitiveField", "redactUrl"];\n`,
    });

    assert.deepEqual(ruleIds(result), ["verification-machinery"]);
  });
});

describe("a boundary name counts with a prefix or a suffix", () => {
  it("catches redactUrlsIn and NATIVE_REDACTED_VALUE, which a word boundary missed", async () => {
    // `redactUrlsIn` is this repo's own bulk URL redaction, called on every
    // error message the MCP server and the CLI daemon print. The boundary
    // this replaced blocked any alphanumeric suffix and any `_` prefix, so
    // deleting that call — or blanking the extension's redaction sentinel —
    // graded no higher than any other source edit.
    const server = `export function errorText(message: string): string {\n  return redactUrlsIn(message);\n}\n`;
    const core = `export const NATIVE_REDACTED_VALUE = "[redacted]";\n`;
    const result = await grade(
      {
        "packages/mcp/src/server.ts": server.replace(
          "redactUrlsIn(message)",
          "message",
        ),
        "packages/extension/src/native/native-core.ts": core.replace(
          `"[redacted]"`,
          `""`,
        ),
      },
      {
        base: {
          "packages/mcp/src/server.ts": server,
          "packages/extension/src/native/native-core.ts": core,
        },
      },
    );

    assert.deepEqual(evidenceFor(result, "secrets-and-redaction"), [
      "packages/mcp/src/server.ts → redactUrl",
    ]);
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      "packages/extension/src/native/native-core.ts → REDACTED_VALUE",
    ]);
  });
});

const REACT_TEST_PATH = "packages/react/src/react.test.tsx";
const REACT_TEST = `import { describe, expect, it } from "vitest";

describe("SemanticPanel", () => {
  it("renders the tree", async () => {
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("tree")).toBeTruthy();
  });
});
`;
const FLAKE_FIX = [
  `await new Promise((r) => setTimeout(r, 50));`,
  `await waitFor(() => screen.getByRole("tree"));`,
];

describe("co-located tests grade as tests, not as published source", () => {
  it("grades a test-only diff inside a published package's src 🟢 low", async () => {
    // The shape of a real flake fix here: one `react.test.tsx`, sleeps swapped
    // for a wait. `published-src` matched it before `LOW_SHAPED` was asked,
    // so it went to a human — while the same edit to a spec under `e2e/`
    // was agent-mergeable. Neither can reach a published artifact.
    const fixture = "packages/core/src/native/__fixtures__/ax-media-form.json";
    const result = await grade(
      {
        [REACT_TEST_PATH]: REACT_TEST.replace(...FLAKE_FIX),
        [fixture]: `{"nodes":[{"role":"slider"}]}\n`,
      },
      { base: { [REACT_TEST_PATH]: REACT_TEST, [fixture]: `{"nodes":[]}\n` } },
    );

    assert.equal(result.tier, "low");
    assert.deepEqual(result.reasons, []);
    assert.deepEqual(result.unrecognised, []);
    // A NESTED `__fixtures__` too — the entry this replaced was anchored to
    // `src/__fixtures__/` and missed the real one under `core/src/native/`.
    assert.deepEqual(result.shape.sort(), ["test fixtures", "tests"]);
    // Low to review is not "skip the suite": a test change has to run.
    assert.equal(result.ci.code, true);
  });

  it("still grades the source beside it 🟡 medium, citing only the source", async () => {
    const result = await grade(
      {
        [REACT_TEST_PATH]: REACT_TEST.replace(...FLAKE_FIX),
        "packages/react/src/index.ts": `export const x = 2;\n`,
      },
      { base: { [REACT_TEST_PATH]: REACT_TEST } },
    );

    assert.equal(result.tier, "medium");
    assert.deepEqual(ruleIds(result), ["published-src"]);
    assert.deepEqual(evidenceFor(result, "published-src"), [
      "packages/react/src/index.ts",
    ]);
  });

  it("still reads a test for redaction gates — the exclusion is by path only", async () => {
    // Dropping the assertion that a password field comes out redacted is a
    // test-only diff, and it is the one that most needs a human. The redaction
    // rules read code wherever it lives, so `published-src` stepping aside
    // leaves them exactly where they were.
    const test = `it("redacts a password", () => {\n  expect(isSensitiveField(pw)).toBe(true);\n});\n`;
    const path = "packages/core/src/extraction/dom-extractor.test.ts";
    const result = await grade(
      { [path]: test.replace(/ {2}expect\(isSensitiveField.*\n/, "") },
      { base: { [path]: test } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "field-value-redaction"), [
      `${path} → isSensitiveField`,
    ]);
  });
});

describe("a named bundler config grades as build config", () => {
  // `tsup --config <file>` takes any name, and three builds that reach users
  // use one: browser's page bundle (injected into every audited page) and
  // timeline recorder (injected while a timeline records), both inlined in
  // cli, mcp and testing, and testing's `/reporter` entries. The rule matched
  // only `tsup.config.*`, so an edit to one of those graded 🟡 medium as a
  // path nobody had classified — under advice to add it to the harmless list.
  for (const path of [
    "packages/browser/tsup.page-bundle.config.ts",
    "packages/browser/tsup.timeline-bundle.config.ts",
    "packages/testing/tsup.reporter.config.ts",
    "packages/browser/tsup.config.ts",
  ]) {
    it(`grades ${path} 🔴 high, citing it`, async () => {
      const result = await grade([path]);

      assert.equal(result.tier, "high");
      assert.deepEqual(evidenceFor(result, "build-config"), [path]);
      assert.deepEqual(result.unrecognised, []);
    });
  }

  for (const path of [
    "packages/browser/vitest.config.ts",
    "packages/browser/vitest.e2e.config.ts",
  ]) {
    it(`does not read ${path} as a vite config`, async () => {
      // `vitest` starts with `vite`, and a name segment is now optional, so
      // this is the near miss a looser pattern would make. Only the rule is
      // asserted, not the tier: what a vitest config grades is not this
      // rule's call.
      const result = await grade([path]);

      assert.ok(
        !ruleIds(result).includes("build-config"),
        `build-config fired on ${path}`,
      );
    });
  }
});

describe("a test switched off or deleted grades 🟡 medium", () => {
  it("catches a skip marker, in src or e2e, in every extension the tests entry accepts", async () => {
    // These pass every check by construction — the suite stays green over the
    // test that stopped running — so CI can't be the review for them.
    // `.spec.mts` because `TEST_FILE` accepts it: before the code scan read
    // `mts`, the same marker there graded 🟢 where `.ts` graded 🟡.
    const e2e = "packages/cli/e2e/tree.spec.mts";
    const spec = `test("prints a tree", async () => {\n  expect(out).toContain("tree");\n});\n`;
    const result = await grade(
      {
        [REACT_TEST_PATH]: REACT_TEST.replace(
          `  it("renders the tree"`,
          `  it.skipIf(process.platform === "win32")("renders the tree"`,
        ).replace(`describe("SemanticPanel"`, `describe.only("SemanticPanel"`),
        [e2e]: spec.replace(
          `  expect(out)`,
          `  test.fixme();\n  ctx.skip();\n  expect(out)`,
        ),
      },
      { base: { [REACT_TEST_PATH]: REACT_TEST, [e2e]: spec } },
    );

    assert.equal(result.tier, "medium");
    assert.deepEqual(ruleIds(result), ["tests-disabled"]);
    assert.deepEqual(evidenceFor(result, "tests-disabled"), [
      `${e2e} → test.fixme, ctx.skip`,
      `${REACT_TEST_PATH} → describe.only, it.skipIf`,
    ]);
  });

  it("catches the destructured skip(), and a Jest __tests__ file with no .test. in its name", async () => {
    // `({ skip }) => skip()` is Vitest's documented in-body form, and has no
    // receiver for a `ctx.skip(` pattern to see. And Jest collects anything
    // under `__tests__/` — `examples/testing-jest` runs under root
    // `pnpm test`, in the `examples/` bucket that grades 🟢 low on its own.
    const jest = "examples/testing-jest/__tests__/matchers.ts";
    const body = `it("matches", () => {\n  expect(tree).toHaveRole("tree");\n});\n`;
    const result = await grade(
      {
        [REACT_TEST_PATH]: REACT_TEST.replace(
          `async () => {\n    await`,
          `async ({ skip }) => {\n    skip();\n    await`,
        ),
        [jest]: body.replace(`it("matches"`, `it.skip("matches"`),
      },
      { base: { [REACT_TEST_PATH]: REACT_TEST, [jest]: body } },
    );

    assert.equal(result.tier, "medium");
    assert.deepEqual(evidenceFor(result, "tests-disabled"), [
      `${jest} → it.skip`,
      `${REACT_TEST_PATH} → skip`,
    ]);
  });

  it("grades a deleted test 🟡 medium, but switching one back on 🟢 low", async () => {
    const skipped = REACT_TEST.replace(`  it(`, `  it.skip(`);
    const gone = "packages/core/src/flatten.test.ts";
    const deleted = await grade(
      { [gone]: null },
      { base: { [gone]: `it("flattens", () => {});\n` } },
    );
    const reenabled = await grade(
      { [REACT_TEST_PATH]: REACT_TEST },
      { base: { [REACT_TEST_PATH]: skipped } },
    );

    assert.equal(deleted.tier, "medium");
    assert.deepEqual(evidenceFor(deleted, "tests-disabled"), [
      `${gone} → deleted`,
    ]);
    // The `-` side of a skip is a test coming back, not going away.
    assert.equal(reenabled.tier, "low");
    assert.deepEqual(reenabled.reasons, []);
  });

  it("grades an example's scripts 🔴 high, though examples/ is low", async () => {
    // `pnpm install` runs every workspace project's install lifecycle, and
    // root `build` runs any example it doesn't exclude — both inside the
    // publish job, which can mint npm's Trusted Publisher token. So a
    // `postinstall` here is agent-mergeable code with publish rights, and the
    // `verify` split around the test suite would mean nothing without this.
    const manifest = "examples/testing-jest/package.json";
    const base = `${JSON.stringify({ name: "x", private: true, scripts: { test: "jest" } })}\n`;
    const scripts = await grade(
      {
        [manifest]: base.replace(`"jest"`, `"jest","postinstall":"node x.mjs"`),
      },
      { base: { [manifest]: base } },
    );
    const deps = await grade(
      {
        [manifest]: base.replace(`"private"`, `"devDependencies":{},"private"`),
      },
      { base: { [manifest]: base } },
    );

    assert.equal(scripts.tier, "high");
    assert.deepEqual(evidenceFor(scripts, "packaging"), [
      `${manifest} → scripts`,
    ]);
    // Nothing else in a private manifest reaches anyone.
    assert.equal(deps.tier, "low");
  });

  it("catches Vitest's options object, which names no runner method", async () => {
    // `it("x", { skip: true }, fn)` switches a test off with nothing for a
    // `.skip` pattern to see. `skip:` counts with any value but `false` (the
    // platform-conditional skip is the realistic one); `only` with `true` alone,
    // because `{ only: "findings" }` is real data in the CLI's tests.
    const result = await grade(
      {
        [REACT_TEST_PATH]: REACT_TEST.replace(
          `  it("renders the tree", async`,
          `  it("renders the tree", { skip: process.platform === "win32" }, async`,
        ).replace(
          `describe("SemanticPanel", ()`,
          `describe("SemanticPanel", { only: true }, ()`,
        ),
      },
      { base: { [REACT_TEST_PATH]: REACT_TEST } },
    );
    const data = await grade(
      {
        [REACT_TEST_PATH]: REACT_TEST.replace(
          `    expect(screen`,
          `    render({ only: "findings", skip: false });\n    expect(screen`,
        ),
      },
      { base: { [REACT_TEST_PATH]: REACT_TEST } },
    );

    assert.deepEqual(evidenceFor(result, "tests-disabled"), [
      `${REACT_TEST_PATH} → { only }, { skip }`,
    ]);
    assert.equal(data.tier, "low");
  });

  it("is not tripped by a property that happens to be called only", async () => {
    // `meta.only` is a real field the snapshot tests assert on. Only a chain
    // that starts at a runner global counts for `only`.
    const result = await grade(
      {
        [REACT_TEST_PATH]: REACT_TEST.replace(
          `    expect(screen`,
          `    expect(artifact.meta.only).toBe("views");\n    expect(screen`,
        ),
      },
      { base: { [REACT_TEST_PATH]: REACT_TEST } },
    );

    assert.equal(result.tier, "low");
  });
});

describe("lint suppressions grade by direction", () => {
  // `eslint-suppressions.json` is what tells ESLint not to report the budget
  // violations that predate the budgets. A count going up passes every check by
  // construction — that is the file's job — so the rubric is the only place
  // such a diff can be seen. A count going down is the prune `pnpm lint` itself
  // demands after a fix.
  const SUPPRESSIONS = "eslint-suppressions.json";
  const json = (value) => JSON.stringify(value, null, 2);
  const BASE = {
    "packages/core/src/a.ts": {
      complexity: { count: 2 },
      "max-params": { count: 1 },
    },
  };

  it("grades a raised count 🔴 high, naming the file, rule and counts", async () => {
    const result = await grade(
      {
        [SUPPRESSIONS]: json({
          "packages/core/src/a.ts": {
            complexity: { count: 3 },
            "max-params": { count: 1 },
          },
        }),
      },
      { base: { [SUPPRESSIONS]: json(BASE) } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SUPPRESSIONS} → packages/core/src/a.ts: complexity 2 → 3`,
    ]);
    assert.deepEqual(result.unrecognised, []);
  });

  it("grades a new file or rule entry 🔴 high", async () => {
    const result = await grade(
      {
        [SUPPRESSIONS]: json({
          ...BASE,
          "packages/core/src/a.ts": {
            ...BASE["packages/core/src/a.ts"],
            "max-depth": { count: 1 },
          },
          "packages/core/src/b.ts": { complexity: { count: 1 } },
        }),
      },
      { base: { [SUPPRESSIONS]: json(BASE) } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SUPPRESSIONS} → packages/core/src/a.ts: max-depth 0 → 1`,
      `${SUPPRESSIONS} → packages/core/src/b.ts: complexity 0 → 1`,
    ]);
  });

  it("grades a prune 🟢 low, as considered rather than unrecognised", async () => {
    const result = await grade(
      {
        [SUPPRESSIONS]: json({
          "packages/core/src/a.ts": { complexity: { count: 1 } },
        }),
      },
      { base: { [SUPPRESSIONS]: json(BASE) } },
    );

    assert.equal(result.tier, "low");
    assert.deepEqual(result.reasons, []);
    assert.deepEqual(result.unrecognised, []);
    assert.ok(result.shape.includes("lint-budget-raised"));
  });

  it("does not grade deleting the file as growth", async () => {
    // Every violation the file held is reported again, so nothing was hidden.
    const result = await grade(
      { [SUPPRESSIONS]: null },
      { base: { [SUPPRESSIONS]: json(BASE) } },
    );

    assert.equal(result.tier, "low");
    assert.deepEqual(result.reasons, []);
  });

  it("fails closed on a file it can't read as counts", async () => {
    const broken = await grade(
      { [SUPPRESSIONS]: "{ not json" },
      { base: { [SUPPRESSIONS]: json(BASE) } },
    );
    assert.equal(broken.tier, "high");
    assert.deepEqual(evidenceFor(broken, "lint-budget-raised"), [
      `${SUPPRESSIONS} on this branch isn't valid JSON`,
    ]);

    // A count that isn't a number must not slip past both `>` and `<=`.
    const notANumber = await grade(
      {
        [SUPPRESSIONS]: json({
          "packages/core/src/a.ts": {
            complexity: { count: "lots" },
            "max-params": { count: 1 },
          },
        }),
      },
      { base: { [SUPPRESSIONS]: json(BASE) } },
    );
    assert.equal(notANumber.tier, "high");
    assert.deepEqual(evidenceFor(notANumber, "lint-budget-raised"), [
      `${SUPPRESSIONS} → packages/core/src/a.ts: complexity 2 → lots`,
    ]);
  });

  // The length budget, which `max-lines` can't ratchet by count: each file
  // already over it is held to its own ceiling, read as a `max-lines` count.
  const LENGTHS = "eslint-file-lengths.json";
  const CEILINGS = {
    "packages/core/src/a.ts": 900,
    "packages/core/src/b.ts": 700,
  };

  it("grades a raised or added file-length ceiling 🔴 high", async () => {
    const result = await grade(
      {
        [LENGTHS]: json({
          ...CEILINGS,
          "packages/core/src/a.ts": 950,
          "packages/core/src/c.ts": 600,
        }),
      },
      { base: { [LENGTHS]: json(CEILINGS) } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${LENGTHS} → packages/core/src/a.ts: max-lines 900 → 950`,
      `${LENGTHS} → packages/core/src/c.ts: max-lines 0 → 600`,
    ]);
    assert.deepEqual(result.unrecognised, []);
  });

  it("grades a lowered or dropped ceiling 🟢 low: it is the prune", async () => {
    const result = await grade(
      { [LENGTHS]: json({ "packages/core/src/a.ts": 850 }) },
      { base: { [LENGTHS]: json(CEILINGS) } },
    );

    assert.equal(result.tier, "low");
    assert.deepEqual(result.reasons, []);
    assert.deepEqual(result.unrecognised, []);
  });

  // The same budget, lifted for one spot instead of one file.
  const SRC = "packages/core/src/x.ts";
  const BODY = "export const f = () => 1;\n";
  const DISABLE = (directive) => `// ${directive}\n${BODY}`;

  it("grades an added disable naming a budget rule 🔴 high", async () => {
    const result = await grade(
      {
        [SRC]: DISABLE(
          "eslint-disable-next-line max-params, complexity -- spec algorithm",
        ),
      },
      { base: { [SRC]: BODY } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SRC} → eslint-disable max-params, complexity`,
    ]);
  });

  it("tells a max-lines disable from a max-lines-per-function one", async () => {
    const result = await grade(
      {
        [SRC]: `/* eslint-disable max-lines */\n${DISABLE("eslint-disable-next-line max-lines-per-function")}`,
      },
      { base: { [SRC]: BODY } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SRC} → eslint-disable max-lines, max-lines-per-function`,
    ]);
  });

  it("does not read the directive's reason as a rule list", async () => {
    const result = await grade(
      {
        [SRC]: DISABLE(
          "eslint-disable-next-line no-console -- keeps complexity down",
        ),
      },
      { base: { [SRC]: BODY } },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  it("does not grade a removed directive", async () => {
    const result = await grade(
      { [SRC]: BODY },
      { base: { [SRC]: DISABLE("eslint-disable-next-line complexity") } },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  // `website/scripts` is linted, budgets included, but grades 🟢 as docs-site
  // paths, so it is where a directive this rule misses would pass unseen.
  const SCRIPT = "website/scripts/x.mjs";

  it("grades a disable with no rule list 🔴 high: it switches off every rule", async () => {
    for (const comment of [
      "// eslint-disable-next-line",
      "/* eslint-disable */",
      "// eslint-disable-line -- legacy",
    ]) {
      const result = await grade(
        { [SCRIPT]: `${BODY.trimEnd()} ${comment}\n` },
        { base: { [SCRIPT]: BODY } },
      );

      assert.equal(result.tier, "high", comment);
      assert.deepEqual(
        evidenceFor(result, "lint-budget-raised"),
        [`${SCRIPT} → eslint-disable (every rule)`],
        comment,
      );
    }
  });

  it("reads a block directive whose rule list continues onto the next line", async () => {
    const result = await grade(
      {
        [SCRIPT]: `/* eslint-disable\n   no-console,\n   complexity -- spec\n */\n${BODY}`,
      },
      { base: { [SCRIPT]: BODY } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("leaves a directive in a test alone: no budget applies there", async () => {
    const TEST = "packages/core/src/x.test.ts";
    const result = await grade(
      { [TEST]: DISABLE("eslint-disable-next-line") },
      { base: { [TEST]: BODY } },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  it("leaves eslint-enable, eslint-env and other rules' disables alone", async () => {
    const result = await grade(
      {
        [SCRIPT]: [
          "/* eslint-env node */",
          "// eslint-disable-next-line no-console",
          "/* eslint-enable complexity */",
          BODY,
        ].join("\n"),
      },
      { base: { [SCRIPT]: BODY } },
    );

    assert.equal(result.tier, "low");
    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  // A `-U0` diff shows only the lines that changed, so an edit to one line of
  // an existing multi-line directive leaves the rest of the comment, opener or
  // closing `*/`, out of the diff. The rubric reads both whole versions.
  const BLOCK = (...list) =>
    `/* eslint-disable\n${list.join("\n")}\n */\n${BODY}`;

  it("sees a budget added to the opener of an existing multi-line directive", async () => {
    const result = await grade(
      { [SCRIPT]: `/* eslint-disable no-console, complexity\n */\n${BODY}` },
      { base: { [SCRIPT]: `/* eslint-disable no-console\n */\n${BODY}` } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("sees a budget added to a middle line of an existing directive", async () => {
    const result = await grade(
      { [SCRIPT]: BLOCK("  no-console,", "  max-depth,", "  eqeqeq") },
      { base: { [SCRIPT]: BLOCK("  no-console,", "  eqeqeq") } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable max-depth`,
    ]);
  });

  it("does not grade a directive that was already there", async () => {
    const result = await grade(
      { [SCRIPT]: `// eslint-disable-next-line complexity\n${BODY}${BODY}` },
      { base: { [SCRIPT]: `// eslint-disable-next-line complexity\n${BODY}` } },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  // Reach, not count: each of these lifts a budget with the number of
  // directives in the file unchanged.
  const NEXT = "// eslint-disable-next-line complexity";
  const G = "export const g = () => 2;\n";

  it("grades a directive that moved onto other code 🔴 high", async () => {
    const result = await grade(
      { [SCRIPT]: `${BODY}${NEXT}\n${G}` },
      { base: { [SCRIPT]: `${NEXT}\n${BODY}${G}` } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  // Code edited under a directive mentions no directive, so these cover the
  // file being read at all as well as how its lines are matched up.
  it("does not grade an edit to the line an unchanged directive covers", async () => {
    const result = await grade(
      { [SCRIPT]: `${NEXT}\nfunction complexityTotal() {}\n${G}` },
      { base: { [SCRIPT]: `${NEXT}\nfunction complexityScore() {}\n${G}` } },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  it("grades code inserted under an unchanged directive 🔴 high", async () => {
    const result = await grade(
      { [SCRIPT]: `${NEXT}\n${G}${BODY}` },
      { base: { [SCRIPT]: `${NEXT}\n${BODY}` } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("grades a directive a deletion leaves on the next code 🔴 high", async () => {
    const result = await grade(
      { [SCRIPT]: `${NEXT}\n${G}` },
      { base: { [SCRIPT]: `${NEXT}\n${BODY}${G}` } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("does not grade an edit to the covered line and the one below it", async () => {
    // Git shows a two-line replacement, which this must not take for a swap.
    const result = await grade(
      {
        [SCRIPT]: `${NEXT}\nfunction f(value) {\n  return value && true;\n}\n`,
      },
      {
        base: {
          [SCRIPT]: `${NEXT}\nfunction f(a) {\n  return a && true;\n}\n`,
        },
      },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  // Two functions, the first with `NEXT` over its `inFirst` lines.
  const TWO = (inFirst, inSecond) =>
    [
      "function first(a, b) {",
      `  ${NEXT}`,
      ...inFirst.map((l) => `  ${l}`),
      "}",
      "function second(a, b) {",
      ...inSecond.map((l) => `  ${l}`),
      "}",
      "",
    ].join("\n");

  it("does not take an untouched copy of the covered line for a move", async () => {
    const result = await grade(
      { [SCRIPT]: TWO(["return a || b;"], ["return a && b;"]) },
      { base: { [SCRIPT]: TWO(["return a && b;"], ["return a && b;"]) } },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  it("does not grade the same edit made to the covered line and a copy", async () => {
    const result = await grade(
      { [SCRIPT]: TWO(["return a || b;"], ["return a || b;"]) },
      { base: { [SCRIPT]: TWO(["return a && b;"], ["return a && b;"]) } },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  it("grades code inserted under a directive as a copy goes elsewhere 🔴 high", async () => {
    // The inserted line is like the deleted copy, but takes over no line.
    const LOG = "console.log(a && b);";
    const result = await grade(
      { [SCRIPT]: TWO(["console.log(a || b);", LOG], []) },
      { base: { [SCRIPT]: TWO([LOG], [LOG]) } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("does not grade a directive moved along with its function, edited", async () => {
    // Enough between the two places that git deletes the pair at the top and
    // adds it at the bottom, so the edited line's own hunk removed nothing.
    const FILLER = [1, 2, 3, 4, 5].map((i) => `export const v${i} = ${i};\n`);
    const compute = (params) =>
      `function compute(${params}) {\n  return a;\n}\n`;
    const result = await grade(
      { [SCRIPT]: `${FILLER.join("")}${NEXT}\n${compute("a, b")}` },
      { base: { [SCRIPT]: `${NEXT}\n${compute("a")}${FILLER.join("")}` } },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  it("grades a function moved in under a directive whose own was deleted 🔴 high", async () => {
    // `computeTax(items, rate)` is most like the deleted `computeTotal` of
    // the lines its hunk removed, but more like its own old line.
    const result = await grade(
      { [SCRIPT]: `${NEXT}\nfunction computeTax(items, rate) {}\n${G}` },
      {
        base: {
          [SCRIPT]: `${NEXT}\nfunction computeTotal(items) {}\n${G}function computeTax(items) {}\n`,
        },
      },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("grades the covered line rewritten beyond recognition 🔴 high", async () => {
    const result = await grade(
      { [SCRIPT]: `${NEXT}\nif (process.env.CI) await main();\n` },
      { base: { [SCRIPT]: `${NEXT}\n${BODY}` } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("grades two edited functions that swapped under a directive 🔴 high", async () => {
    // Git shows a two-line replacement, and each line is most like the other
    // function's old one: `beta` is not an edit of the `alpha` it displaced.
    const result = await grade(
      {
        [SCRIPT]: `${NEXT}\nfunction beta(b, c) {}\nfunction alpha(a, c) {}\n`,
      },
      {
        base: {
          [SCRIPT]: `${NEXT}\nfunction alpha(a) {}\nfunction beta(b) {}\n`,
        },
      },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("grades a covered line moved away, new code left in its place 🔴 high", async () => {
    // One way git can show it: `f` replaced by `h` one for one, and `f`
    // added again below `g`.
    const result = await grade(
      { [SCRIPT]: `${NEXT}\n${H}${G}${BODY}` },
      { base: { [SCRIPT]: `${NEXT}\n${BODY}${G}` } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("grades a one-line disable widened to the rest of the file 🔴 high", async () => {
    const result = await grade(
      { [SCRIPT]: `/* eslint-disable complexity */\n${BODY}` },
      { base: { [SCRIPT]: `${NEXT}\n${BODY}` } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("grades a removed eslint-enable 🔴 high: the region now runs on", async () => {
    const REGION = `/* eslint-disable complexity */\n${BODY}`;
    const result = await grade(
      { [SCRIPT]: `${REGION}${G}` },
      { base: { [SCRIPT]: `${REGION}/* eslint-enable complexity */\n${G}` } },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("does not grade an added eslint-enable: it narrows", async () => {
    const REGION = `/* eslint-disable complexity */\n${BODY}`;
    const result = await grade(
      { [SCRIPT]: `${REGION}/* eslint-enable complexity */\n${G}` },
      { base: { [SCRIPT]: `${REGION}${G}` } },
    );

    assert.ok(!ruleIds(result).includes("lint-budget-raised"));
  });

  // An enable is a directive too, and a multi-line one names its rule on a
  // line that carries no keyword.
  const REGION = `/* eslint-disable complexity */\n${BODY}`;
  const H = "export const h = () => 3;\n";

  it("grades a removed multi-line eslint-enable 🔴 high", async () => {
    const result = await grade(
      { [SCRIPT]: `${REGION}${G}` },
      {
        base: {
          [SCRIPT]: `${REGION}/* eslint-enable\n   complexity\n */\n${G}`,
        },
      },
    );

    assert.equal(result.tier, "high");
    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable complexity`,
    ]);
  });

  it("grades an eslint-enable moved further down 🔴 high: the region grew", async () => {
    const ENABLE = "/* eslint-enable complexity */\n";
    const result = await grade(
      { [SCRIPT]: `${REGION}${G}${ENABLE}${H}` },
      { base: { [SCRIPT]: `${REGION}${ENABLE}${G}${H}` } },
    );

    assert.equal(result.tier, "high");
  });

  it("grades a removed bare eslint-enable as lifting every rule", async () => {
    const result = await grade(
      { [SCRIPT]: `/* eslint-disable */\n${BODY}${G}` },
      {
        base: {
          [SCRIPT]: `/* eslint-disable */\n${BODY}/* eslint-enable */\n${G}`,
        },
      },
    );

    assert.deepEqual(evidenceFor(result, "lint-budget-raised"), [
      `${SCRIPT} → eslint-disable (every rule)`,
    ]);
  });
});

describe("the gate", () => {
  // The Bind step in `pr-risk.yml` decides whether a review label counts; this
  // decides what it buys, and CI runs the base branch's copy so a pull request
  // can't rewrite the verdict on itself. Every case above reads `--format
  // json`, and CI used to waive `risk-override` before ever getting here, so
  // nothing ran this path at all until the Gate started passing `--override`.
  //
  // Two high rules from one diff, so a narrowed override has something to
  // leave standing.
  const HIGH = [".github/workflows/x.yml", "CLAUDE.md"];

  /** Exit code and everything the rubric said, for `HIGH` gated with `args`. */
  async function gate(args) {
    const dir = await fixture(HIGH);
    const argv = [RUBRIC, "--repo", dir, "--base", "main", "--gate", ...args];
    try {
      const { stdout, stderr } = await run(process.execPath, argv, {
        maxBuffer: 16 * 1024 * 1024,
        env: HERMETIC_ENV,
      });
      return { code: 0, said: stdout + stderr };
    } catch (error) {
      return { code: error.code, said: `${error.stdout}${error.stderr}` };
    }
  }

  it("fails a high-risk diff with no deep review on record", async () => {
    const { code, said } = await gate([]);
    assert.equal(code, 1);
    assert.match(said, /High-risk change without a recorded deep review/);
  });

  it("passes it reviewed", async () => {
    assert.equal((await gate(["--reviewed"])).code, 0);
  });

  it("reads no flag out of the title it is handed", async () => {
    // The workflow passes the PR's title, which its author writes. The parser
    // this replaced found `--reviewed` anywhere in argv — including there.
    const { code } = await gate(["--title", "--reviewed"]);
    assert.equal(code, 1);
  });

  it("refuses an override with no reason on record", async () => {
    const { code, said } = await gate(["--override", "--body", "Trust me."]);
    assert.equal(code, 1);
    assert.match(said, /no reason is recorded/);
  });

  it("waives every rule that fired for a reason that names none", async () => {
    const body = "risk-override: the workflow edit is a comment typo";
    assert.equal((await gate(["--override", "--body", body])).code, 0);
  });

  it("waives only the rules a reason names", async () => {
    // What `.claude/skills/pr/SKILL.md` §0 promises, and what CI did not do
    // while it honoured the label itself: one rule named, two fired.
    const narrow = await gate([
      "--override",
      "--body",
      "risk-override: ci-workflows — a comment typo",
    ]);
    assert.equal(narrow.code, 1);
    assert.match(
      narrow.said,
      /waives ci-workflows, but other high rules fired/,
    );
    assert.match(narrow.said, /review-policy/);

    const both = await gate([
      "--override",
      "--body",
      "risk-override: ci-workflows, review-policy — a comment typo",
    ]);
    assert.equal(both.code, 0);
  });
});
