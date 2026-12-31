/**
 * The badges a row of Chrome's tree carries after its name: its states, and a
 * frame's "embedded" mark. A state is coloured as the shared panel colours it
 * (`tree.css`: red for disabled, green for an on state, amber for a mixed
 * one, orange for required, grey for the rest).
 */

import { isKeyState } from "@real-a11y-dev/semantic-navigator-ui";

/** A state badge: its text, and the class that colours it. */
export interface StateBadge {
  label: string;
  cls: string;
  /** A key state (`isKeyState`), which a row never lets its label clip. */
  keyState: boolean;
  /** What it shows, as a change to it is named (`native-tree-diff.ts`):
   *  `states.<key>` or `properties.<key>`. */
  field: string;
}

/** The class that colours the badge for state `key` at `value`. */
export function stateBadgeClass(key: string, value: string | boolean): string {
  if (key === "disabled" && value === true) return "sn-state--disabled";
  if ((key === "checked" || key === "pressed") && value === "mixed") {
    return "sn-state--mixed";
  }
  if (
    (key === "checked" || key === "pressed" || key === "selected") &&
    value === true
  ) {
    return "sn-state--on";
  }
  if (key === "required" && value === true) return "sn-state--required";
  return "sn-state--info";
}

/** A property the row shows another way: a heading's level (its `H2`
 *  badge) and, when the row shows its hint, a field's placeholder. */
function hasOwnBadge(
  key: string,
  { headingLevel, placeholderShown }: BadgeOptions,
): boolean {
  return (
    (key === "placeholder" && placeholderShown === true) ||
    (key === "level" && !!headingLevel)
  );
}

/** What else on the row says what a badge would. */
interface BadgeOptions {
  headingLevel?: string;
  /** The row shows the field's placeholder hint (`NativeRowLabel`). */
  placeholderShown?: boolean;
}

/**
 * Chrome's tree's state badges: every state the read kept but a false one,
 * then every AX property (heading level, haspopup, value bounds, …) as
 * `key=value`, a false one (`atomic=false`) left out like a false state. The
 * two are separate collections on the wire
 * (`native-core.ts`'s `axFacets`); unlike a state, a property is never a
 * bare flag. A heading's level is left out: it has the `H2` badge instead.
 */
export function nativeStateBadges(
  states: Record<string, string | boolean> | undefined,
  properties: Record<string, string> | undefined,
  options: BadgeOptions = {},
): StateBadge[] {
  const badges: StateBadge[] = [];
  for (const [key, value] of Object.entries(states ?? {})) {
    const cls = stateBadgeClass(key, value);
    const keyState = isKeyState(key);
    const field = `states.${key}`;
    if (key === "expanded") {
      badges.push({
        label: value === true ? "expanded" : "collapsed",
        cls,
        keyState,
        field,
      });
    } else if (key === "checked" && value === "mixed") {
      badges.push({ label: "mixed", cls, keyState, field });
    } else if (value === true) {
      badges.push({ label: key, cls, keyState, field });
    } else if (value !== false) {
      badges.push({ label: `${key}=${value}`, cls, keyState, field });
    }
  }
  // A property (haspopup, value bounds, …) is never a key state. A false one
  // (`multiselectable=false` on every listbox, `atomic=false` on a log) is
  // Chromium's default and says nothing, as a false state doesn't.
  for (const [key, value] of Object.entries(properties ?? {})) {
    if (value === "false" || hasOwnBadge(key, options)) continue;
    badges.push({
      label: `${key}=${value}`,
      cls: "sn-state--info",
      keyState: false,
      field: `properties.${key}`,
    });
  }
  return badges;
}

/**
 * A row's state badges, or nothing when it has none. Its key states pass
 * `keyStates`: the row shows them after its label, where nothing clips them,
 * and hides them from a screen reader, which hears them after the name
 * instead, from the ui package's `KeyStatesForReaders`. A badge whose
 * `field` is in `changed` is marked as what changed since the read before.
 */
export function StateBadges({
  badges,
  keyStates = false,
  changed,
}: {
  badges: StateBadge[];
  keyStates?: boolean;
  changed?: ReadonlySet<string>;
}) {
  if (badges.length === 0) return null;
  return (
    <span
      class={keyStates ? "sn-state-badges sn-key-states" : "sn-state-badges"}
      aria-hidden={keyStates || undefined}
    >
      {badges.map((b) => (
        <span
          key={b.label}
          class={`sn-state-badge ${b.cls}${changed?.has(b.field) ? " sn-change-part" : ""}`}
        >
          {b.label}
        </span>
      ))}
    </span>
  );
}

/**
 * A frame's row that nothing was read into: a frame the tree couldn't
 * reach, or an empty one. A frame whose content was read has it under its
 * row instead, and no mark.
 */
export function EmbeddedBadge() {
  return (
    <span
      class="sn-iframe-badge"
      title="Embedded page — no content read from it"
    >
      embedded
      <span class="sn-sr-only"> page — nothing was read from it</span>
    </span>
  );
}
