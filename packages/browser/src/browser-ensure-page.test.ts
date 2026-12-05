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
