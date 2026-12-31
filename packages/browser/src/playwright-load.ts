/**
 * Load Playwright the same way `--version` reads its package.json:
 * `createRequire` (honours NODE_PATH and a sibling global), then ESM-import
 * the package's `exports["."].import` entry.
 *
 * Bare `import("playwright")` does not see NODE_PATH. That is how
 * `real-a11y --version` could print a Playwright version while `audit` threw
 * `ERR_MODULE_NOT_FOUND` — D2 on Windows + Volta, cli 0.1.0-beta.5.
 *
 * `require.resolve("playwright")` is the CJS entry. A native `import()` of
 * that file yields `{ default }` only — `chromium` is undefined and
 * `chromium.launch` throws. Vitest interops CJS and hid this; the built
 * CLI running under Node does not.
 *
 * Keep the createRequire walk in lockstep with
 * `packages/cli/src/playwright-resolve.ts`.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import type * as Playwright from "playwright";

interface PlaywrightPkg {
  exports?: {
    "."?: {
      import?: string | { default?: string };
    };
  };
  module?: string;
  main?: string;
}

export function resolvePlaywrightEntry(
  fromUrl: string = import.meta.url,
): string | undefined {
  try {
    const require = createRequire(fromUrl);
    const pkgPath = require.resolve("playwright/package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as PlaywrightPkg;
    const exp = pkg.exports?.["."]?.import;
    const rel =
      (typeof exp === "string" ? exp : exp?.default) ?? pkg.module ?? pkg.main;
    if (!rel) return undefined;
    return join(dirname(pkgPath), rel);
  } catch {
    return undefined;
  }
}

export async function loadPlaywright(
  fromUrl: string = import.meta.url,
): Promise<typeof Playwright> {
  const entry = resolvePlaywrightEntry(fromUrl);
  if (!entry) {
    const err = new Error(
      `Cannot find package 'playwright' imported from ${fromUrl}`,
    ) as NodeJS.ErrnoException;
    err.code = "ERR_MODULE_NOT_FOUND";
    throw err;
  }
  const loaded: unknown = await import(pathToFileURL(entry).href);
  const mod = playwrightNamespace(loaded);
  if (!mod) {
    throw new Error(
      `Playwright resolved at ${entry} but has no chromium export`,
    );
  }
  return mod;
}

/**
 * The installed Playwright's version, resolved the same way as
 * {@link loadPlaywright}, or `undefined` when there is none to load.
 */
export function playwrightVersion(
  fromUrl: string = import.meta.url,
): string | undefined {
  try {
    const pkg = createRequire(fromUrl)("playwright/package.json") as {
      version?: string;
    };
    return pkg.version;
  } catch {
    return undefined;
  }
}

/**
 * The Chromium executable Playwright launches when it is given no
 * `executablePath`. Playwright names the path it expects whether or not that
 * revision is downloaded, which is the point: a missing one is the version
 * mismatch a caller wants to show.
 */
export async function playwrightChromiumPath(
  fromUrl: string = import.meta.url,
): Promise<string> {
  const { chromium } = await loadPlaywright(fromUrl);
  return chromium.executablePath();
}

function playwrightNamespace(loaded: unknown): typeof Playwright | undefined {
  if (!loaded || typeof loaded !== "object") return undefined;
  const rec = loaded as Record<string, unknown>;
  if (hasChromium(rec)) return rec as unknown as typeof Playwright;
  if (hasChromium(rec.default)) {
    return rec.default as unknown as typeof Playwright;
  }
  return undefined;
}

/**
 * Whether `err` says Playwright itself can't be found from here: the error
 * `loadPlaywright` throws when `playwright` doesn't resolve, or Node's own for
 * a bare `import` (`ERR_MODULE_NOT_FOUND`) or `require` (`MODULE_NOT_FOUND`).
 * The match is on the quoted name at the start of the message, so a missing
 * dependency of an installed Playwright, or any module a `playwright-load`
 * chunk imports, isn't taken for it.
 */
export function isPlaywrightMissing(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as NodeJS.ErrnoException).code;
  if (code !== "ERR_MODULE_NOT_FOUND" && code !== "MODULE_NOT_FOUND") {
    return false;
  }
  return /^Cannot find (package|module) 'playwright'/.test(err.message);
}

function hasChromium(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    "chromium" in value &&
    value.chromium != null
  );
}
