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

import type { SnapshotArtifact } from "@real-a11y-dev/snapshot";

import { exceedsThreshold, type FailOn } from "../exit.js";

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
    const cases: string[] = [];
    let failures = 0;
    let errors = 0;
    let skipped = 0;

    if (page.status === "error") {
      errors += 1;
      cases.push(
        `    <testcase name="page audited" classname="${esc(page.name)}">\n` +
          `      <error message="${esc(page.error ?? "page failed to audit")}"/>\n` +
          `    </testcase>`,
      );
    } else if (page.findings.length === 0) {
      cases.push(
        `    <testcase name="page audited" classname="${esc(page.name)}"/>`,
      );
    } else {
      for (const f of page.findings) {
        const name = esc(`${f.rule}${f.locator ? ` at ${f.locator}` : ""}`);
        const body = esc(
          `${f.message}${f.context ? ` (${f.context})` : ""} [${f.fingerprint}]`,
        );
        if (f.suppressed) {
          skipped += 1;
          cases.push(
            `    <testcase name="${name}" classname="${esc(page.name)}">\n` +
              `      <skipped message="baselined: ${body}"/>\n` +
              `    </testcase>`,
          );
        } else if (failOn !== "never" && !exceedsThreshold([f], failOn)) {
          skipped += 1;
          cases.push(
            `    <testcase name="${name}" classname="${esc(page.name)}">\n` +
              `      <skipped message="below --fail-on ${failOn} (${esc(f.severity)}): ${body}"/>\n` +
              `    </testcase>`,
          );
        } else {
          failures += 1;
          cases.push(
            `    <testcase name="${name}" classname="${esc(page.name)}">\n` +
              `      <failure message="${body}" type="${esc(f.severity)}"/>\n` +
              `    </testcase>`,
          );
        }
      }
    }

    const tests = Math.max(cases.length, 1);
    totalTests += tests;
    totalFailures += failures;
    totalErrors += errors;
    totalSkipped += skipped;
    suites.push(
      `  <testsuite name="${esc(page.name)}" tests="${tests}" failures="${failures}" errors="${errors}" skipped="${skipped}">\n` +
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
