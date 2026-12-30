import { describe, it, expect } from "vitest";

import {
  prefixNodeId,
  parseNodeId,
  normalizeUrl,
  urlsMatch,
  planFrameAnnouncementResponse,
  handledByOwnListener,
  planHighlight,
  planFrameHello,
  isExtensionPageSender,
  isPanelWindow,
  isTrustedSender,
  lookupOrder,
  panelWindowFor,
  resolvePanelTargetTab,
  shouldPanelAcceptMessage,
  describeBroadcastDelivery,
  isUnreachablePageResponse,
  groupPlanByTab,
  type PlannedTabMessage,
} from "./routing.js";

describe("prefixNodeId", () => {
  it("leaves top-frame ids unchanged (no prefix for frame 0)", () => {
    expect(prefixNodeId(0, "abc")).toBe("abc");
    expect(prefixNodeId(0, "sn-42")).toBe("sn-42");
  });

  it("prefixes child-frame ids with `f<frameId>-`", () => {
    expect(prefixNodeId(5, "abc")).toBe("f5-abc");
    expect(prefixNodeId(137, "sn-42")).toBe("f137-sn-42");
  });

  it("preserves hyphens inside the local id", () => {
    expect(prefixNodeId(5, "abc-def-ghi")).toBe("f5-abc-def-ghi");
  });
});

describe("parseNodeId", () => {
  it("returns frame 0 and the id unchanged when no prefix", () => {
    expect(parseNodeId("abc")).toEqual({ frameId: 0, localId: "abc" });
    expect(parseNodeId("sn-42")).toEqual({ frameId: 0, localId: "sn-42" });
  });

  it("parses `f<n>-<id>` into frame id and local id", () => {
    expect(parseNodeId("f5-abc")).toEqual({ frameId: 5, localId: "abc" });
    expect(parseNodeId("f137-sn-42")).toEqual({
      frameId: 137,
      localId: "sn-42",
    });
  });

  it("preserves hyphens in the local id when parsing", () => {
    expect(parseNodeId("f5-abc-def-ghi")).toEqual({
      frameId: 5,
      localId: "abc-def-ghi",
    });
  });

  it("is a round-trip inverse of prefixNodeId", () => {
    for (const [fid, lid] of [
      [0, "abc"],
      [0, "sn-42"],
      [5, "abc"],
      [137, "sn-42"],
      [9, "abc-def"],
    ] as const) {
      const prefixed = prefixNodeId(fid, lid);
      expect(parseNodeId(prefixed)).toEqual({ frameId: fid, localId: lid });
    }
  });
});

describe("normalizeUrl", () => {
  it("strips the hash", () => {
    expect(normalizeUrl("https://example.com/path#section")).toBe(
      "https://example.com/path",
    );
  });

  it("strips the search/query", () => {
    expect(normalizeUrl("https://example.com/path?q=hello")).toBe(
      "https://example.com/path",
    );
  });

  it("strips a trailing slash", () => {
    expect(normalizeUrl("https://example.com/")).toBe("https://example.com");
    expect(normalizeUrl("https://example.com/docs/")).toBe(
      "https://example.com/docs",
    );
  });

  it("preserves the path when there is no trailing slash", () => {
    expect(normalizeUrl("https://example.com/docs/guide")).toBe(
      "https://example.com/docs/guide",
    );
  });

  it("returns the input unchanged when it cannot be parsed", () => {
    expect(normalizeUrl("about:blank")).toBe("about:blank");
    expect(normalizeUrl("not-a-url")).toBe("not-a-url");
  });

  it("keeps the search but still strips the hash under keepQuery", () => {
    expect(
      normalizeUrl("https://example.com/path?q=hello#section", {
        keepQuery: true,
      }),
    ).toBe("https://example.com/path?q=hello");
  });

  it("keeps urls differing only by query distinct under keepQuery", () => {
    const opts = { keepQuery: true };
    expect(normalizeUrl("https://example.com/embed?id=1", opts)).not.toBe(
      normalizeUrl("https://example.com/embed?id=2", opts),
    );
    // ...which is exactly what the default (lenient) form cannot do.
    expect(normalizeUrl("https://example.com/embed?id=1")).toBe(
      normalizeUrl("https://example.com/embed?id=2"),
    );
  });

  it("still strips a trailing slash under keepQuery", () => {
    expect(
      normalizeUrl("https://example.com/docs/?a=1", { keepQuery: true }),
    ).toBe("https://example.com/docs?a=1");
  });
});

