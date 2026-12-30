/**
 * The emulation a page is opened under — device, viewport, locale and time
 * zone — as context options, as the signature a session compares to decide
 * whether a page can be reused, and as the errors a value that can't be
 * emulated gets. Split out of `browser.ts`, which uses all three.
 */

import type { BrowserContextOptions } from "playwright";

import type { OpenOptions } from "./browser.js";

const TIME_ZONE_HINT =
  'Use an IANA time zone name such as "Europe/Paris", "Asia/Tokyo", or "America/New_York".';

/** The emulation a page is opened under — see {@link OpenOptions}. */
export type Emulation = Pick<
  OpenOptions,
  "device" | "viewport" | "locale" | "timezoneId"
>;

/**
 * The signature {@link BrowserSession.currentEmulationKey} reports for `emu`,
 * so a caller can tell whether a page opened under one emulation can serve a
 * request for another. `locale` and `timezoneId` appear only when set, so the
 * key for a device or viewport alone reads as it did before they existed.
 */
export function emulationKeyFor(emu: Emulation): string {
  return JSON.stringify({
    device: emu.device ?? null,
    viewport: emu.viewport ?? null,
    ...(emu.locale !== undefined ? { locale: emu.locale } : {}),
    ...(emu.timezoneId !== undefined ? { timezoneId: emu.timezoneId } : {}),
  });
}

/**
 * Throw, with what to pass instead, on a `locale` that isn't a BCP 47 language
 * tag or a `timezoneId` that isn't an IANA time zone. Checked here, before a
 * context is torn down, so a typo never costs the session its page — and in
 * words that say what to pass, where Playwright's own error names neither.
 */
export function assertEmulationValues(emu: Emulation): void {
  if (emu.locale !== undefined) {
    let valid = emu.locale.trim() !== "";
    try {
      if (valid) Intl.getCanonicalLocales(emu.locale);
    } catch {
      valid = false;
    }
    if (!valid) {
      throw new Error(
        `Invalid locale "${emu.locale}". Use a BCP 47 language tag such as "fr-FR", "de-DE", or "ja-JP".`,
      );
    }
  }
  if (emu.timezoneId !== undefined) {
    let valid = emu.timezoneId.trim() !== "";
    try {
      if (valid) new Intl.DateTimeFormat("en-US", { timeZone: emu.timezoneId });
    } catch {
      valid = false;
    }
    if (!valid) {
      throw new Error(
        `Unknown time zone "${emu.timezoneId}". ${TIME_ZONE_HINT}`,
      );
    }
  }
}

/**
 * Context options for `emu`: the named device's descriptor, with an explicit
 * viewport, locale and time zone layered on top (a device descriptor carries
 * no locale or time zone, so nothing of the device's is overridden by those).
 * Throws on a device Playwright doesn't know, and on a locale or time zone
 * {@link assertEmulationValues} refuses.
 */
export function emulationOptions(
  devices: Readonly<Record<string, BrowserContextOptions>>,
  emu: Emulation,
): BrowserContextOptions {
  const descriptor = emu.device ? devices[emu.device] : {};
  if (!descriptor) {
    throw new Error(
      `Unknown device "${emu.device}". Use a Playwright device name such as "iPhone 13", "Pixel 7", or "iPad Pro 11".`,
    );
  }
  assertEmulationValues(emu);
  return {
    ...descriptor,
    ...(emu.viewport ? { viewport: emu.viewport } : {}),
    ...(emu.locale !== undefined ? { locale: emu.locale } : {}),
    ...(emu.timezoneId !== undefined ? { timezoneId: emu.timezoneId } : {}),
  };
}

/**
 * `err` as {@link assertEmulationValues} would have put it, when it is
 * Chromium refusing a time zone that `Intl` let through (`asia/tokyo`,
 * `+09:00`); any other error as it is.
 */
export function refusedEmulation(err: unknown, emu: Emulation): unknown {
  if (
    emu.timezoneId !== undefined &&
    err instanceof Error &&
    /Invalid timezone ID/i.test(err.message)
  ) {
    return new Error(
      `Unknown time zone "${emu.timezoneId}". ${TIME_ZONE_HINT}`,
    );
  }
  return err;
}
