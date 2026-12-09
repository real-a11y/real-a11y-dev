// The timeline view's recorder (ADR-0002): what a keyboard and screen-reader
// user meets during an interaction, where focus goes and what live regions
// announce, as events in the order the page made them. It runs in the page
// on every surface; `serialize`'s `serializeTimeline` writes the lines.

import {
  safeDefaultView,
  safeNodeType,
  safeIsConnected,
  safeOwnerDocument,
  safeShadowRoot,
} from "../extraction/clobber-safe.js";
import { renderingParent } from "../extraction/flat-tree.js";
import { getImplicitRole } from "../extraction/role-map.js";

import {
  freeze,
  timelineProblem,
  type TimelineAnnounceEvent,
  type TimelineEvent,
  type TimelineOptions,
  type TimelineRecording,
} from "./timeline-events.js";
import {
  type FocusLine,
  focusSettled,
  type Named,
  heardFurtherOut,
  interactionOf,
  listenForActs,
  nodeStop,
  type NotedAct,
  placeAct,
  ChoiceRun,
  togglesOnClick,
  TypingRun,
} from "./timeline-interactions.js";
import {
  announcedRead,
  announcedText,
  audibleRead,
  gains,
  heardAt,
  heldFrom,
  holds,
  isLive,
  type Mark,
  regionLevel,
  renderedIn,
  type Said,
  focusedIn,
} from "./timeline-regions.js";
import { RootScope } from "./timeline-scope.js";

/** What a block put on the page: the regions it inserted in the root, and
 *  any node it added that holds the root, above it. */
interface Inserted {
  regions: Set<Element>;
  above: Element[];
}

/** Note a change to the regions at a point in their block; `inserted` when
 *  the change put them on the page. */
type Touch = (regions: Element[], at: number, inserted?: boolean) => void;

/**
 * An event, and where in its block it happened: record `i` is at `2i + 1`,
 * and a focus event before record `k` at `2k`, so the two sort together. An
 * interaction before record `k` is a quarter either side of `2k`, by
 * whether a focus move there came before it ({@link placeAct}). `el` is the
 * field a type event names.
 */
interface Pending {
  at: number;
  event: TimelineEvent;
  el?: Element | null;
}

/** A focus event: before which record it happened, where in the root focus
 *  went (null while it is leaving, or outside the root), and, if the block
 *  had changed the page by then, what each region said aloud there
 *  ({@link heardAt}). */
interface Move {
  at: number;
  to: Element | null;
  said?: Map<Element, Said>;
}

/** An interaction, and what each region said aloud at it, as at a move. */
type Noted = NotedAct & { said?: Map<Element, Said> };

class TimelineRecorder {
  // Through the prototypes: a page's `<form name="addEventListener">` shadows
  // the document's own, and a form's control named `getRootNode` its. Read
  // here, not at module scope, so importing this package in plain Node, with
  // no DOM, doesn't throw.
  private readonly addListener = EventTarget.prototype.addEventListener;
  private readonly removeListener = EventTarget.prototype.removeEventListener;
  private readonly getRootNode = Node.prototype.getRootNode;
  /** Where focus rests among a choice field's options, under strict mode. */
  private readonly choices = new ChoiceRun();
  /** Open shadow roots on focus's path. A move within one stops at its host
   *  and never reaches the document, so each is listened to as well. */
  private readonly shadowRoots = new Set<ShadowRoot>();
  private readonly events: TimelineEvent[] = [];
  /** How many of them `onEvents` has had. */
  private sent = 0;
  /** A call to `onEvents` is running. */
  private delivering = false;
  /** Each region's text as last read; gone once it empties. */
  private readonly lastText = new WeakMap<Element, string>();
  /** The text nodes that text came from, which count as said ({@link gains}). */
  private readonly lastFrom = new WeakMap<Element, Map<Text, string>>();
  private readonly doc: Document;
  private readonly scope: RootScope;
  private readonly observer: MutationObserver;
  /** What the page changed since the block last settled, in order. */
  private records: MutationRecord[] = [];
  /** The focus events among those changes. */
  private moves: Move[] = [];
  /** The interactions among them. */
  private acts: Noted[] = [];
  /** The focused node as read at an interaction after a move in the block,
   *  and how many moves had been noted: the focus line before it shows it as
   *  it was then, not after the interaction's handler ran. */
  private focusReads: { n: number; el: Element; named: Named }[] = [];
  /** Counts the page's changes for an interaction, so that noting one
   *  leaves `observer`'s records, and so where its blocks end, alone. */
  private readonly counter: MutationObserver;
  /** How many changes the block has made, as `counter` last counted. */
  private counted = 0;
  /** Where in the block the regions were last read, and what they said. */
  private lastRead: Mark | undefined;
  private readonly typing = new TypingRun();
  /** A settle is queued for the end of this synchronous block. */
  private scheduled = false;
  /** Focus has left one element for another and not arrived yet. */
  private leaving = false;
  /** The focused element as last read, inside the root or not. */
  private seen: Element | null = null;
  /** The element the last focus event named, or null for `(none)`. */
  private focused: Element | null = null;
  /** Every event, once stopped. */
  private done: readonly TimelineEvent[] | null = null;