describe("urlsMatch", () => {
  it("returns true for identical urls", () => {
    expect(urlsMatch("https://example.com/a", "https://example.com/a")).toBe(
      true,
    );
  });

  it("returns true ignoring trailing slash", () => {
    expect(urlsMatch("https://example.com/a/", "https://example.com/a")).toBe(
      true,
    );
  });

  it("returns true ignoring search and hash", () => {
    expect(
      urlsMatch("https://example.com/a?q=1#top", "https://example.com/a"),
    ).toBe(true);
  });

  it("resolves a relative iframe src against the parent url", () => {
    expect(
      urlsMatch(
        "/embed/widget",
        "https://example.com/embed/widget",
        "https://example.com/host",
      ),
    ).toBe(true);
  });

  it("returns false for empty src", () => {
    expect(urlsMatch("", "https://example.com/a")).toBe(false);
  });

  it("returns false for about:blank iframes", () => {
    expect(urlsMatch("about:blank", "https://example.com/a")).toBe(false);
  });

  it("returns false for different origins", () => {
    expect(urlsMatch("https://other.com/a", "https://example.com/a")).toBe(
      false,
    );
  });

  it("returns false for different paths on same origin", () => {
    expect(urlsMatch("https://example.com/a", "https://example.com/b")).toBe(
      false,
    );
  });

  it("separates same-path embeds by query under matchQuery", () => {
    const frameUrl = "https://embed.test/e?id=1";
    // Lenient (default) comparison cannot tell the two srcs apart...
    expect(urlsMatch("https://embed.test/e?id=2", frameUrl)).toBe(true);
    // ...the strict one does.
    expect(
      urlsMatch("https://embed.test/e?id=2", frameUrl, undefined, {
        matchQuery: true,
      }),
    ).toBe(false);
    expect(
      urlsMatch("https://embed.test/e?id=1", frameUrl, undefined, {
        matchQuery: true,
      }),
    ).toBe(true);
  });

  it("resolves a relative src before comparing under matchQuery", () => {
    expect(
      urlsMatch(
        "/embed/widget?id=7",
        "https://example.com/embed/widget?id=7",
        "https://example.com/host",
        { matchQuery: true },
      ),
    ).toBe(true);
  });

  it("still ignores the hash under matchQuery", () => {
    expect(
      urlsMatch(
        "https://example.com/a?q=1#top",
        "https://example.com/a?q=1",
        undefined,
        { matchQuery: true },
      ),
    ).toBe(true);
  });
});

