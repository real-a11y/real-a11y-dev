/**
 * The in-page read behind `BrowserSession.snapshot()`: one extraction by the
 * injected page bundle, and the four views rendered from it.
 */

import type { Finding } from "@real-a11y-dev/audit";
import type { ExcludedSelector, ExtractionResult } from "@real-a11y-dev/core";
import type { Page } from "playwright";

/** Options for a single-extraction {@link A11ySession.snapshot}. */
export interface SnapshotOptions {
  /** Rules to run for `findings`. Omit to run all. */
  rules?: string[];
  /** Include generic container nodes in `tree`. Default false. */
  includeGeneric?: boolean;
  /**
   * Print each field's announced value in `tree` and `tabOrder` —
   * `textbox "Email" = "jane@x.com"` (ADR-0001). Default false. A sensitive
   * field prints `"[redacted]"`.
   */
  values?: boolean;
  /**
   * Print each node's `{…}` states block in `tree` and `tabOrder` — the
   * states, description and announced properties a screen reader presents:
   * `checkbox "Subscribe" {checked=false}`. Default true.
   */
  states?: boolean;
  /**
   * Strict mode (ADR-0001), as `nativeTree({ redactInput })`: the one
   * extraction carries no field value and no rich-text editor content, so no
   * view does — a name that would carry one reads `"[redacted]"` whole.
   * Default false.
   */
  redactInput?: boolean;
  /**
   * CSS selectors for what to leave out of every view: each match in the
   * page's own document, with everything under it. As
   * `NativeReadOptions.exclude`.
   */
  exclude?: readonly string[];
}

/**
 * All four views derived from **one** extraction — so they can never disagree.
 * The fix for cross-call drift: `findings`, `tree`, `outline`, and `tabOrder`
 * are computed from a single a11y tree snapshot, not four separate extractions.
 */
export interface PageSnapshot {
  findings: Finding[];
  tree: string;
  outline: string;
  tabOrder: string;
  /** What `SnapshotOptions.exclude` left out, and how many elements each
   *  selector matched. Absent when it was given none. */
  exclude?: readonly ExcludedSelector[];
}

/**
 * Read `page`, which must hold the page bundle already, at the element
 * `rootSelector` names. Everything happens in one `page.evaluate`, so the
 * views describe the same instant.
 */
export function pageSnapshot(
  page: Page,
  rootSelector: string,
  options: SnapshotOptions,
): Promise<PageSnapshot> {
  return page.evaluate(
    ({
      selector,
      exclude,
      rules,
      includeGeneric,
      values,
      states,
      redactInput,
    }) => {
      const ra = (globalThis as Record<string, unknown>).__realA11y__ as
        Record<string, (...a: unknown[]) => unknown> | undefined;
      if (!ra || typeof ra.extractDomTree !== "function") {
        throw new Error(
          "Real A11y bundle missing/too old — upgrade @real-a11y-dev/browser.",
        );
      }
      // Same prototype reads as `call`, for the same shadowed members.
      const docProto = Document.prototype;
      let el: Element | null;
      try {
        el = docProto.querySelector.call(document, selector);
      } catch {
        throw new Error(`Invalid rootSelector: "${selector}".`);
      }
      if (!el) {
        const body = Object.getOwnPropertyDescriptor(
          docProto,
          "body",
        )?.get?.call(document) as HTMLElement | null | undefined;
        if (selector === "body" && body) el = body;
        else {
          throw new Error(
            `rootSelector "${selector}" matched no element on the page.`,
          );
        }
      }
      // One DOM extraction; the tab order reads it, as aria-hidden is in it.
      const [dom, tree] = ra.extractViews(el, {
        redactInput,
        exclude,
      }) as [ExtractionResult, ExtractionResult];
      // A root inside what is left out is no page with nothing on it. Matched
      // as the extraction matched, in the document: `closest` reads `:scope`
      // as the root. Asked after it, as it names a selector that isn't one.
      const root = el;
      const isOut = (left: string): boolean =>
        Array.from(docProto.querySelectorAll.call(document, left)).some(
          (match) => Node.prototype.contains.call(match, root),
        );
      if (
        !Element.prototype.matches.call(root, "html, body") &&
        exclude.some(isOut)
      ) {
        throw new Error(
          `rootSelector "${selector}" names an element inside what exclude leaves out.`,
        );
      }
      return {
        ...(dom.source?.exclude ? { exclude: dom.source.exclude } : {}),
        findings: ra.collectFindings(
          tree,
          rules && rules.length ? rules : undefined,
        ),
        tree: ra.treeSnapshot(tree, { includeGeneric, values, states }),
        outline: ra.outlineSnapshot(tree),
        tabOrder: ra.tabSequenceSnapshot(dom, { values, states }),
      };
    },
    {
      selector: rootSelector,
      exclude: [...(options.exclude ?? [])],
      rules: options.rules ?? null,
      includeGeneric: options.includeGeneric ?? false,
      values: options.values ?? false,
      states: options.states ?? true,
      redactInput: options.redactInput ?? false,
    },
  ) as Promise<PageSnapshot>;
}