  constructor(
    private readonly root: Element,
    private readonly options: Required<Omit<TimelineOptions, "onEvents">> &
      Pick<TimelineOptions, "onEvents">,
  ) {
    this.doc = safeOwnerDocument(root);
    this.scope = new RootScope(root, this.doc);
    if (options.announcements) this.readBaseline();
    // Delivered once the page's synchronous block has run, which is when
    // the block settles.
    this.observer = new MutationObserver((records) => {
      if (this.done) return;
      for (const record of records) this.records.push(record);
      this.settle();
    });
    // The whole document, not just the root: removing an ancestor of the
    // root drops focus too, and no event says so.
    // Every attribute, not just those that make a region: CSS keyed on any
    // of them (`[data-state=open]`) can show a region's text.
    const observed: MutationObserverInit = {
      childList: true,
      subtree: true,
      ...(options.announcements
        ? { characterData: true, attributes: true }
        : {}),
    };
    this.observer.observe(this.doc, observed);
    // Delivered after `observer`, whose settle takes what it holds first.
    this.counter = new MutationObserver((records) => {
      this.counted += records.length;
    });
    this.counter.observe(this.doc, observed);
    if (options.interactions) this.listenForActs(this.doc, true);
    if (options.focus) {
      this.listen(this.doc, this.addListener);
      // Where focus starts. Nothing read yet counts as `(none)`, so a start
      // on nothing is no event. Recorded now, handed to `onEvents` once
      // `startTimeline` has returned. Handed over, not settled: settling
      // here would read the block before the page's own microtasks ran, and
      // announce text a cleanup it queued first would have cleared.
      const start = this.focusChange(0);
      if (start) {
        this.events.push(freeze(start.event));
        if (options.onEvents) {
          void Promise.resolve().then(() => {
            if (!this.done) this.emit([]);
          });
        }
      }
    }
  }

  stop(): readonly TimelineEvent[] {
    if (this.done) return this.done;
    this.leaving = false;
    // Detached however the last `onEvents` call ends.
    try {
      this.settle();
    } finally {
      this.observer.disconnect();
      this.counter.disconnect();
      for (const target of [this.doc, ...this.shadowRoots]) {
        this.listen(target, this.removeListener);
        if (this.options.interactions) this.listenForActs(target, false);
      }
      // Kept when a call `onEvents` was handed stopped it first.
      this.done ??= Object.freeze([...this.events]);
    }
    return this.done;
  }

  /**
   * Add a run of events, and hand `onEvents` every one it hasn't had. Never
   * from inside a call to it: what a call's `stop()` settles is the next
   * run, handed over once that call returns, though that call threw. The
   * first throw is rethrown once every run is out.
   */
  private emit(events: TimelineEvent[]): void {
    for (const event of events) this.events.push(freeze(event));
    if (this.delivering) return;
    this.delivering = true;
    const errors: unknown[] = [];
    while (this.sent < this.events.length) {
      const run = this.events.slice(this.sent);
      this.sent = this.events.length;
      try {
        this.options.onEvents?.(run);
      } catch (error) {
        errors.push(error);
      }
    }
    this.delivering = false;
    if (errors.length) throw errors[0];
  }

