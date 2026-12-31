/**
 * End-to-end: `open_page`'s `locale` and `timezoneId` as an agent meets them.
 * A page that formats a date in the browser, and says which language and time
 * zone it ran in, reaches the tree as its readers hear it; changing either on
 * an open session rebuilds the context, and a value that isn't a language tag
 * or a time zone is refused with what to pass, the open page left as it was.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BrowserSession } from "@real-a11y-dev/browser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";

type ToolResult = {
  isError?: boolean;
  content: { type: string; text?: string }[];
};

function textOf(res: ToolResult): string {
  return res.content.map((c) => c.text ?? "").join("");
}

const PAGE =
  "data:text/html," +
  encodeURIComponent(
    `<title>Appointment</title><main><h1>Appointment</h1><p id="when"></p></main>
<script>
const at = new Date(Date.UTC(2026, 0, 15, 17, 30));
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
document.getElementById("when").textContent =
  "Starts " + at.toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" }) +
  " (" + tz + ", " + navigator.language + ")";
</script>`,
  );

const session = new BrowserSession({ headless: true });
let client: Client;

beforeAll(async () => {
  const server = buildServer(session);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "e2e", version: "0.0.0" });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
});

afterAll(async () => {
  await session.close();
});

const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as ToolResult;

describe("open_page locale / timezoneId", () => {
  it("reads the page in the language and time zone asked for, and names both", async () => {
    const opened = await call("open_page", {
      url: PAGE,
      locale: "fr-FR",
      timezoneId: "Asia/Tokyo",
    });
    expect(opened.isError).toBeFalsy();
    expect(textOf(opened)).toContain(
      "Title: Appointment\nLocale: fr-FR\nTime zone: Asia/Tokyo\n",
    );
    // The first page of a session: there was no context to rebuild.
    expect(textOf(opened)).not.toContain("Context:");
    expect(textOf(await call("get_semantic_tree"))).toContain(
      'paragraph "Starts 16 janvier 2026 à 02:30 (Asia/Tokyo, fr-FR)"',
    );
  });

  it("rebuilds the context when the locale changes on an open session", async () => {
    const opened = await call("open_page", {
      url: PAGE,
      locale: "de-DE",
      timezoneId: "Europe/Berlin",
    });
    expect(textOf(opened)).toContain(
      "\nContext: rebuilt for the new emulation — cookies, storage and page state from earlier calls in this session are gone\n",
    );
    // The same emulation again reuses the context, and says nothing.
    expect(
      textOf(
        await call("open_page", {
          url: PAGE,
          locale: "de-DE",
          timezoneId: "Europe/Berlin",
        }),
      ),
    ).not.toContain("Context:");
    expect(textOf(await call("get_semantic_tree"))).toContain(
      'paragraph "Starts 15. Januar 2026 um 18:30 (Europe/Berlin, de-DE)"',
    );
  });

  it.each([
    [
      { timezoneId: "Mars/Base" },
      'Unknown time zone "Mars/Base". Use an IANA time zone name such as "Europe/Paris", "Asia/Tokyo", or "America/New_York".',
    ],
    [
      { locale: "fr_FR" },
      'Invalid locale "fr_FR". Use a BCP 47 language tag such as "fr-FR", "de-DE", or "ja-JP".',
    ],
  ])(
    "refuses %o, saying what to pass, and keeps the open page",
    async (args, message) => {
      const res = await call("open_page", { url: PAGE, ...args });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toContain(message);
      expect(textOf(await call("get_semantic_tree"))).toContain(
        "(Europe/Berlin, de-DE)",
      );
    },
  );
});