describe("planFrameAnnouncementResponse", () => {
  const baseOpts = {
    tabId: 42,
    frameId: 0,
    isNewTopFrame: false,
    sidepanelConnected: false,
    curtainOn: false,
    focusTracker: true,
  };

  it("sends nothing when panel is closed and curtain is off", () => {
    expect(planFrameAnnouncementResponse(baseOpts)).toEqual([]);
  });

  it("re-asserts observing + focus tracker to the announcing frame when panel is connected", () => {
    // Cold-start / SW-revival race fix: every frame that announces itself
    // while the panel is open immediately gets SET_OBSERVING + SET_FOCUS_TRACKER,
    // so there is no window where the panel is open but the frame is idle.
    const plan = planFrameAnnouncementResponse({
      ...baseOpts,
      sidepanelConnected: true,
    });

    expect(plan).toEqual([
      {
        tabId: 42,
        frameId: 0,
        body: { type: "SET_OBSERVING", payload: { enabled: true } },
      },
      {
        tabId: 42,
        frameId: 0,
        body: { type: "SET_FOCUS_TRACKER", payload: { enabled: true } },
      },
    ]);
  });

  it("targets the specific announcing frame, not the whole tab", () => {
    // Important for iframes: the tracker needs to be enabled in every
    // frame that shows tracked elements, not only the top frame.
    const plan = planFrameAnnouncementResponse({
      ...baseOpts,
      frameId: 7,
      sidepanelConnected: true,
    });

    expect(plan[0]).toMatchObject({ tabId: 42, frameId: 7 });
  });

  it("re-applies the curtain when a new top frame appears and curtain was on", () => {
    // When the user navigates to a new URL, the tab's new top frame
    // doesn't inherit the curtain state — we push it back explicitly.
    const plan = planFrameAnnouncementResponse({
      ...baseOpts,
      isNewTopFrame: true,
      curtainOn: true,
    });

    expect(plan).toEqual([
      {
        tabId: 42,
        body: { type: "TOGGLE_CURTAIN", payload: { visible: true } },
      },
    ]);
  });

  it("does not re-apply the curtain to subframes", () => {
    const plan = planFrameAnnouncementResponse({
      ...baseOpts,
      frameId: 3,
      isNewTopFrame: false,
      curtainOn: true,
    });

    expect(plan.find((m) => m.body.type === "TOGGLE_CURTAIN")).toBeUndefined();
  });

  it("does not re-apply the curtain if it was off", () => {
    const plan = planFrameAnnouncementResponse({
      ...baseOpts,
      isNewTopFrame: true,
      curtainOn: false,
    });

    expect(plan.find((m) => m.body.type === "TOGGLE_CURTAIN")).toBeUndefined();
  });

  it("re-asserts observing with the tree the panel last asked the tab for, which a frame that missed the request sends", () => {
    const tree = { framesOnly: false } as const;
    const plan = planFrameAnnouncementResponse({
      ...baseOpts,
      frameId: 4,
      sidepanelConnected: true,
      tree,
    });

    expect(plan[0]).toEqual({
      tabId: 42,
      frameId: 4,
      body: { type: "SET_OBSERVING", payload: { enabled: true, tree } },
    });
  });

  it("re-asserts the tracker as the panel last set it, so Focus OFF holds through page updates", () => {
    const plan = planFrameAnnouncementResponse({
      ...baseOpts,
      sidepanelConnected: true,
      focusTracker: false,
    });

    expect(plan.find((m) => m.body.type === "SET_FOCUS_TRACKER")).toEqual({
      tabId: 42,
      frameId: 0,
      body: { type: "SET_FOCUS_TRACKER", payload: { enabled: false } },
    });
  });

  it("combines curtain + tracker messages when both conditions apply", () => {
    const plan = planFrameAnnouncementResponse({
      ...baseOpts,
      isNewTopFrame: true,
      sidepanelConnected: true,
      curtainOn: true,
    });

    expect(plan).toHaveLength(3);
    expect(plan.map((m) => m.body.type)).toEqual([
      "TOGGLE_CURTAIN",
      "SET_OBSERVING",
      "SET_FOCUS_TRACKER",
    ]);
  });
});

