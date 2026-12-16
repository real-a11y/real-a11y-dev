# Decision rubric

How to choose between solutions when an issue leaves more than one open. The
issue-resolver routine decides with this page, triage uses it to word the
decisions it hands over, and any session or person weighing a design here can
use it too. It ranks options. It doesn't replace `CLAUDE.md`, `CONTRIBUTING.md`,
`docs/STABILITY.md` or the ADRs, which still bind.

## What the tools are for

Real A11y exists so that developers, QA and AI agents find real accessibility
problems, the ones a person using assistive technology would hit, before that
person does. A decision is right when it makes the tools better at that. Three
properties follow, and every rule below serves one of them:

- **Truthful.** The tree shows what assistive technology is given: the roles,
  names, states and order the specs define and the browser exposes. A tree
  tidier than the truth hides problems. One noisier than the truth invents them.
- **Actionable.** A finding names the node and says what is wrong in the specs'
  own terms, so its reader can fix the page without reverse-engineering the tool.
- **Trustworthy.** No false positives and no silent gaps. Noise teaches people to
  ignore the tool. A silent gap tells them a page is fine when it isn't. When a
  tool can't answer, it says so.

## The tiebreak order

Apply the rules in order. The first one that settles a question settles it, and
the decision record (below) names that rule.

### 1. Normative spec text

The authority order, highest first:

1. WAI-ARIA 1.2, and 1.3 only for what 1.3 adds
2. AccName 1.2
3. Core-AAM 1.2, HTML-AAM, SVG-AAM
4. ARIA in HTML
5. the WHATWG HTML Standard
6. DPub-ARIA and Graphics-ARIA where they apply
7. the CSS specs, for generated content, `display` and visibility

Two kinds of spec answer two kinds of question, so cite the right one:

- **What a tree shows** follows what user agents must do: the AAMs and AccName.
  Both producers model a user agent.
- **What an audit flags** follows what authors must do: ARIA in HTML and
  WAI-ARIA's author requirements. A rule that fails markup the author
  requirements allow is a false positive, however odd the markup looks.

Quote the sentence that decides. "Should" and "may" leave room, so when a spec
only recommends, say so, and let the next rule finish the job.

### 2. Where the spec leaves it to the browser: Chromium, in the spec's vocabulary

The native tree reports what Chromium gives assistive technology. Two things
follow, and they pull in different directions on purpose:

- **Normalize Chromium's vocabulary.** Blink's internal tokens
  (`DescriptionList`, `InputTime`, `ColorWell`) are its own bookkeeping, not
  what reaches assistive technology. Map them to the computed role the spec
  names (`list`, `html-input-time`, `html-input-color`).
- **Keep Chromium's behaviour.** What Chromium really exposes stays, even when
  it's wrong: a doubled name, a state it forgets. Smoothing it over hides a real
  problem from the person using the tool. Report it as it is.

When it isn't clear which of the two a difference is, check what Chromium hands
the platform accessibility APIs (source.chromium.org), and say what you found.

Where the spec leaves a choice to the user agent and the DOM producer has to
make it, match Chromium and say so in a comment beside the code.

### 3. Truthful output over stable output, while in beta

All six published packages are `0.1.x` betas with few users. So:

- The more truthful output or default wins over an unchanged snapshot. Churn
  that appears exactly where the new information is true is signal. Churn
  anywhere else means the change is wrong or too wide.
- A breaking change is allowed. It takes a `minor` changeset with a
  "Breaking change" section that gives the migration (`docs/STABILITY.md`), and a
  `!` after the commit scope.
- Prefer a clean break to a deprecation shim. Keep a shim only when it is a few
  lines and saves every user a migration step.

### 4. The purpose test, where no spec decides

No accessibility spec covers options, APIs, output formats or reporters. For
those, all four answers have to hold:

- **Who finds what with it?** Name the user (a developer, QA, an agent) and the
  real problem they would find with it that they miss today. If you can't, the
  answer is no.
- **Does it add noise or hide problems?** Either one disqualifies it, unless the
  feature is opt-in and says what it leaves out.
- **Is it this project's ground?** Rule checkers such as axe and Lighthouse catch
  per-element defects well, so don't rebuild one. This project's ground is the
  tree as a whole: structure, names in context, reading and tab order, focus,
  announcements, and how all of that changes over time.
