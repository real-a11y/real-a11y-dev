/**
 * The stable machine envelope — one shape for every command, single- or
 * multi-page, so scripts always read `.pages[0].…` with no special cases.
 *
 * `schemaVersion` is the contract: within 0.x changes are additive-only;
 * breaking changes bump it (and get a changeset).
 */

import type { Finding, SkippedCheck } from "@real-a11y-dev/audit";
import type { ExcludedSelector } from "@real-a11y-dev/core";

import type { FingerprintedFinding } from "@real-a11y-dev/snapshot";

export const JSON_SCHEMA_VERSION = 1;

export interface Summary {
  total: number;
  errors: number;
  warnings: number;
}

/** One audited page — the unit both renderers and annotations consume. */
export interface PageReport {
  /** Display identity (redacted URL today; config page name in phase 2). */
  name: string;
  /** Final (redacted) URL after navigation. */
  url: string;
  /**
   * The selector the read was scoped to (`--root`, or a route's
   * `rootSelector`). Absent for a read of the whole document.
   */
  root?: string;
  /**
   * What the read left out (`--exclude`, or the config's `exclude`): each
   * selector, and how many elements it matched, `0` included. Absent for a
   * read that was asked to leave nothing out.
   */
  exclude?: readonly ExcludedSelector[];
  findings: FingerprintedFinding[];
  /**
   * The checks the audit couldn't run, such as the missing-`<h1>` check while
   * a modal dialog hid the page. Not findings: they never count or gate.
   */
  skipped?: SkippedCheck[];
  /** Serialized views — present per command (tree/inspect etc.). */
  tree?: string;
  outline?: string;
  tabs?: string;
  /** `list` lines. */
  items?: string[];
  /**
   * `interact` — the steps that ran, in order, rendered in the step language.
   * A typed value is never included (R1); `type` renders as `= ‹hidden›`.
   */
  steps?: string[];
  /** `interact` — the tree diff the steps produced. */
  diff?: string;
  /**
   * `interact` — true when a step navigated the page, which discards the
   * in-page tree checkpoint (so `diff` explains that instead of listing
   * changes) and means `url` is where the page LANDED, not where it opened.
   */
  navigated?: boolean;
  /** `timeline stop` — the recorded lines. */
  timeline?: string;
  /**
   * `timeline stop` — the recorded events, with the config's `redact`
   * patterns applied to their text, as `timeline` applies them.
   */
  events?: readonly unknown[];
  /**
   * `timeline stop` — how the recording ended: `"stopped"`, or, when the
   * page did it first, `"navigated"`, `"closed"` (closed or crashed) or
   * `"detached"` (the recorded root was replaced without a navigation).
   */
  end?: "stopped" | "navigated" | "closed" | "detached";
  /** `timeline stop` — events past the recording's cap were dropped. */
  truncated?: boolean;
  /** Page-level failure; other pages still report. */
  error?: string;
}

export function summarize(findings: readonly Finding[]): Summary {
  let errors = 0;
  for (const f of findings) if (f.severity === "error") errors += 1;
  return { total: findings.length, errors, warnings: findings.length - errors };
}

export function summarizeAll(pages: readonly PageReport[]): Summary {
  return summarize(pages.flatMap((p) => p.findings));
}

export function renderJson(
  command: string,
  pages: readonly PageReport[],
): string {
  const payload = {
    schemaVersion: JSON_SCHEMA_VERSION,
    command,
    summary: summarizeAll(pages),
    pages: pages.map((page) => ({
      name: page.name,
      url: page.url,
      // `undefined` for a read of the whole document, and JSON drops the key.
      root: page.root,
      exclude: page.exclude,
      summary: summarize(page.findings),
      findings: page.findings,
      ...(page.skipped?.length ? { skipped: page.skipped } : {}),
      ...(page.tree !== undefined ? { tree: page.tree } : {}),
      ...(page.outline !== undefined ? { outline: page.outline } : {}),
      ...(page.tabs !== undefined ? { tabs: page.tabs } : {}),
      ...(page.items !== undefined ? { items: page.items } : {}),
      ...(page.steps !== undefined ? { steps: page.steps } : {}),
      ...(page.diff !== undefined ? { diff: page.diff } : {}),
      ...(page.timeline !== undefined ? { timeline: page.timeline } : {}),
      ...(page.events !== undefined ? { events: page.events } : {}),
      ...(page.navigated !== undefined ? { navigated: page.navigated } : {}),
      ...(page.end !== undefined ? { end: page.end } : {}),
      ...(page.truncated !== undefined ? { truncated: page.truncated } : {}),
      ...(page.error !== undefined ? { error: page.error } : {}),
    })),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}
