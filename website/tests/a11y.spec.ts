// Per-route accessibility gate for the deployed docs site.
//
// 1. Axe runs across every route × theme combination; any WCAG 2 / 2.1 /
//    2.2 AA violation (or axe best-practice) fails the build.
//
// 2. Structural snapshots via `@real-a11y-dev/testing`, split so a chrome
//    edit (version banner, sidebar label, footer) does not rewrite every
//    page baseline:
//      - per-route `#VPContent` — article, "On this page", prev/next.
//        Home has no `<main>`; the skip link targets this id.
//      - one chrome suite from `/guide/getting-started` — skip link,
//        header, sidebar, footer, concatenated (querySelector is one
//        element; there is no shared wrapper).
//    Each side records `treeSnapshot()`, `outlineSnapshot()`, and
//    `tabSequenceSnapshot()`. Drift fails the test; accept intentional
//    changes with `--update-snapshots`. Baselines live under
//    `tests/a11y.spec.ts-snapshots/`. Per-shape isolation means a
//    tab-order regression doesn't mask a tree-shape regression.
//
// The route list / theme list / axe tag set live in
// `website/scripts/audit-routes.mjs` so future ad-hoc scripts import
// from the same module instead of drifting.

import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Page } from "@playwright/test";
import { attach } from "@real-a11y-dev/testing/playwright";

import { AXE_TAGS, ROUTES, THEMES } from "../scripts/audit-routes.mjs";

// How much per-node detail to include in the failure log. Capping the
// node count keeps a 70-violation contrast failure from burying the
// stdout; capping the HTML length keeps a single `<table>` from
// taking 500 columns.
const MAX_NODES_PER_VIOLATION = 5;
const MAX_HTML_LEN = 160;

// Minimal local shape — avoids pulling axe-core's type package into
// website devDeps just for the formatter. Matches what
// `AxeBuilder({ page }).analyze()` returns at runtime.
interface AxeNodeLike {
  target: string[] | string;
  html: string;
  failureSummary?: string;
}
interface AxeViolationLike {
  id: string;
  impact?: string | null;
  help: string;
  helpUrl: string;
  nodes: AxeNodeLike[];
}

// Build a human-readable failure message from axe's `violations`.
// Each violation gets a header line (impact, id, help, count, doc URL)
// followed by per-node detail: selector, truncated outerHTML, and the
// concrete reason from `failureSummary`. The previous version only
// printed the header, which meant every CI failure required a follow-
// up "show me the element" round-trip.
function formatAxeViolations(violations: AxeViolationLike[]): string {
  return violations
    .map((v) => {
      const header =
        `[${v.impact ?? "unknown"}] ${v.id}: ${v.help} ` +
        `(${v.nodes.length} node${v.nodes.length === 1 ? "" : "s"})\n` +
        `   ${v.helpUrl}`;

      const nodeLines = v.nodes
        .slice(0, MAX_NODES_PER_VIOLATION)
        .map((n, i) => {
          const selector = Array.isArray(n.target)
            ? n.target.join(" > ")
            : String(n.target);

          // axe's `failureSummary` is multi-line and starts with
          // "Fix any of the following:" — strip that header and
          // collapse the remaining bullets onto one line.
          const detail = n.failureSummary
            ?.split("\n")
            .map((line) => line.trim())
            .filter((line) => line && !line.startsWith("Fix "))
            .join(" · ");

          // outerHTML — truncated so a `<table>` doesn't bury the log.
          const html =
            n.html.length > MAX_HTML_LEN
              ? `${n.html.slice(0, MAX_HTML_LEN - 1)}…`
              : n.html;

          return [
            `   ${i + 1}. ${selector}`,
            `      ${html}`,
            `      ${detail ?? "(no detail)"}`,
          ].join("\n");
        });

      const more =
        v.nodes.length > MAX_NODES_PER_VIOLATION
          ? `\n   … and ${v.nodes.length - MAX_NODES_PER_VIOLATION} more node(s)`
          : "";

      return [header, ...nodeLines].join("\n") + more;
    })
    .join("\n\n");
}