describe("planFrameHello", () => {
  it("sends nothing when the panel is closed (no observing on a page with no panel)", () => {
    expect(
      planFrameHello({
        tabId: 42,
        frameId: 0,
        sidepanelConnected: false,
        focusTracker: true,
      }),
    ).toEqual([]);
  });

  it("arms observing + focus tracker on the announcing frame when connected", () => {
    expect(
      planFrameHello({
        tabId: 42,
        frameId: 0,
        sidepanelConnected: true,
        focusTracker: true,
      }),
    ).toEqual([
      {
        tabId: 42,
        frameId: 0,
        body: { type: "SET_OBSERVING", payload: { enabled: true } },
      },
      {
        tabId: 42,
        frameId: 0,
        body: { type: "SET_FOCUS_TRACKER", payload: { enabled: true } },
      },
    ]);
  });

  it("targets the announcing subframe, not the whole tab", () => {
    const plan = planFrameHello({
      tabId: 42,
      frameId: 9,
      sidepanelConnected: true,
      focusTracker: true,
    });
    for (const item of plan) expect(item).toMatchObject({ frameId: 9 });
  });

  it("arms the frame with the tree the panel last asked the tab for, so one loading after the request sends it", () => {
    const tree = { framesOnly: false } as const;
    const plan = planFrameHello({
      tabId: 42,
      frameId: 9,
      sidepanelConnected: true,
      focusTracker: true,
      tree,
    });
    expect(plan[0]).toEqual({
      tabId: 42,
      frameId: 9,
      body: { type: "SET_OBSERVING", payload: { enabled: true, tree } },
    });
  });

  it("sets the tracker as the panel last set it for the tab", () => {
    const plan = planFrameHello({
      tabId: 42,
      frameId: 0,
      sidepanelConnected: true,
      focusTracker: false,
    });
    expect(plan.find((m) => m.body.type === "SET_FOCUS_TRACKER")).toMatchObject(
      { body: { payload: { enabled: false } } },
    );
  });
});

describe("isTrustedSender", () => {
  const OWN = "abcdefghijklmnopabcdefghijklmnop"; // our extension id

  it("accepts a message from our own extension (sender.id === ownId)", () => {
    expect(isTrustedSender({ id: OWN }, OWN)).toBe(true);
  });

  it("accepts even when the sender carries a tab (content-script message)", () => {
    // A content script's message still has sender.id === our extension id;
    // the extra sender.tab must not change the trust decision.
    const contentSender = { id: OWN, tab: { id: 5 } };
    expect(isTrustedSender(contentSender, OWN)).toBe(true);
  });

  it("rejects a foreign extension id", () => {
    expect(isTrustedSender({ id: "some-other-extension-id" }, OWN)).toBe(false);
  });

  it("rejects a sender with no id", () => {
    expect(isTrustedSender({}, OWN)).toBe(false);
  });

  it("rejects an undefined sender", () => {
    expect(isTrustedSender(undefined, OWN)).toBe(false);
  });

  it("rejects when our own id is unavailable, even if the sender also lacks one", () => {
    // Guards the undefined === undefined trap: no id on either side must
    // NOT read as trusted.
    expect(isTrustedSender({}, undefined)).toBe(false);
    expect(isTrustedSender(undefined, undefined)).toBe(false);
    expect(isTrustedSender({ id: "" }, "")).toBe(false);
  });
});

describe("isExtensionPageSender", () => {
  const OWN = "abcdefghijklmnopabcdefghijklmnop";
  const ORIGIN = `chrome-extension://${OWN}/`;

  it("accepts the side panel", () => {
    expect(
      isExtensionPageSender(
        { id: OWN, url: `${ORIGIN}sidepanel/index.html` },
        OWN,
        ORIGIN,
      ),
    ).toBe(true);
  });

  it("accepts the panel opened as a tab", () => {
    expect(
      isExtensionPageSender(
        { id: OWN, url: `${ORIGIN}sidepanel/index.html`, tab: { id: 3 } } as {
          id: string;
          url: string;
        },
        OWN,
        ORIGIN,
      ),
    ).toBe(true);
  });

  it("rejects a content script, which carries our id and a page URL", () => {
    expect(
      isExtensionPageSender(
        { id: OWN, url: "https://example.com/" },
        OWN,
        ORIGIN,
      ),
    ).toBe(false);
  });

  it("rejects another extension's page and a sender with no URL", () => {
    expect(
      isExtensionPageSender(
        { id: OWN, url: "chrome-extension://someoneelse/page.html" },
        OWN,
        ORIGIN,
      ),
    ).toBe(false);
    expect(isExtensionPageSender({ id: OWN }, OWN, ORIGIN)).toBe(false);
    expect(
      isExtensionPageSender({ id: OWN, url: ORIGIN }, OWN, undefined),
    ).toBe(false);
  });
});

// ─── planPanelDisconnectCleanup ─────────────────────────────────────────────

import {
  planPanelDisconnectCleanup,
  planPanelDisconnectCleanupAllTabs,
} from "./routing.js";

