---
title: Getting Started
description: Install any Real A11y package and get accessibility insights in 30 seconds. Covers Vite, React, Vitest, Playwright, and Storybook stacks.
---

# Getting Started

Real A11y is a suite of packages built around a single extraction engine. The engine itself is internal — it ships inside each package rather than being installed on its own — so what you pick is the surface that fits your workflow. Each is independently installable; use just the ones you need.

## Pick your entry point

| I want to… | Install | Dep type |
|---|---|---|
| Embed an interactive tree panel in any web app | [`@real-a11y-dev/inspector`](/packages/inspector) | **dev** (recommended) |
| Write accessibility assertions in Vitest / Jest | [`@real-a11y-dev/testing`](/packages/testing) | **dev** |
| Run accessibility assertions in Playwright E2E tests | [`@real-a11y-dev/testing/playwright`](/packages/testing/playwright) | **dev** |
| Use React hooks and a `<SemanticNavigator />` component | [`@real-a11y-dev/react`](/packages/react) | **dev** (recommended) |
| Add an A11y tree panel to every Storybook story | [`@real-a11y-dev/storybook-addon`](/packages/storybook-addon) | **dev** |
| Run accessibility audits from the shell / CI (no code) | [`@real-a11y-dev/cli`](/packages/cli) | **dev** |
| Give an AI agent accessibility audit tools | [`@real-a11y-dev/mcp`](/packages/mcp) | run via `npx` |
| Explore any page in the browser — no code, nothing to install | [Chrome extension](/guide/chrome-extension) | — |

::: tip Install as a dev dependency by default
Real A11y is a **developer-time audit suite**, not runtime infrastructure. Install everything under `devDependencies` (`-D` / `--save-dev`) and gate any UI it renders on a development build flag. That way the tree extractor, Preact renderer, and accessibility heuristics never reach your production bundle.