  /**
   * Add or remove the focus listeners on `target`. `focus` and `blur` as well
   * as `focusin` and `focusout`, in the capture phase: a page's `focus` or
   * `blur` listener runs before the other of the pair, and a move is stamped
   * at the first ({@link moved}).
   */
  private listen(
    target: EventTarget,
    method: typeof EventTarget.prototype.addEventListener,
  ): void {
    for (const type of ["focus", "focusin"]) {
      method.call(target, type, this.onFocusIn, true);
    }
    for (const type of ["blur", "focusout"]) {
      method.call(target, type, this.onFocusOut, true);
    }
  }

  /** Is `target` one the interaction listeners are on? */
  private readonly listened = (target: EventTarget): boolean =>
    target === this.doc ||
    target === safeDefaultView(this.doc) ||
    this.shadowRoots.has(target as ShadowRoot);

  /** Add or remove the interaction listeners on `target`, and the window's
   *  with the document's ({@link listenForActs}). */
  private readonly listenForActs = (target: EventTarget, add: boolean) =>
    listenForActs(this.doc, target, this.onInteraction, add);

  /** Note an interaction at this point among the page's changes, named as
   *  it happened: what a click removes is gone by the time the block
   *  settles. */
  private readonly onInteraction = (event: Event): void => {
    // Once per dispatch: a composed event reaches the window's listener, the
    // document's and a shadow root's, and the outermost hears it.
    if (this.done || heardFurtherOut(event, this.listened)) return;
    this.movedUnheard();
    // Counted, not taken: the block ends where it would have without it.
    const k = (this.counted += this.counter.takeRecords().length);
    const last = this.typing.reusable(k);
    const strict = this.options.redactInput;
    const act = interactionOf(event, this.root, last, strict);
    if (!act) return;
    const noted = { ...act, k, n: this.moves.length, said: this.saidNow(k) };
    this.typing.last = act.event.kind === "type" ? noted : null;
    this.acts.push(noted);
    this.readFocus();
    // A block that changed the page, or moved focus, settles as it would
    // have; one that did neither has only its interactions to settle.
    void Promise.resolve().then(() => {
      this.counted += this.counter.takeRecords().length;
      if (!this.scheduled && this.acts.length && !this.counted) this.settle();
    });
  };

  /** Note a move no focus event told of, before the interaction heard. */
  private movedUnheard(): void {
    // Chromium sends no focus event to a page without system focus (a
    // window behind another, a tab in the background), yet focus moves all
    // the same: a click's press focuses what it lands on, and a `focus()`
    // call where it points. Read once the block settles, such a move would
    // print after the click it came before, or among the keys typed after
    // it. So focus is read at an interaction too, while no focus event has
    // come in the block: a move found there was made before it. (Line
    // comments: the timeline bundle injected into a page keeps block ones.)
    if (!this.options.focus || this.moves.length) return;
    const element = focusedIn(this.doc);
    if (element !== this.seen) this.moved(element);
  }

  private readonly onFocusIn = (): void => {
    this.leaving = false;
    const to = focusedIn(this.doc);
    this.moved(to);
    this.listenInside(to);
  };

  private readonly onFocusOut = (event: Event): void => {
    // Bound for another element: a browser runs microtasks between the
    // events of a move, and focus rests nowhere yet.
    this.leaving = (event as FocusEvent).relatedTarget != null;
    this.moved(null);
  };

  /**
   * Listen in every open shadow root `element` is inside, and its own, once
   * each: a move within one, or from a host into its own, stops at the host
   * and never reaches the document.
   */
  private listenInside(element: Element | null): void {
    if (this.done || !element) return;
    const own = safeShadowRoot(element);
    if (own) this.listenIn(own);
    for (let el = element; ;) {
      const root = this.getRootNode.call(el);
      if (!(root instanceof ShadowRoot)) return;
      this.listenIn(root);
      el = root.host;
    }
  }