describe("planPanelDisconnectCleanup", () => {
  it("disables the focus tracker and clears the highlight when curtain is off", () => {
    const plan = planPanelDisconnectCleanup({ tabId: 17, curtainOn: false });

    expect(plan.map((m) => m.body)).toEqual([
      { type: "SET_OBSERVING", payload: { enabled: false } },
      { type: "SET_FOCUS_TRACKER", payload: { enabled: false } },
      { type: "CLEAR_HIGHLIGHT" },
    ]);
    expect(plan.every((m) => m.tabId === 17)).toBe(true);
  });

  it("ALSO lifts the curtain when it was on", () => {
    // Regression: the curtain used to stay up after the panel closed,
    // leaving the user staring at a black overlay with no UI to dismiss it.
    const plan = planPanelDisconnectCleanup({ tabId: 17, curtainOn: true });

    const types = plan.map((m) => m.body.type);
    expect(types).toContain("TOGGLE_CURTAIN");

    const curtainMsg = plan.find((m) => m.body.type === "TOGGLE_CURTAIN");
    expect(curtainMsg?.body).toEqual({
      type: "TOGGLE_CURTAIN",
      payload: { visible: false },
    });
  });

  it("emits messages as tab-wide broadcasts (no frameId set)", () => {
    // The cleanup needs to reach every frame — main and sub. A frameId
    // would route only to one frame.
    const plan = planPanelDisconnectCleanup({ tabId: 17, curtainOn: true });

    for (const item of plan) {
      expect(item.frameId).toBeUndefined();
    }
  });
});

describe("planPanelDisconnectCleanupAllTabs", () => {
  it("cleans up EVERY tab, not just the active one", () => {
    // Regression: disconnect used to tear down only the active tab, so a
    // background tab's curtain and focus overlays lingered after the panel
    // closed with no way to dismiss them.
    const plan = planPanelDisconnectCleanupAllTabs({
      tabIds: [1, 2, 3],
      curtainTabs: new Set(),
    });

    // three tabs × { SET_OBSERVING, SET_FOCUS_TRACKER, CLEAR_HIGHLIGHT }
    expect(plan).toHaveLength(9);
    for (const tabId of [1, 2, 3]) {
      const forTab = plan
        .filter((m) => m.tabId === tabId)
        .map((m) => m.body.type);
      expect(forTab).toEqual([
        "SET_OBSERVING",
        "SET_FOCUS_TRACKER",
        "CLEAR_HIGHLIGHT",
      ]);
    }
  });

  it("lifts the curtain only on tabs where it was on", () => {
    const plan = planPanelDisconnectCleanupAllTabs({
      tabIds: [1, 2],
      curtainTabs: new Set([2]),
    });

    const curtainTabs = plan
      .filter((m) => m.body.type === "TOGGLE_CURTAIN")
      .map((m) => m.tabId);
    expect(curtainTabs).toEqual([2]);
  });

  it("dedupes repeated tab ids", () => {
    const plan = planPanelDisconnectCleanupAllTabs({
      tabIds: [1, 1, 2, 1],
      curtainTabs: new Set(),
    });

    expect(plan).toHaveLength(6); // 2 unique tabs × 3 messages
    expect(new Set(plan.map((m) => m.tabId))).toEqual(new Set([1, 2]));
  });

  it("returns an empty plan when no tab has state", () => {
    expect(
      planPanelDisconnectCleanupAllTabs({ tabIds: [], curtainTabs: new Set() }),
    ).toEqual([]);
  });
});

describe("resolvePanelTargetTab", () => {
  it("prefers the panel-stamped tabId over activeTabId", () => {
    // After a tab switch, activeTabId flips before the panel clears —
    // stamping the bound tab keeps DISPATCH_ACTION on the right page.
    expect(resolvePanelTargetTab(10, 99)).toBe(10);
  });

  it("falls back to activeTabId when the message has no tabId", () => {
    expect(resolvePanelTargetTab(undefined, 42)).toBe(42);
  });

  it("returns null when neither source has a tab", () => {
    expect(resolvePanelTargetTab(undefined, null)).toBeNull();
  });
});