See [Keep it out of production](#keep-it-out-of-production) below for the gating patterns.

There is no runtime-dependency case left to make. The extraction engine used to be installable on its own, for people building published tooling on top of it; it is internal now, and each package bundles the exact version it was tested against. If you are building tooling of your own, drive a surface — `real-a11y --format json`, or the MCP tools — rather than importing the engine.
:::

---

## Quick install

All packages are installed as dev dependencies below. This is the right default for apps.

::: code-group

```sh [npm]
# Framework-agnostic embed (dev panel)
npm install -D @real-a11y-dev/inspector

# Testing helpers — bring your own runner + DOM (see /packages/testing)
npm install -D @real-a11y-dev/testing vitest jsdom

# Playwright E2E adapter (needs @playwright/test as peer)
npm install -D @real-a11y-dev/testing @playwright/test

# React wrapper — hooks + <SemanticNavigator /> component
npm install -D @real-a11y-dev/react

# Storybook addon
npm install -D @real-a11y-dev/storybook-addon
```

```sh [pnpm]
pnpm add -D @real-a11y-dev/inspector
pnpm add -D @real-a11y-dev/testing vitest jsdom
pnpm add -D @real-a11y-dev/testing @playwright/test
pnpm add -D @real-a11y-dev/react
pnpm add -D @real-a11y-dev/storybook-addon
```

```sh [yarn]
yarn add -D @real-a11y-dev/inspector
yarn add -D @real-a11y-dev/testing vitest jsdom
yarn add -D @real-a11y-dev/testing @playwright/test
yarn add -D @real-a11y-dev/react
yarn add -D @real-a11y-dev/storybook-addon
```

:::

---

## Your first tree in 30 seconds

### CLI (no code)

The fastest first result: audit or inspect any URL straight from the shell. The CLI drives a real browser via Playwright, so install it alongside a Chrome binary:

```sh
npm i -D @real-a11y-dev/cli playwright
npx real-a11y install   # downloads Chrome for Testing, first time only
```

```sh
# The CI gate — exits non-zero when a screen-reader-fidelity error is found:
npx real-a11y audit https://example.com

# Or just look at what assistive tech perceives — no test file, no config:
npx real-a11y tree https://example.com
npx real-a11y outline https://example.com
```

In CI, pick a machine envelope and the failure threshold:

```sh
npx real-a11y audit https://example.com --format json --fail-on error
```

`--fail-on error` is the default (`warning` | `never` also available). See [`@real-a11y-dev/cli`](/packages/cli) for `snapshot` / `diff`, device emulation, and auditing pages behind a login.

---

### Framework-agnostic embed

```ts
import { createInspector } from "@real-a11y-dev/inspector";

const sn = createInspector({
  root: document.getElementById("app")!,
  container: document.getElementById("sn-panel")!,
  viewMode: "a11y", // "dom" | "a11y" | "tab"
  // Shadow DOM isolation is on by default — no CSS conflicts.
});

sn.mount();
```

The panel renders inside a ShadowRoot attached to `#sn-panel`. Your app's CSS cannot leak in; the panel's CSS cannot leak out.

---

### React

```tsx
import { SemanticNavigator, useSemanticTree } from "@real-a11y-dev/react";

function App() {
  const rootRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={rootRef}>
      <YourApp />
      <SemanticNavigator root={rootRef} mode="a11y" />
    </div>
  );
}
```

Or use the hook for headless access to tree data:

```tsx
function TreeDebugger({ rootRef }) {
  const tree = useSemanticTree(rootRef, { mode: "a11y" });

  if (!tree) return null;
  return <pre>{JSON.stringify(tree, null, 2)}</pre>;
}
```

---

### Testing (Vitest / Jest)

```ts
import { treeSnapshot, assertNoUnlabeledInteractive } from "@real-a11y-dev/testing";
import { render } from "@testing-library/react";

test("login form is fully labeled", () => {
  const { container } = render(<LoginForm />);

  // Throws with a clear message if any interactive element is unlabeled.
  assertNoUnlabeledInteractive(container);

  // Deterministic string snapshot of the A11y tree — great for CI.
  expect(treeSnapshot(container)).toMatchSnapshot();
});
```

Those are the **function-style** helpers — zero setup. Prefer the jest-axe-style `expect` matchers? Register them once in a setup file — `registerA11yMatchers(expect)` plus a types-only import naming your runner ([`./matchers/vitest`, `./matchers/jest` or `./matchers/jest-globals`](/packages/testing/matchers#setup)) — and the same checks read as native matchers under Vitest **and** Jest:

```ts
import { boxedTreeSnapshot } from "@real-a11y-dev/testing/matchers";

test("login form is fully labeled", () => {
  const { container } = render(<LoginForm />);

  expect(container).toHaveNoUnlabeledInteractive();
  expect(container).toHaveValidHeadingOrder();
  expect(boxedTreeSnapshot(container)).toMatchSnapshot();
});
```

See [Matchers](/packages/testing/matchers) for the one-time `registerA11yMatchers(expect)` setup, and [Accessibility Snapshots](/guide/accessibility-snapshots) for what the snapshot captures and why it complements axe.

---

### Playwright (E2E)

```ts
import { test, expect } from "@playwright/test";
import { attach } from "@real-a11y-dev/testing/playwright";

test("home page accessibility", async ({ page }) => {
  await page.goto("/");
  const sn = await attach(page);

  // Structural assertions — throw with descriptive messages on failure
  await sn.assertHeadingOrder();
  await sn.assertNoUnlabeledInteractive();
  await sn.assertLandmarkStructure();

  // Deterministic snapshot — commit to version control
  expect(await sn.treeSnapshot()).toMatchSnapshot();
});
```

The adapter reads Chromium's own accessibility tree, the one Chrome gives a screen reader, and runs the assertions over it. No changes to your app code required. In Firefox or WebKit, pass `{ tree: "dom" }` for the tree the package builds in the page.

---

### Storybook addon

Add to `.storybook/main.ts`:

```ts
export default {
  addons: ["@real-a11y-dev/storybook-addon"],
};
```

That's it. A **Semantic Navigator** panel appears next to Controls and A11y for every story, showing the tree, heading outline, and tab sequence — updated live while the panel is open. If your `.storybook/preview.ts` uses `definePreview` (CSF Next), add one more line there — see [CSF Next](/packages/storybook-addon#csf-next-definepreview).

---

## Requirements

| Package | Node | Browser / Runtime |
|---|---|---|
| `@real-a11y-dev/inspector` | ≥ 20 | Modern browser (Shadow DOM required) |
| `@real-a11y-dev/testing` | ≥ 20 | jsdom or real browser |
| `@real-a11y-dev/react` | ≥ 20 | React 18 or 19, modern browser |
| `@real-a11y-dev/storybook-addon` | ≥ 20 | Storybook 9.x, 10.x or 11.x |
| `@real-a11y-dev/cli` | ≥ 22.12 | Real browser via optional peer `playwright` (lazily imported) |
| `@real-a11y-dev/mcp` | ≥ 20 | Real browser via peer `playwright`, which npm installs with it (lazily imported); runs in any MCP client |

---

## Keep it out of production

`@real-a11y-dev/inspector` and `@real-a11y-dev/react` render a full tree view (~46 KB gzipped for `inspector`, Preact included; see [`.size-limit.json`](https://github.com/real-a11y/real-a11y-dev/blob/main/.size-limit.json) for the gated budgets). If you drop `<SemanticNavigator />` or `createInspector()` into a component that ships to production, bundlers can't tree-shake the renderer away — *the reference exists at runtime*. You want it dev-only.

Two patterns, pick the one that matches your toolchain.

### Pattern 1 — static gate (ideal, fully tree-shaken)

Your bundler erases a `false`-branch at build time. Works with Vite, Rollup, webpack, esbuild.

::: code-group

```tsx [Vite / React]
// DevA11y.tsx
import { lazy, Suspense } from "react";

// Vite replaces `import.meta.env.DEV` with `false` in prod, so the `import()`
// is dead code and no panel chunk is emitted.
const SemanticNavigatorLazy = import.meta.env.DEV
  ? lazy(async () => {
      const mod = await import("@real-a11y-dev/react");
      return { default: mod.SemanticNavigator };
    })
  : null;

export function DevA11y({ rootRef, ...props }) {
  if (!SemanticNavigatorLazy) return null;
  return (
    <Suspense fallback={null}>
      <SemanticNavigatorLazy root={rootRef} {...props} />
    </Suspense>
  );
}
```

```tsx [webpack / Next.js]
// DevA11y.tsx
import dynamic from "next/dynamic";

const SemanticNavigatorDyn =
  process.env.NODE_ENV === "development"
    ? dynamic(
        () => import("@real-a11y-dev/react").then((m) => m.SemanticNavigator),
        { ssr: false }
      )
    : null;

export function DevA11y({ rootRef, ...props }) {
  if (!SemanticNavigatorDyn) return null;
  return <SemanticNavigatorDyn root={rootRef} {...props} />;
}
```

```ts [vanilla / any bundler]
// dev-inspector.ts
export async function mountDevInspector(root: HTMLElement, container: HTMLElement) {
  if (process.env.NODE_ENV === "production") return; // erased in prod builds
  const { createInspector } = await import("@real-a11y-dev/inspector");
  createInspector({ root, container, viewMode: "a11y" }).mount();
}
```

:::

Use it anywhere — it's a no-op in production. Put the gate on the `lazy()` or `dynamic()` call itself, as above, not only on the element it renders: an `import(...)` that is still reachable in a production build gets its own chunk, even if nothing ever requests it. Gated like this, the production build has no panel code at all, and in development the `import(...)` is code-split so the inspector chunk only loads when the gate is true.

### Pattern 2 — runtime query param (useful for staging)

You want to audit a deployed staging URL without a rebuild. Enable via `?a11y=1`.

```tsx
import { lazy, Suspense, useSyncExternalStore } from "react";

const DevInspector = lazy(() =>
  import("@real-a11y-dev/react").then((m) => ({ default: m.SemanticNavigator }))
);

function useA11yFlag() {
  return useSyncExternalStore(
    (cb) => { window.addEventListener("popstate", cb); return () => window.removeEventListener("popstate", cb); },
    () => new URLSearchParams(location.search).has("a11y"),
    () => false,
  );
}

export function OptionalA11y(props) {
  const enabled = useA11yFlag();
  if (!enabled) return null;
  return <Suspense fallback={null}><DevInspector {...props} /></Suspense>;
}
```

This ships the inspector into the production bundle (as a separate chunk) — acceptable for internal apps / staging, not ideal for consumer-facing production. Prefer Pattern 1 when you can.

### What's safe to leave in production

| Package | Safe in prod? | Notes |
|---|---|---|
| `@real-a11y-dev/inspector` | ⚠ gate it | Ships Preact + tree view. ~46 KB gzipped total. |
| `@real-a11y-dev/react` | ⚠ gate it | Transitively includes `@real-a11y-dev/inspector`. |
| `@real-a11y-dev/testing` | ❌ dev-only | Test helpers — `-D`. |
| `@real-a11y-dev/storybook-addon` | ❌ dev-only | Storybook-only — `-D`. |

---

## Next steps

- [Reading the A11y view](/guide/reading-the-a11y-view) — roles, names and states, and the two engines that build the tree
- [Accessibility Snapshots](/guide/accessibility-snapshots) — what it means to snapshot the a11y tree, and how it complements axe and visual regression testing
- [Snapshots vs. other tools](/guide/accessibility-snapshots-comparisons) — how this compares to axe, Playwright's ARIA snapshots and screen-reader testing