  private listenIn(root: ShadowRoot): void {
    if (this.shadowRoots.has(root)) return;
    this.shadowRoots.add(root);
    this.listen(root, this.addListener);
    // An `input` a script sends in it without `composed` stops there.
    if (this.options.interactions) this.listenForActs(root, true);
  }

  /** Is `element` in the root, and the root on the page? A region in a root
   *  the block took off the page is read by nobody. */
  private onPage(element: Element): boolean {
    return this.scope.inRoot(element) && safeIsConnected(element);
  }

  /**
   * Note a focus event at this point among the page's changes: a move to
   * somewhere new for an event to name, not the second event of a pair or a
   * move between two places outside the root.
   */
  private moved(element: Element | null): void {
    if (this.done) return;
    const to = element && this.scope.inRoot(element) ? element : null;
    if (this.moves.length && this.moves[this.moves.length - 1]!.to === to) {
      return;
    }
    for (const record of this.observer.takeRecords()) this.records.push(record);
    const at = this.records.length;
    this.moves.push({ at, to, said: this.saidNow(at, this.records) });
    this.typing.last = null;
    this.schedule();
  }

  /**
   * What each region in the root says at a focus move or an interaction,
   * before change `at`, to place events by ({@link heardAt}). Read only when
   * the block changed something in or around the root since the last read
   * (anything, at an interaction); otherwise that read stands,
   * or, with none, the regions still say what they said before the block.
   */
  private saidNow(
    at: number,
    records?: MutationRecord[],
  ): Map<Element, Said> | undefined {
    if (!this.options.announcements) return undefined;
    const last = this.lastRead;
    // In the root as rendered, so light-DOM text a slot in the root renders
    // counts, as it does for the regions that hold it. At an interaction,
    // whose records the observer still holds, any change counts.
    const since = records?.slice(last?.at ?? 0);
    const fresh = !since
      ? at > (last?.at ?? 0)
      : since.some(({ target }) => {
          const el =
            safeNodeType(target) === Node.ELEMENT_NODE
              ? (target as Element)
              : renderedIn(target);
          return (
            (el !== null && this.scope.inRoot(el)) || holds(target, this.root)
          );
        });
    if (!fresh) return last?.said;
    const said = new Map<Element, Said>();
    for (const region of this.scope.regionsWithin(this.root)) {
      if (isLive(regionLevel(region))) said.set(region, audibleRead(region));
    }
    this.lastRead = { at, said };
    return said;
  }