describe("planHighlight", () => {
  it("previews on hover: no page scroll and no real focus move", () => {
    // Hover and select used to share one behaviour, so sweeping the pointer
    // down the tree scroll-jumped the host page and fired its focus/blur
    // handlers once per row crossed.
    expect(planHighlight({ hover: true })).toEqual({
      scroll: false,
      moveFocus: false,
    });
  });

  it("scrolls and moves focus for a selection", () => {
    expect(planHighlight({ hover: false })).toEqual({
      scroll: true,
      moveFocus: true,
    });
  });

  it("treats an absent hover flag as a selection", () => {
    // Older panel builds omit the flag entirely; selection is the safe default
    // because it preserves the click/arrow-key behaviour.
    expect(planHighlight({})).toEqual({ scroll: true, moveFocus: true });
  });

  it("scrolls to a TIMELINE line's node and leaves focus where it is", () => {
    // Focusing the node would record a focus move the panel made, not the
    // page.
    expect(planHighlight({ keepFocus: true })).toEqual({
      scroll: true,
      moveFocus: false,
    });
  });
});

describe("shouldPanelAcceptMessage", () => {
  const MY_TAB = 7;

  describe("the frame-scoped events reach the panel twice", () => {
    // One `focusin` inside an iframe produces TWO deliveries to the panel:
    // the content script's own sendMessage (no frame, no tabId stamp) and the
    // background's forward (its frame and tabId stamped). The panel must act
    // on the relayed one only: the direct copy's page keys number frame 2's
    // document, and read as the top frame's they follow focus to an
    // unrelated row.
    const deliveriesFor = (type: string) => [
      // direct from the iframe's content script
      { type, messageTabId: undefined, senderTabId: MY_TAB, myTabId: MY_TAB },
      // relayed by the background
      { type, messageTabId: MY_TAB, senderTabId: undefined, myTabId: MY_TAB },
    ];

    it("accepts exactly one of the two FOCUS_CHANGED deliveries — the relayed one", () => {
      expect(
        deliveriesFor("FOCUS_CHANGED").map(shouldPanelAcceptMessage),
      ).toEqual([false, true]);
    });

    it("drops the direct FOCUS_CHANGED copy from the top frame too", () => {
      // The top frame's direct copy looks harmless — but accepting it still
      // double-handles every focus change, and the rule is not worth making
      // frame-dependent when the panel cannot tell which frame a direct copy
      // came from.
      expect(
        shouldPanelAcceptMessage({
          type: "FOCUS_CHANGED",
          senderTabId: MY_TAB,
          myTabId: MY_TAB,
        }),
      ).toBe(false);
    });

    it("drops the direct FOCUS_CHANGED copy before the panel knows its tab", () => {
      // The duplicate is wrong regardless of tab binding, so the relay
      // requirement is not conditional on myTabId being known.
      expect(
        shouldPanelAcceptMessage({
          type: "FOCUS_CHANGED",
          senderTabId: MY_TAB,
          myTabId: null,
        }),
      ).toBe(false);
    });
  });

  describe("content-direct messages that are not frame-scoped", () => {
    it("accepts LIVE_REGION straight from the content script", () => {
      // LIVE_REGION is the mirror case: the background no-ops its forward,
      // so the direct copy is the only one — and its payload is text, which
      // names no frame's document.
      expect(
        shouldPanelAcceptMessage({
          type: "LIVE_REGION",
          senderTabId: MY_TAB,
          myTabId: MY_TAB,
        }),
      ).toBe(true);
    });

    it("drops LIVE_REGION from another tab", () => {
      expect(
        shouldPanelAcceptMessage({
          type: "LIVE_REGION",
          senderTabId: 99,
          myTabId: MY_TAB,
        }),
      ).toBe(false);
    });
  });

  describe("tab scoping", () => {
    it("drops a relayed message stamped with another tab", () => {
      expect(
        shouldPanelAcceptMessage({
          type: "TREE_DATA",
          messageTabId: 99,
          myTabId: MY_TAB,
        }),
      ).toBe(false);
    });

    it("accepts a relayed message stamped with our tab", () => {
      expect(
        shouldPanelAcceptMessage({
          type: "TREE_DATA",
          messageTabId: MY_TAB,
          myTabId: MY_TAB,
        }),
      ).toBe(true);
    });

    it("prefers the message stamp over the sender's tab", () => {
      expect(
        shouldPanelAcceptMessage({
          type: "TREE_DATA",
          messageTabId: MY_TAB,
          senderTabId: 99,
          myTabId: MY_TAB,
        }),
      ).toBe(true);
    });

    it("accepts a message with no tab on either side", () => {
      // Panel-internal and future message types have nothing to compare.
      expect(
        shouldPanelAcceptMessage({ type: "TREE_DATA", myTabId: MY_TAB }),
      ).toBe(true);
    });

    it("accepts anything before the panel has learned its tab", () => {
      expect(
        shouldPanelAcceptMessage({
          type: "TREE_DATA",
          messageTabId: 99,
          myTabId: null,
        }),
      ).toBe(true);
    });
  });

  it("never filters ACTIVE_TAB_CHANGED — it is how the panel learns its tab", () => {
    expect(
      shouldPanelAcceptMessage({
        type: "ACTIVE_TAB_CHANGED",
        messageTabId: 99,
        myTabId: MY_TAB,
      }),
    ).toBe(true);
  });

  it("never filters TAB_CLOSED — the tab may be one the panel has just taken", () => {
    expect(
      shouldPanelAcceptMessage({
        type: "TAB_CLOSED",
        messageTabId: 99,
        myTabId: MY_TAB,
      }),
    ).toBe(true);
  });
});

