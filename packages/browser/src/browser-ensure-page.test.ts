import { beforeEach, describe, expect, it, vi } from "vitest";

import { BrowserSession, type BrowserSessionOptions } from "./browser.js";

/**
 * `ensurePage` against a stand-in Playwright: which browser it launches or
 * attaches to, which context options it builds, and when it reuses a page.
 * The real-Chromium path is exercised by the CLI and MCP e2e suites.
 */

interface FakePage {
  closed: boolean;
  isClosed(): boolean;
}
interface FakeContext {
  options: unknown;
  closed: boolean;
  newPage: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

const DEVICES: Record<string, object> = {
  "Pixel 7": {
    userAgent: "pixel-ua",
    viewport: { width: 412, height: 839 },
    isMobile: true,
  },
};

function fakePage(): FakePage {
  return {
    closed: false,
    isClosed() {
      return this.closed;
    },
  };
}

function fakeContext(options?: unknown): FakeContext {
  const context: FakeContext = {
    options,
    closed: false,
    newPage: vi.fn(async () => fakePage()),
    close: vi.fn(async () => {
      context.closed = true;
    }),
  };
  return context;
}

function fakeBrowser(existing: FakeContext[] = []) {
  const created: FakeContext[] = [];
  return {
    created,
    isConnected: vi.fn(() => true),
    contexts: vi.fn(() => existing),
    newContext: vi.fn(async (options?: unknown) => {
      const context = fakeContext(options);
      created.push(context);
      return context;
    }),
  };
}

// Hoisted with the `vi.mock` below, so the factory never sees it uninitialised.
const playwright = vi.hoisted(() => ({
  chromium: {
    launch: vi.fn(),
    connectOverCDP: vi.fn(),
  },
  devices: {} as Record<string, object>,
}));
playwright.devices = DEVICES;

vi.mock("./playwright-load.js", () => ({
  loadPlaywright: async () => playwright,
}));

type Emulation = {
  device?: string;
  viewport?: { width: number; height: number };
  locale?: string;
  timezoneId?: string;
};

// The private method, not `open()`: `open()` injects the page bundle, which
// exists only after a build, and these tests stop at the page it gets.
function ensurePage(
  session: BrowserSession,
  emu?: Emulation,
): Promise<FakePage> {
  return (
    session as unknown as { ensurePage(e?: Emulation): Promise<FakePage> }
  ).ensurePage(emu);
}

beforeEach(() => {
  playwright.chromium.launch.mockReset();
  playwright.chromium.connectOverCDP.mockReset();
});

describe("ensurePage over CDP", () => {
  const cdp: BrowserSessionOptions = { cdpEndpoint: "http://localhost:9222" };

  it.each<Emulation>([
    { device: "Pixel 7" },
    { viewport: { width: 800, height: 600 } },
  ])("refuses emulation before connecting (%o)", async (emu) => {
    const session = new BrowserSession(cdp);
    await expect(ensurePage(session, emu)).rejects.toThrow(
      "Device / viewport emulation is not supported over a CDP connection — it reuses the running browser's own context.",
    );
    expect(playwright.chromium.connectOverCDP).not.toHaveBeenCalled();
  });

  it.each<Emulation>([{ locale: "fr-FR" }, { timezoneId: "Asia/Tokyo" }])(
    "refuses a locale or time zone before connecting (%o)",
    async (emu) => {
      const session = new BrowserSession(cdp);
      await expect(ensurePage(session, emu)).rejects.toThrow(
        "Locale / time zone emulation is not supported over a CDP connection — it reuses the running browser's own context, with that browser's language and time zone.",
      );
      expect(playwright.chromium.connectOverCDP).not.toHaveBeenCalled();
    },
  );

  it("opens its own tab in the running browser's first context, then reuses it", async () => {
    const theirs = fakeContext();
    const browser = fakeBrowser([theirs]);
    playwright.chromium.connectOverCDP.mockResolvedValue(browser);
    const session = new BrowserSession(cdp);

    const page = await ensurePage(session);
    expect(playwright.chromium.connectOverCDP).toHaveBeenCalledWith(
      "http://localhost:9222",
    );
    expect(theirs.newPage).toHaveBeenCalledTimes(1);
    expect(browser.newContext).not.toHaveBeenCalled();
    expect(await ensurePage(session)).toBe(page);
    expect(theirs.newPage).toHaveBeenCalledTimes(1);
    expect(playwright.chromium.connectOverCDP).toHaveBeenCalledTimes(1);
    expect(session.currentEmulationKey()).toBe("");
  });

  it("creates a context when the running browser has none, and a new tab once its own closes", async () => {
    const browser = fakeBrowser([]);
    playwright.chromium.connectOverCDP.mockResolvedValue(browser);
    const session = new BrowserSession(cdp);

    const first = await ensurePage(session);
    expect(browser.newContext).toHaveBeenCalledTimes(1);
    first.closed = true;
    const second = await ensurePage(session);
    expect(second).not.toBe(first);
    expect(playwright.chromium.connectOverCDP).toHaveBeenCalledTimes(1);
  });

  it("reconnects when the browser has disconnected", async () => {
    const gone = fakeBrowser([fakeContext()]);
    const fresh = fakeBrowser([fakeContext()]);
    playwright.chromium.connectOverCDP
      .mockResolvedValueOnce(gone)
      .mockResolvedValueOnce(fresh);
    const session = new BrowserSession(cdp);

    const first = await ensurePage(session);
    first.closed = true;
    gone.isConnected.mockReturnValue(false);
    await ensurePage(session);
    expect(playwright.chromium.connectOverCDP).toHaveBeenCalledTimes(2);
  });
});

describe("ensurePage on a launched browser", () => {
  it("launches headless by default with the configured executable", async () => {
    const browser = fakeBrowser();
    playwright.chromium.launch.mockResolvedValue(browser);
    const session = new BrowserSession({ executablePath: "/opt/chrome" });

    await ensurePage(session);
    expect(playwright.chromium.launch).toHaveBeenCalledWith({
      headless: true,
      executablePath: "/opt/chrome",
    });
    expect(browser.created[0]?.options).toEqual({});
  });

  it("builds the context from the device, with a viewport overriding the device's", async () => {
    const browser = fakeBrowser();
    playwright.chromium.launch.mockResolvedValue(browser);
    const session = new BrowserSession({ headless: false });

    await ensurePage(session, {
      device: "Pixel 7",
      viewport: { width: 500, height: 700 },
    });
    expect(playwright.chromium.launch).toHaveBeenCalledWith({
      headless: false,
    });
    expect(browser.created[0]?.options).toEqual({
      userAgent: "pixel-ua",
      viewport: { width: 500, height: 700 },
      isMobile: true,
    });
    expect(session.currentEmulationKey()).toBe(
      JSON.stringify({
        device: "Pixel 7",
        viewport: { width: 500, height: 700 },
      }),
    );
  });

  it("reuses the page while the emulation is unchanged, and rebuilds the context when it changes", async () => {
    const browser = fakeBrowser();
    playwright.chromium.launch.mockResolvedValue(browser);
    const session = new BrowserSession();

    const page = await ensurePage(session, { device: "Pixel 7" });
    expect(await ensurePage(session, { device: "Pixel 7" })).toBe(page);
    expect(browser.newContext).toHaveBeenCalledTimes(1);

    const resized = await ensurePage(session, {
      viewport: { width: 800, height: 600 },
    });
    expect(resized).not.toBe(page);
    expect(browser.created[0]?.closed).toBe(true);
    expect(browser.created[1]?.options).toEqual({
      viewport: { width: 800, height: 600 },
    });
    expect(playwright.chromium.launch).toHaveBeenCalledTimes(1);
  });

  it("builds the context with the locale and time zone, on top of the device", async () => {
    const browser = fakeBrowser();
    playwright.chromium.launch.mockResolvedValue(browser);
    const session = new BrowserSession();

    await ensurePage(session, {
      device: "Pixel 7",
      locale: "fr-FR",
      timezoneId: "Asia/Tokyo",
    });
    expect(browser.created[0]?.options).toEqual({
      userAgent: "pixel-ua",
      viewport: { width: 412, height: 839 },
      isMobile: true,
      locale: "fr-FR",
      timezoneId: "Asia/Tokyo",
    });
    expect(session.currentEmulationKey()).toBe(
      JSON.stringify({
        device: "Pixel 7",
        viewport: null,
        locale: "fr-FR",
        timezoneId: "Asia/Tokyo",
      }),
    );
  });

  it("rebuilds the context when only the locale or time zone changes", async () => {
    const browser = fakeBrowser();
    playwright.chromium.launch.mockResolvedValue(browser);
    const session = new BrowserSession();

    const page = await ensurePage(session, { locale: "fr-FR" });
    expect(await ensurePage(session, { locale: "fr-FR" })).toBe(page);
    const german = await ensurePage(session, { locale: "de-DE" });
    expect(german).not.toBe(page);
    const tokyo = await ensurePage(session, {
      locale: "de-DE",
      timezoneId: "Asia/Tokyo",
    });
    expect(tokyo).not.toBe(german);
    expect(browser.created.map((c) => c.options)).toEqual([
      { locale: "fr-FR" },
      { locale: "de-DE" },
      { locale: "de-DE", timezoneId: "Asia/Tokyo" },
    ]);
  });

  it.each<[Emulation, string]>([
    [
      { locale: "fr_FR!" },
      'Invalid locale "fr_FR!". Use a BCP 47 language tag such as "fr-FR", "de-DE", or "ja-JP".',
    ],
    [
      { locale: "" },
      'Invalid locale "". Use a BCP 47 language tag such as "fr-FR", "de-DE", or "ja-JP".',
    ],
    [
      { timezoneId: "Mars/Base" },
      'Unknown time zone "Mars/Base". Use an IANA time zone name such as "Europe/Paris", "Asia/Tokyo", or "America/New_York".',
    ],
  ])(
    "refuses %o without tearing down the current context",
    async (emu, message) => {
      const browser = fakeBrowser();
      playwright.chromium.launch.mockResolvedValue(browser);
      const session = new BrowserSession();

      await ensurePage(session);
      await expect(ensurePage(session, emu)).rejects.toThrow(message);
      expect(browser.created[0]?.closed).toBe(false);
      expect(browser.newContext).toHaveBeenCalledTimes(1);
      expect(session.hasPage()).toBe(true);
    },
  );

  it("keeps the current context when Chromium refuses a time zone Intl let through", async () => {
    const browser = fakeBrowser();
    playwright.chromium.launch.mockResolvedValue(browser);
    const session = new BrowserSession();

    const page = await ensurePage(session);
    // Chromium checks a time zone only as it creates the page.
    browser.newContext.mockImplementationOnce(async (options?: unknown) => {
      const context = fakeContext(options);
      context.newPage.mockRejectedValueOnce(
        new Error("browserContext.newPage: Invalid timezone ID: asia/tokyo"),
      );
      browser.created.push(context);
      return context;
    });
    await expect(
      ensurePage(session, { timezoneId: "asia/tokyo" }),
    ).rejects.toThrow(
      'Unknown time zone "asia/tokyo". Use an IANA time zone name such as "Europe/Paris", "Asia/Tokyo", or "America/New_York".',
    );
    expect(browser.created[0]?.closed).toBe(false);
    expect(browser.created[1]?.closed).toBe(true);
    expect(await ensurePage(session)).toBe(page);
  });

  it("refuses an unknown device without tearing down the current context", async () => {
    const browser = fakeBrowser();
    playwright.chromium.launch.mockResolvedValue(browser);
    const session = new BrowserSession();

    await ensurePage(session);
    await expect(ensurePage(session, { device: "Nokia 3310" })).rejects.toThrow(
      'Unknown device "Nokia 3310". Use a Playwright device name such as "iPhone 13", "Pixel 7", or "iPad Pro 11".',
    );
    expect(browser.created[0]?.closed).toBe(false);
    expect(session.hasPage()).toBe(true);
  });
});