  /**
   * Read the block once the page's synchronous code has run. It renders as a
   * whole, so text set and cleared within it, or focus passing through an
   * element, never reached a screen reader.
   */
  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    // A promise job, not `queueMicrotask`, which Jest's fake timers fake.
    void Promise.resolve().then(() => this.settle());
  }

  /** Turn the block into events: what it left in each region, and where it
   *  left focus, each where in the block it happened. */
  private settle(): void {
    this.scheduled = false;
    if (this.done) return;
    const records = this.records;
    for (const record of this.observer.takeRecords()) records.push(record);
    this.counter.takeRecords();
    const { moves, acts } = this;
    this.records = [];
    this.moves = [];
    this.acts = [];
    const reads = this.focusReads;
    this.focusReads = [];
    this.counted = 0;
    this.lastRead = undefined;
    // Between two elements, focus is read once it arrives.
    let line: FocusLine | null =
      this.options.focus && !this.leaving
        ? this.focusLine(records, moves)
        : null;
    // The read at the first interaction after the line's move, if any.
    const early = line ? reads.find(({ n }) => n >= line!.moves) : undefined;
    const change = line ? this.focusChange(line.at, early) : null;
    if (!change) line = null;
    const at = moves.map((move) => move.at);
    const placed = acts.map((act) => ({ ...act, at: placeAct(act, at, line) }));
    const marks: Mark[] = [
      ...moves.map((move) => ({ at: 2 * move.at, said: move.said })),
      ...placed,
    ].sort((a, b) => a.at - b.at);
    const pending = this.options.announcements
      ? this.announcements(records, marks)
      : [];
    if (change) pending.push(change);
    for (const p of placed) pending.push(p);
    // Stable, so events from one record keep the order they were read in.
    pending.sort((a, b) => a.at - b.at);
    const events = pending.filter((p) => this.typing.keeps(p.event, p.el));
    this.typing.settled();
    this.emit(events.map((p) => p.event));
  }

  // ─── focus ─────────────────────────────────────────────────────────────────

  /** Read the focused node at an interaction, once per move the block made
   *  before it ({@link focusReads}). */
  private readFocus(): void {
    const n = this.moves.length;
    if (!this.options.focus || !n || this.focusReads.at(-1)?.n === n) return;
    const el = focusedIn(this.doc);
    if (el && this.scope.inRoot(el) && !togglesOnClick(el)) {
      this.focusReads.push({ n, el, named: this.focusNamed(el) });
    }
  }

  /** The focused `element` as a focus line names it: strict mode's
   *  `[redacted]` for a name built from typed text, with `redactInput`. */
  private readonly focusNamed = (el: Element): Named =>
    nodeStop(this.root, el, { redactInput: this.options.redactInput });

  /** Where in the block focus came to rest on what it rests on now
   *  ({@link focusSettled}). */
  private focusLine(records: MutationRecord[], moves: Move[]): FocusLine {
    const element = focusedIn(this.doc);
    const named = element && this.scope.inRoot(element) ? element : null;
    return focusSettled(records, moves, this.focused, named);
  }

  /** A focus event, if focus now rests somewhere other than the last event
   *  named. */
  private focusChange(
    at: number,
    early?: { el: Element; named: Named },
  ): Pending | null {
    const element = focusedIn(this.doc);
    // Same element as last read: no move, and no extraction to find that out.
    if (element === this.seen) return null;
    this.seen = element;
    this.listenInside(element);
    const named =
      early?.el === element
        ? early.named
        : element && this.scope.inRoot(element)
          ? this.focusNamed(element)
          : null;
    const target = named === null ? null : element;
    const moved = target !== this.focused;
    this.focused = target;
    if (this.choices.silent(target, moved, this.options.redactInput))
      return null;
    return {
      at,
      event: {
        kind: "focus",
        stop: named?.stop ?? null,
        hidden: named?.hidden ?? false,
      },
    };
  }

  // ─── live regions ──────────────────────────────────────────────────────────

  /**
   * An announce event for each region the block left showing new text, where
   * the block came to leave it so ({@link heardAt}).
   */
  private announcements(records: MutationRecord[], marks: Mark[]): Pending[] {
    const pending: Pending[] = [];
    const inserted: Inserted = { regions: new Set(), above: [] };
    for (const [region, positions] of this.collect(records, inserted)) {
      const event = this.announcement(
        region,
        inserted.regions.has(region) && this.arrivedAlone(region, inserted),
      );
      if (event) {
        pending.push({ at: heardAt(region, positions, marks), event });
      }
    }
    return pending;
  }

  /**
   * Did `region`, which the block inserted, arrive with no live region
   * already on the page around it to announce what was added to it, as a
   * toast container or a `log` does? Walked past the root, since assistive
   * tech knows a container above it all the same. The nearest region around
   * it decides, skipping those the block inserted too, except an `alert`,
   * which is announced on arrival with all it holds: one that announces
   * does, and one switched off, inserted or not, silences it for the regions
   * beyond. With none, the region arrived alone.
   */
  private arrivedAlone(region: Element, inserted: Inserted): boolean {
    for (let el = renderingParent(region); el; el = renderingParent(el)) {
      const level = regionLevel(el);
      if (level === "off") return true;
      if (!level) continue;
      if (!this.isInserted(el, inserted)) return false;
      if (getImplicitRole(el) === "alert") return false;
    }
    return true;
  }

  /** Did the block insert `el`: a region it put in the root, or anything
   *  in a node it added that holds the root? */
  private isInserted(el: Element, inserted: Inserted): boolean {
    return (
      inserted.regions.has(el) ||
      (!this.scope.inRoot(el) && inserted.above.some((node) => holds(node, el)))
    );
  }

  /**
   * Which regions the block changed, and everywhere it did: every region
   * around a change, and every region in what it restyled or inserted.
   * Regions switched off included, so that what they show while off is
   * known once they turn live. What it inserted goes in `inserted`.
   */
  private collect(
    records: MutationRecord[],
    inserted: Inserted,
  ): Map<Element, number[]> {
    const changed = new Map<Element, number[]>();
    const restyledAt = new Map<Element, number[]>();
    const removed: Node[] = [];
    const touch: Touch = (regions, at, added = false) => {
      for (const region of regions) {
        if (added) inserted.regions.add(region);
        const positions = changed.get(region);
        if (positions) positions.push(at);
        else changed.set(region, [at]);
      }
    };
    for (const [i, record] of records.entries()) {
      const at = 2 * i + 1;
      const target = record.target;
      touch(this.scope.regionsHolding(target), at);
      if (record.type === "attributes") {
        // Walked once per block, for every time the page restyled it.
        const positions = restyledAt.get(target as Element);
        if (positions) positions.push(at);
        else restyledAt.set(target as Element, [at]);
      } else if (record.type === "childList") {
        this.childList(record, at, touch, inserted.above);
        for (const node of record.removedNodes) removed.push(node);
      }
    }
    // A region moved within the block is still there, holding what it held.
    for (const node of removed) this.forget(node);
    for (const [element, positions] of restyledAt) {
      const regions = this.scope.regionsWithin(element);
      for (const at of positions) touch(regions, at);
    }
    return changed;
  }

  /**
   * The regions a child added or removed changes beyond its parent's: those
   * inside an added child, and, for a shadow host's child, which shows
   * through a slot if anywhere, the regions around the slot. An added child
   * that holds the root goes in `above` ({@link isInserted}).
   */
  private childList(
    record: MutationRecord,
    at: number,
    touch: Touch,
    above: Element[],
  ): void {
    const slots = this.scope.shadowOf(record.target)?.querySelectorAll("slot");
    if (slots && record.removedNodes.length) {
      for (const slot of slots) touch(this.scope.regionsHolding(slot), at);
    }
    for (const node of record.addedNodes) {
      if (slots) {
        touch(this.scope.regionsHolding(renderedIn(node) ?? record.target), at);
      }
      // `regionsWithin` starts at the node itself.
      if (safeNodeType(node) === Node.ELEMENT_NODE) {
        touch(this.scope.regionsWithin(node as Element), at, true);
        if (holds(node, this.root)) above.push(node as Element);
      }
    }
  }

  /**
   * Forget the regions a removal took with it, as emptying one does: put
   * back holding the same text, a region is announced again. Not one the
   * block put back already, which only moved, nor an ancestor of the root
   * put back on the page.
   */
  private forget(node: Node): void {
    if (safeNodeType(node) !== Node.ELEMENT_NODE) return;
    if (this.onPage(node as Element)) return;
    if (safeIsConnected(this.root) && holds(node, this.root)) return;
    this.scope.eachElement(node, (el) => this.forgetRegion(el));
  }

  /**
   * The regions' texts at the start, those switched off included: only text
   * they gain is announced. One hidden from assistive tech above it holds its
   * text all the same.
   */
  private readBaseline(): void {
    for (const region of this.scope.regionsWithin(this.root)) {
      const now = announcedRead(region);
      if (now.text) this.lastText.set(region, now.text);
      this.lastFrom.set(region, now.text ? now.from : heldFrom(region));
    }
  }

  /**
   * An announce event for `region`, if it now shows text it didn't show when
   * last read ({@link gains}): text written or inserted, or a part a restyle
   * reveals, but not text a removal or a restyle only takes away, nor a
   * change under an `aria-live="off"` inside it. The same text again says
   * nothing. Emptied, removed, or hidden by its own `hidden`, `display` or
   * `aria-hidden` or a container's, it forgets, so the same text shown again
   * is news again. Hidden from assistive tech above it (`aria-hidden` or
   * `inert` on an ancestor, as a modal does to the rest of the page), it
   * keeps what it showed: shown again, it announces only text it gained
   * meanwhile. Switched off, it announces nothing, but what it shows counts
   * as said once it turns live. `inserted` when the block put it on the
   * page, empty or not, with no live container already around it to
   * announce the addition ({@link arrivedAlone}): what it shows once the
   * block settles, it arrived holding.
   */
  private announcement(
    region: Element,
    inserted: boolean,
  ): TimelineAnnounceEvent | null {
    const level = this.onPage(region) ? regionLevel(region) : null;
    if (!level) {
      this.forgetRegion(region);
      return null;
    }
    const now = announcedRead(region);
    if (!now.text) {
      if (heldFrom(region).size === 0) this.forgetRegion(region);
      return null;
    }
    const said =
      !isLive(level) ||
      this.lastText.get(region) === now.text ||
      !gains(region, now.from, this.lastFrom.get(region));
    this.lastText.set(region, now.text);
    this.lastFrom.set(region, now.from);
    if (said) return null;
    return {
      kind: "announce",
      role: getImplicitRole(region),
      text: announcedText(now, this.options.redactInput),
      live: level,
      ...(inserted ? { inserted: true as const } : {}),
    };
  }

  private forgetRegion(region: Element): void {
    this.lastText.delete(region);
    this.lastFrom.delete(region);
  }
}