describe("panelWindowFor", () => {
  const LAST_NORMAL = 1;

  it("shows an ordinary window's tab in that window's own panel", () => {
    expect(
      panelWindowFor({
        windowId: 2,
        windowType: "normal",
        lastNormalWindowId: LAST_NORMAL,
      }),
    ).toBe(2);
  });

  it("shows a popup in the last ordinary window's panel", () => {
    expect(
      panelWindowFor({
        windowId: 3,
        windowType: "popup",
        lastNormalWindowId: LAST_NORMAL,
      }),
    ).toBe(LAST_NORMAL);
  });

  it("shows a popup in no panel before an ordinary window is known", () => {
    expect(
      panelWindowFor({
        windowId: 3,
        windowType: "popup",
        lastNormalWindowId: null,
      }),
    ).toBeNull();
  });

  it("shows an app's window, a DevTools window, or one of no known type, in no panel", () => {
    for (const windowType of ["app", "devtools", "panel", undefined]) {
      expect(
        panelWindowFor({
          windowId: 3,
          windowType,
          lastNormalWindowId: LAST_NORMAL,
        }),
      ).toBeNull();
    }
  });
});

describe("isPanelWindow", () => {
  it("takes the tab of its own window, and not another window's", () => {
    expect(isPanelWindow(1, 1)).toBe(true);
    expect(isPanelWindow(2, 1)).toBe(false);
  });

  it("takes every one when it can't know its own window", () => {
    expect(isPanelWindow(2, null)).toBe(true);
  });
});