// Snapshot file name: route with `/` replaced by `_`, then the suffix.
// `/` becomes `_root`, `/guide/troubleshooting` becomes `_guide_troubleshooting`.
function slugFor(route: string): string {
  return route === "/" ? "_root" : route.replace(/\//g, "_");
}

// Per-route axe rules to skip until the design system / VitePress theme
// fixes them at the source. Every other route still enforces them, and
// `color-contrast` is suppressed globally below for the same reason.
//
// `/` (VitePress home layout): no `<main>` landmark. `landmark-one-main`
// fires because the home layout's hero/features sections sit outside any
// landmark. `region` is a downstream firing of the same problem.
const ROUTE_DISABLED_RULES: Record<string, string[]> = {
  "/": ["landmark-one-main", "region"],
};

// `label-content-name-mismatch` (WCAG 2.5.3 Label in Name) became enforced
// with axe-core 4.14 and flags two things on this site that are not defects:
//
// - The home-page feature cards (`LabeledFeature.vue`). Their name is
//   authored as "<heading>: <call to action>" — both halves are visible text,
//   which is what 2.5.3 asks for. The rule instead wants the *whole* card's
//   text in the name, details paragraph included, and that component's header
//   explains why a ~300 character name is the worse outcome.
// - VitePress's own search button (`.DocSearch`): `aria-label="Search"` beside
//   a visible "Search" plus a keyboard-shortcut hint. Theme markup, not ours.
//
// Only these nodes are let through, matched by markup. The rule stays on for
// everything else, so a new mismatch anywhere still fails the build. Disabling
// the rule per route would have switched it off for the whole page.
const LABEL_IN_NAME_RULE = "label-content-name-mismatch";
const KNOWN_LABEL_IN_NAME_NODES = [
  /class="DocSearch DocSearch-Button"/,
  /class="VPLink link no-icon VPFeature"/,
];

function withoutKnownLabelInNameNodes(
  violations: AxeViolationLike[],
): AxeViolationLike[] {
  return violations
    .map((v) =>
      v.id === LABEL_IN_NAME_RULE
        ? {
            ...v,
            nodes: v.nodes.filter(
              (n) => !KNOWN_LABEL_IN_NAME_NODES.some((re) => re.test(n.html)),
            ),
          }
        : v,
    )
    .filter((v) => v.nodes.length > 0);
}

// Axe: per (route × theme). Themes affect contrast checks, so we run
// the suite under both `colorScheme: "light"` and `"dark"`.
for (const theme of THEMES) {
  test.describe(`axe (${theme})`, () => {
    test.use({ colorScheme: theme as "light" | "dark" });

    for (const route of ROUTES) {
      test(route, async ({ page }) => {
        // Axe must see the hydrated DOM: pre-hydration it reports a critical
        // `button-name` against the still-unnamed theme switch. See
        // `gotoHydrated` for why `networkidle` did not guarantee that.
        await gotoHydrated(page, route);

        const results = await new AxeBuilder({ page })
          .withTags([...AXE_TAGS])
          .disableRules(ROUTE_DISABLED_RULES[route] ?? [])
          .analyze();

        const violations = withoutKnownLabelInNameNodes(results.violations);
        if (violations.length > 0) {
          throw new Error(
            `axe found ${violations.length} violation(s):\n` +
              formatAxeViolations(violations),
          );
        }
      });
    }
  });
}

// Snapshots: structural shape doesn't depend on `prefers-color-scheme`
// for a static docs site, so doubling by theme would just duplicate
// the same content.
// VitePress renders the file's git mtime into a `<time>` element on
// every doc page ("Last updated: 4/25/26, 7:01 PM"). The text changes
// every time the docs rebuild — so we redact the content before
// snapshotting. Anything inside `time "..."` becomes a placeholder.
function redactTimes(audit: string): string {
  return audit.replace(/time "[^"]*"/g, 'time "[redacted]"');
}

// The DOM producer's tree, the one this package builds in the page, which
// the baselines were recorded with: they are the real-site regression corpus
// for that producer. Chromium's own tree, `attach()`'s default, is gated
// separately by `audit:native`.
const TREE = "dom";

// Page body (skip-to-content target). Home is `.VPHome` inside this;
// doc pages put the aside TOC + `<main>` + pager here. Chrome lives
// outside it.
const PAGE_ROOT = "#VPContent";

// One representative doc route that has header + sidebar. Home does
// not render `aside.VPSidebar`.
const CHROME_ROUTE = "/guide/getting-started";

// Shared chrome. No single wrapper — concatenate one attach per root.
const CHROME_ROOTS = [
  ".VPSkipLink",
  "header.VPNav",
  "aside.VPSidebar",
  ".VPFooter",
] as const;

type ChromeShape = "tree" | "outline" | "tabs";

async function chromeSnapshot(page: Page, shape: ChromeShape): Promise<string> {
  const sections: string[] = [];
  for (const selector of CHROME_ROOTS) {
    const sn = await attach(page, { tree: TREE, rootSelector: selector });
    const body =
      shape === "tree"
        ? redactTimes(await sn.treeSnapshot())
        : shape === "outline"
          ? await sn.outlineSnapshot()
          : await sn.tabSequenceSnapshot();
    sections.push(`# ${selector}\n${body}`);
  }
  return sections.join("\n\n");
}

// Navigate, then block until VitePress has actually hydrated.
//
// `networkidle` used to stand in for this, and it cannot: it reports that
// the network went quiet, which is not the same claim as "the client-side
// render ran". The two come apart precisely when an asset request fails or
// is dropped — the network then goes quiet *sooner*, `networkidle` resolves
// *faster*, and everything downstream reads the server-rendered DOM as
// though it were the finished page. Nothing throws.
//
// That server-rendered DOM is materially different from the real one, in
// exactly the places this file asserts on:
//
//   - the theme switch has NO accessible name. `VPSwitchAppearance` seeds
//     `switchTitle` as `ref('')` and fills it from a `watchPostEffect`,
//     which never runs during SSR — so the shipped HTML carries a bare,
//     valueless `title` attribute (deliberate: the server cannot know
//     `isDark` without a hydration mismatch).
//   - the "On this page" outline is empty; its items are built in
//     `onMounted`.
//
// Consequences, both observed: `--update-snapshots` bakes that stripped
// tree in as the new baseline — which then passes forever, because it is a
// strict subset of the real one, silently blinding the gate to the content
// it stopped recording. And axe reports a critical `button-name` violation
// against the unnamed switch, which reads as a real regression.
//
// So gate on the hydrated state itself. The switch's title going non-empty
// *is* the hydration boundary, and the navbar puts it on all 42 routes.
// `toHaveAttribute` polls, so this converts a silent bad capture into a
// loud, obvious failure.
async function gotoHydrated(page: Page, route: string): Promise<void> {
  await page.goto(route, { waitUntil: "load" });
  await expect(page.locator(".VPSwitchAppearance").first()).toHaveAttribute(
    "title",
    /\S/,
    { timeout: 15_000 },
  );
}

test.describe("a11y tree snapshot", () => {
  for (const route of ROUTES) {
    test(route, async ({ page }) => {
      await gotoHydrated(page, route);
      const sn = await attach(page, { tree: TREE, rootSelector: PAGE_ROOT });
      const audit = redactTimes(await sn.treeSnapshot());
      expect(audit).toMatchSnapshot(`${slugFor(route)}.audit.txt`);
    });
  }
});

test.describe("heading outline snapshot", () => {
  for (const route of ROUTES) {
    test(route, async ({ page }) => {
      await gotoHydrated(page, route);
      const sn = await attach(page, { tree: TREE, rootSelector: PAGE_ROOT });
      const outline = await sn.outlineSnapshot();
      expect(outline).toMatchSnapshot(`${slugFor(route)}.outline.txt`);
    });
  }
});

test.describe("tab sequence snapshot", () => {
  for (const route of ROUTES) {
    test(route, async ({ page }) => {
      await gotoHydrated(page, route);
      const sn = await attach(page, { tree: TREE, rootSelector: PAGE_ROOT });
      const tabs = await sn.tabSequenceSnapshot();
      expect(tabs).toMatchSnapshot(`${slugFor(route)}.tabs.txt`);
    });
  }
});

test.describe("chrome snapshot", () => {
  test("tree", async ({ page }) => {
    await gotoHydrated(page, CHROME_ROUTE);
    expect(await chromeSnapshot(page, "tree")).toMatchSnapshot(
      "chrome.audit.txt",
    );
  });

  test("outline", async ({ page }) => {
    await gotoHydrated(page, CHROME_ROUTE);
    expect(await chromeSnapshot(page, "outline")).toMatchSnapshot(
      "chrome.outline.txt",
    );
  });

  test("tabs", async ({ page }) => {
    await gotoHydrated(page, CHROME_ROUTE);
    expect(await chromeSnapshot(page, "tabs")).toMatchSnapshot(
      "chrome.tabs.txt",
    );
  });
});

// The home page's linked feature cards must carry an explicit accessible
// name. Asserted on the DOM rather than through a snapshot, because the
// snapshots above could not have caught the bug this guards.
//
// A card with a `link:` renders as `<a class="VPFeature">` around an
// `<article>`. Chromium computes NO name for it — `article` does not support
// name-from-content, so the walk stops before the `<h2>`. Three of these
// shipped, and a screen reader announced "link" three times with nothing to
// tell the Chrome extension from the CLI from the MCP server.
//
// `treeSnapshot()` runs in the page, and the in-page walk is more permissive
// than Chromium: it happily concatenated the whole card into a ~300-character
// name, so the baseline looked populated the entire time the page was broken.
// Only the native tree — Chromium's own, which is what assistive tech gets —
// disagreed, and nothing here read it. Asserting the attribute is producer-
// independent: it holds whichever tree you ask.
//
// See `.vitepress/theme/components/LabeledFeature.vue`.
test.describe("home feature cards", () => {
  test("every linked card has an explicit accessible name", async ({
    page,
  }) => {
    await gotoHydrated(page, "/");

    const links = page.locator("a.VPFeature");
    const count = await links.count();
    // A count assertion, not just a loop: `features:` is frontmatter, and a
    // loop over zero elements passes silently if the selector ever goes stale.
    expect(count).toBe(3);

    for (let i = 0; i < count; i++) {
      const link = links.nth(i);
      const label = await link.getAttribute("aria-label");
      expect(label, `feature card ${i + 1} has no aria-label`).toBeTruthy();
      // WCAG 2.5.3: the name must contain the visible label. The card's
      // heading is what a voice-control user would say.
      const title = (await link.locator("h2.title").innerText()).trim();
      expect(label).toContain(title);
    }
  });
});

// An enlargeable docs image has to be enlargeable without a mouse, and has to
// hand focus back when it closes. Neither shows up in a snapshot: the dialog
// is closed when the tree is captured, and the tab sequence records the
// trigger, not what pressing it does.
//
// See `.vitepress/theme/components/ZoomImage.vue`.
test.describe("zoomable images", () => {
  test("open from the keyboard, close with Escape, focus returns", async ({
    page,
  }) => {
    await gotoHydrated(page, "/guide/reading-the-tab-view");

    const trigger = page.getByRole("button", {
      name: "Enlarge image: Tab order view",
    });
    const dialog = page.getByRole("dialog", { name: "Tab order view" });

    await trigger.focus();
    await page.keyboard.press("Enter");

    await expect(dialog).toBeVisible();
    // Focus starts on Close, and the enlarged image keeps the page image's
    // alt text rather than arriving unnamed.
    await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
    await expect(dialog.getByRole("img")).toHaveAttribute(
      "alt",
      /^Tab order view: /,
    );

    await page.keyboard.press("Escape");

    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