- **What does it cost each surface?** Size budget, a new dependency, a new
  extension permission, a new thing to configure. A cost that lands on every
  user for a feature few need fails.

### 5. One concept, one shape on every surface

- The same concept gets the same name, meaning and default wherever it makes
  sense: `testing`, `cli`, `mcp`, and the panels.
- If it can't land everywhere in one PR, land it where it matters most, under
  the name the others will use, and open a follow-up issue for each surface left.
- A surface that can't support an option rejects it out loud, with a thrown error
  or a non-zero exit that says why. It never ignores it. Precedent: with the
  native tree, the Playwright adapter's `tabSequenceSnapshot()` threw rather
  than returning an empty sequence, until it walked the page for the order,
  and `rootSelector` threw, rather than quietly auditing the whole document,
  until the tree could be scoped to it. Where a native read can't run, in
  Firefox or WebKit, `attach()` rejects rather than reading the DOM tree.

### 6. Agents are users too

Output an agent reads (MCP tool results, CLI text) is deterministic, compact and
unambiguous: one fact per line, no decoration, the same input giving the same
bytes. An error says what to do next. A limitation is stated where the agent
will see it, not only in the docs.

### 7. Explicit over implicit

Prefer an explicit export or option to behaviour switched on behind the user's
back: global hooks, patched prototypes, auto-registration. Defaults may change
what a tool reports (rule 3). They shouldn't change how the user's test runner
or page behaves.

### 8. The smallest complete change

- Fix the whole issue. A partial fix that closes it loses the rest. If the work
  really does split, open the follow-up issue before the first part closes the
  original.
- Leave out unrelated refactors and drive-by changes. They cost review time and
  muddy the risk tier.
- Every changed snapshot or baseline line is explained by a decision.

## What is not up for decision

These are invariants, not options. A change that needs one of them broken goes
to the maintainer:

- **The two producers.** `tabs` and the timeline stay on the DOM producer
  (`CLAUDE.md`, ADR-0002). Every other surface reads the native tree.
  `source.producer` survives anything that transforms a tree.
- **Accepted ADRs.** They are followed. Reopening one is the maintainer's call
  (`docs/agents/domain.md`).
- **Field values.** ADR-0001's redaction may get stricter, never looser.
- **Shared state in `core`** goes through `realmSingleton()`, never module scope.
- **`noExternal` and `dts.resolve`** change together.
- **No new extension permission.** It's a release decision.
- **What ships and how.** Which packages are published or private, the release
  and publish workflows, CI gates and the `pr:risk` rules.

## When to hand it back

Hand a question to the maintainer when:

- it needs one of the invariants above broken;
- two rules of the same rank point opposite ways and nothing above them settles
  it;
- the spec is silent or ambiguous and Chromium has no stable behaviour to follow
  (it differs between versions, or between platforms);
- it would remove a capability users have, with no replacement;
- it is too big for one PR and doesn't split into parts that each ship on their
  own.

Handing back means a comment that lists the options, what each costs, which rule
each satisfies, and a recommendation. A bare "needs a decision" isn't one.

## The decision record

Every PR that made a choice carries a `## Decisions` section right after
`## Summary`, with one entry per choice:

```md
## Decisions

- **<the question>** → <what this PR does>.
  Rejected: <the alternative>, because <one clause>.
  Rule: <a spec link and quote, or the rubric rule, such as "4, purpose test">.
```

Write it for a reviewer who might veto it. Put the choices most likely to be
wrong first. Include every choice that goes against the issue's own proposal or
against what triage suggested.

Triage hands decisions over in the same shape, as questions without answers,
under a **Decisions for the fix** heading in its verdict.

## Precedents

Past decisions that show the rules at work:

- **The `[focused]` marker shipped on by default** (#154), though it changed
  committed snapshots: rule 3.
- **The native Playwright adapter threw on `rootSelector`** instead of ignoring
  it, until it could scope the tree (#771), and still throws on
  `tabSequenceSnapshot()`: rule 5.
- **The native tree maps Blink's role tokens to the spec's computed roles** and
  keeps Chromium's own doubled names (#776): rule 2.
- **`tabs` stayed on the DOM producer** when the CLI dropped `--producer`:
  an invariant, because a native tree has no tab sequence.