describe("lookupOrder", () => {
  it("lets what happens now write, every time", () => {
    const order = lookupOrder<string>();
    expect(order.claim("a")).toBe(true);
    expect(order.claim("a")).toBe(true);
  });

  it("refuses a look-up older than the last write to its key", () => {
    const order = lookupOrder<string>();
    const older = order.begin();
    const newer = order.begin();
    expect(order.claim("a", newer)).toBe(true);
    expect(order.claim("a", older)).toBe(false);
  });

  it("lets a newer look-up write over an older one's answer", () => {
    const order = lookupOrder<string>();
    const older = order.begin();
    const newer = order.begin();
    expect(order.claim("a", older)).toBe(true);
    expect(order.claim("a", newer)).toBe(true);
  });

  it("refuses a look-up begun before something that happened since", () => {
    const order = lookupOrder<string>();
    const since = order.begin();
    expect(order.claim("a")).toBe(true);
    expect(order.claim("a", since)).toBe(false);
  });

  it("orders each key on its own", () => {
    const order = lookupOrder<string>();
    const older = order.begin();
    expect(order.claim("a")).toBe(true);
    expect(order.claim("b", older)).toBe(true);
  });

  it("lets one look-up write the same key again", () => {
    const order = lookupOrder<string>();
    const since = order.begin();
    expect(order.claim("a", since)).toBe(true);
    expect(order.claim("a", since)).toBe(true);
  });

  it("keeps nothing for a key it was told to forget", () => {
    const order = lookupOrder<string>();
    const older = order.begin();
    expect(order.claim("a")).toBe(true);
    order.forget("a");
    expect(order.claim("a", older)).toBe(true);
  });
});

describe("describeBroadcastDelivery", () => {
  it("reports success when the send callback saw no error", () => {
    expect(describeBroadcastDelivery(undefined)).toEqual({ success: true });
  });

  it("reports a restricted page when nothing in the tab received it", () => {
    expect(
      describeBroadcastDelivery({
        message:
          "Could not establish connection. Receiving end does not exist.",
      }),
    ).toEqual({ success: false, error: "restricted-page" });
  });

  it("does not call a vanished tab a restricted page", () => {
    // A re-extract queued before the user closed the tab lands after it is
    // gone. That is a failure, but telling the user Chrome forbids
    // extensions on this page would be a lie.
    expect(
      describeBroadcastDelivery({ message: "No tab with id: 42." }),
    ).toEqual({ success: false, error: "No tab with id: 42." });
  });

  it("still fails, with a placeholder, when the error carries no message", () => {
    expect(describeBroadcastDelivery({})).toEqual({
      success: false,
      error: "send failed",
    });
  });
});

describe("isUnreachablePageResponse", () => {
  it("recognises the background's restricted-page reply", () => {
    expect(
      isUnreachablePageResponse({ success: false, error: "restricted-page" }),
    ).toBe(true);
  });

  it("rejects a success reply", () => {
    expect(isUnreachablePageResponse({ success: true })).toBe(false);
  });

  it("rejects a failure for some other reason", () => {
    // "No active tab" is a panel-side race, and "No tab with id" is a tab
    // that closed — neither is a page the extension can never reach, so
    // rendering the restricted-page message for them would be wrong.
    expect(
      isUnreachablePageResponse({ success: false, error: "No active tab" }),
    ).toBe(false);
    expect(
      isUnreachablePageResponse({
        success: false,
        error: "No tab with id: 42.",
      }),
    ).toBe(false);
  });

  it("rejects a missing reply", () => {
    // The reply is `undefined` when the MV3 worker died before answering.
    expect(isUnreachablePageResponse(undefined)).toBe(false);
    expect(isUnreachablePageResponse(null)).toBe(false);
  });
});

describe("handledByOwnListener", () => {
  it("leaves native mode's and the TIMELINE view's messages to their own listeners", () => {
    for (const type of ["NATIVE_READ", "TIMELINE_START", "TIMELINE_EVENTS"]) {
      expect(handledByOwnListener({ type })).toBe(true);
    }
  });

  it("routes everything else", () => {
    for (const message of [
      { type: "LIVE_REGION" },
      { type: "FRAME_TREE_DATA" },
      { type: 3 },
      null,
      undefined,
    ]) {
      expect(handledByOwnListener(message)).toBe(false);
    }
  });
});

describe("groupPlanByTab", () => {
  it("groups message bodies by tab, keeping plan order", () => {
    const [a, b, c] = ["a", "b", "c"].map((type) => ({ type }));
    const grouped = groupPlanByTab([
      { tabId: 1, body: a },
      { tabId: 2, body: b },
      { tabId: 1, body: c },
    ] as PlannedTabMessage[]);
    expect([...grouped]).toEqual([
      [1, [a, c]],
      [2, [b]],
    ]);
  });
});
