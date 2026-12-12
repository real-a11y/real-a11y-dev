/**
 * JUnit XML — the lingua franca of CI test-report ingesters (Jenkins, GitLab,
 * Azure DevOps "Publish Test Results", CircleCI…). One `<testsuite>` per page;
 * one `<testcase>` per finding; a clean page emits one passing placeholder
 * case so ingesters that treat an empty suite as "no tests ran" stay happy.
 *
 * A finding is a `<failure>` exactly when it would fail the run, so the test
 * report and the exit code never disagree about the same run. Every finding
 * stays in the report: one that doesn't fail is `<skipped>` (visible,
 * counted, non-failing), with a message that says why — `baselined:` for a
 * finding the baseline accepted, `below --fail-on <level> (<severity>):` for
 * one under the gate. With no gate (`--fail-on never`, `snapshot`'s default)
 * the report is the only verdict, so every unsuppressed finding fails it.
 */

import type { SnapshotArtifact, SnapshotPage } from "@real-a11y-dev/snapshot";

import { exceedsThreshold, type FailOn } from "../exit.js";

import { pageLabel } from "./page-label.js";

export interface JUnitOptions {
  /** The run's `--fail-on`. Default `never`: no gate, every finding fails. */
  failOn?: FailOn;
}

function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** One `<testcase>` wrapping `inner`, or self-closed with none. */
function testcase(name: string, page: string, inner?: string): string {
  const open = `    <testcase name="${name}" classname="${esc(page)}"`;
  return inner === undefined
    ? `${open}/>`
    : `${open}>\n      ${inner}\n    </testcase>`;
}

interface PageCases {
  cases: string[];
  failures: number;
  errors: number;
  skipped: number;
}

/** A page's test cases and its counts. */
function pageCases(page: SnapshotPage, failOn: FailOn): PageCases {
  const out: PageCases = { cases: [], failures: 0, errors: 0, skipped: 0 };
  if (page.status === "error") {
    out.errors += 1;
    out.cases.push(
      testcase(
        "page audited",
        pageLabel(page),
        `<error message="${esc(page.error ?? "page failed to audit")}"/>`,
      ),
    );
    return out;
  }
  // Every rule that ran passed: a skipped check leaves the rest audited.
  if (page.findings.length === 0) {
    out.cases.push(testcase("page audited", pageLabel(page)));
  }
  for (const f of page.findings) {
    const name = esc(`${f.rule}${f.locator ? ` at ${f.locator}` : ""}`);
    const body = esc(
      `${f.message}${f.context ? ` (${f.context})` : ""} [${f.fingerprint}]`,
    );
    if (f.suppressed) {
      out.skipped += 1;
      out.cases.push(
        testcase(
          name,
          pageLabel(page),
          `<skipped message="baselined: ${body}"/>`,
        ),
      );
    } else if (failOn !== "never" && !exceedsThreshold([f], failOn)) {
      out.skipped += 1;
      out.cases.push(
        testcase(
          name,
          pageLabel(page),
          `<skipped message="below --fail-on ${failOn} (${esc(f.severity)}): ${body}"/>`,
        ),
      );
    } else {
      out.failures += 1;
      out.cases.push(
        testcase(
          name,
          pageLabel(page),
          `<failure message="${body}" type="${esc(f.severity)}"/>`,
        ),
      );
    }
  }
  // A check the audit couldn't run: JUnit's own "not run", never a failure,
  // whatever the gate. Named apart from the rule's own findings: a finding
  // with no locator is named by its rule alone, and a report that keeps one
  // test case per name would drop the skip.
  for (const s of page.skipped ?? []) {
    out.skipped += 1;
    out.cases.push(
      testcase(
        esc(`${s.rule} (not checked)`),
        pageLabel(page),
        `<skipped message="${esc(s.message)}"/>`,
      ),
    );
  }
  return out;
}

export function renderJUnit(
  artifact: SnapshotArtifact,
  { failOn = "never" }: JUnitOptions = {},
): string {
  const suites: string[] = [];
  let totalTests = 0;
  let totalFailures = 0;
  let totalErrors = 0;
  let totalSkipped = 0;

  for (const page of artifact.pages) {
    const { cases, failures, errors, skipped } = pageCases(page, failOn);
    const tests = Math.max(cases.length, 1);
    totalTests += tests;
    totalFailures += failures;
    totalErrors += errors;
    totalSkipped += skipped;
    suites.push(
      `  <testsuite name="${esc(pageLabel(page))}" tests="${tests}" failures="${failures}" errors="${errors}" skipped="${skipped}">\n` +
        `${cases.join("\n")}\n` +
        `  </testsuite>`,
    );
  }

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<testsuites name="real-a11y" tests="${totalTests}" failures="${totalFailures}" errors="${totalErrors}" skipped="${totalSkipped}">\n` +
    `${suites.join("\n")}\n` +
    `</testsuites>\n`
  );
}