/**
 * Record what a keyboard and screen-reader user meets from now on, in order:
 * where focus goes, and what live regions announce, as events. Stop it with
 * `stop()`, which returns them all; `serializeTimeline` in `serialize`
 * writes them as lines.
 *
 * - A **focus** event names the focused node as the tab order singles it
 *   out, with `hidden` when assistive tech can't reach it, or no node when
 *   focus rests on `<body>` or `<html>`, or outside the root. The first
 *   event is where focus starts, unless it starts on nothing.
 * - An **announce** event is the text a live region gains: an element with
 *   `aria-live="polite"` or `"assertive"`, or a `status` (an `<output>` too),
 *   `alert` or `log`. Only text nodes are read. A region emptied says
 *   nothing, and so does the same text set again; emptied, removed or hidden
 *   first, by itself or a container, it says it again. One hidden by
 *   `aria-hidden` or `inert` above it keeps its text, and one switched to
 *   `aria-live="off"` takes in what it shows silently.
 * - Unless `{ interactions: false }`, **press**, **click** and **type**
 *   events say what the user did: a key that types no text, a `click` the page
 *   received, and typing into a field, one event per run of typing in it,
 *   naming the field, never the characters (ADR-0001). Each is placed among
 *   the page's changes as a focus move is.
 * - Events follow the order the page made its changes. What one synchronous
 *   run of the page's code does is read once: text set and cleared in it, or
 *   focus passing through an element, is no event. Anything an `await`
 *   separates is read separately, even an `await` of a resolved promise.
 *
 * Only what the root holds is recorded. Changes inside a shadow root aren't
 * seen as they happen: a `MutationObserver` doesn't reach them. Call
 * `stop()` once done, or the recorder keeps listening.
 *
 * @internal The timeline view's one recorder, for every surface (ADR-0002):
 * `testing`'s `recordTimeline` today. Not a stability promise.
 */
export function startTimeline(
  root: Element,
  options: TimelineOptions = {},
): TimelineRecording {
  const problem = timelineProblem(root, options);
  if (problem) throw new TypeError(`startTimeline: ${problem}`);
  const { focus = true, announcements = true, interactions = true } = options;
  const { onEvents } = options;
  const recorder = new TimelineRecorder(root, {
    ...{ focus, announcements, interactions, onEvents },
    // Any truthy value: a privacy switch never fails open.
    redactInput: Boolean(options.redactInput),
  });
  return { stop: () => recorder.stop() };
}
