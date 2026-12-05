/**
 * The shared vocabulary for normalizing Chromium's native accessibility tree
 * (CDP `Accessibility.getFullAXTree`) into this engine's role/name language.
 *
 * ONE copy, on purpose. Four consumers grew private copies of these tables
 * during the native-tree RFC spikes (#197) and they immediately drifted —
 * different drop-lists, different sibling ordering. Every consumer of the
 * native tree (the browser package's producer, the extension's debugger
 * mode, the desktop navigator, parity harnesses) must import this module
 * instead of re-declaring it.
 *
 * Pure by design: no CDP, no DOM globals — it transforms already-fetched AX
 * JSON, so it runs in Node, jsdom, browsers, and MV3 service workers alike.
 * Anything transport-bound (fetching the tree, resolving backend nodes,
 * redaction-in-page) lives in `@real-a11y-dev/browser`, not here.
 *
 * Versioned because Chromium's tree shifts across milestones: bump
 * {@link NATIVE_AX_VOCABULARY_VERSION} whenever a table change alters
 * normalized output, so mode-stamped snapshots can name the vocabulary that
 * produced them.
 */

/** Bump on any table/rule change that alters normalized output. */
export const NATIVE_AX_VOCABULARY_VERSION = 16;

/**
 * Chromium AX roles that are structural noise relative to this engine's
 * tree: text runs the serializer folds into names, presentational wrappers,
 * and Blink-internal containers. Dropped nodes are flattened — their kept
 * descendants re-parent to the nearest kept ancestor.
 *
 * `none`/`presentation` stay here unconditionally: the author explicitly
 * removed the element's semantics, so we honor that even when Chromium still
 * computes a name for it. `generic` is the exception — see
 * `NATIVE_AX_DROP_UNLESS_NAMED`.
 */
export const NATIVE_AX_DROP_ROLES: ReadonlySet<string> = new Set([
  "StaticText",
  "InlineTextBox",
  "LineBreak",
  "LabelText",
  "ListMarker",
  "listmarker",
  "none",
  "presentation",
  // The UA-shadow popup between a drop-down `<select>`'s combobox and its
  // options. Not an ARIA role, and the DOM producer prints no such node:
  // flattening it parents the options straight to the combobox, the shape
  // both producers now share.
  "MenuListPopup",
  "menulistpopup",
  "RootWebArea",
  "Ignored",
]);

/**
 * Roles that are structural noise ONLY when unnamed. A bare `generic` (a
 * div/span with no role) is dropped and flattened like any other wrapper — but
 * a *named* generic is a meaningful labelled container and must survive. The
 * motivating case: Chromium exposes YouTube's player wrapper as
 * `generic "YouTube Video Player"`, grouping the media controls beneath it.
 * Dropping it flattens the scrubber/play/mute nodes up to the surrounding
 * region — losing the grouping a screen-reader user relies on, and diverging
 * from the DOM producer, which keeps the named container. So a `generic` is
 * kept iff it carries a non-empty accessible name — or a value: a role-less
 * `contenteditable` is a `generic` whose AX value is what was typed, a field
 * the DOM producer keeps too (ADR-0001). See `isKept` in the normalizer.
 */
export const NATIVE_AX_DROP_UNLESS_NAMED: ReadonlySet<string> = new Set([
  "generic",
]);

/**
 * Roles dropped only when BARE: no name, not focusable, and none of
 * {@link NATIVE_AX_EXPOSING_PROPERTIES}. These are HTML-AAM's
 * `sectionheader`/`sectionfooter` (a `<header>`/`<footer>` inside `main` or
 * sectioning content). HTML-AAM says user agents MAY leave them unexposed
 * under exactly those conditions; Chromium exposes them anyway. The DOM
 * producer's a11y view flattens a bare one, so dropping it here keeps the
 * two producers agreeing — a named or focusable one survives in both.
 */
export const NATIVE_AX_DROP_WHEN_BARE: ReadonlySet<string> = new Set([
  "sectionheader",
  "sectionfooter",
]);

/**
 * CDP AX property names that come from a global ARIA attribute carrying
 * information of its own — any one of them makes a
 * {@link NATIVE_AX_DROP_WHEN_BARE} node worth keeping. `focusable` is checked
 * separately (it is a boolean state, not an attribute reference).
 */
export const NATIVE_AX_EXPOSING_PROPERTIES: ReadonlySet<string> = new Set([
  "describedby",
  "controls",
  "details",
  "flowto",
  "owns",
  "keyshortcuts",
  "roledescription",
  "live",
  "errormessage",
  // Global states `aria-busy` / `aria-disabled` — the DOM side keeps on the
  // same two (`a11y.states.busy`, the `aria-disabled` key attribute).
  "busy",
  "disabled",
]);

/**
 * Blink AX role → the role this engine prints, where the two differ.
 * `Video`/`Audio` are Chromium-internal (no ARIA media roles exist); the DOM
 * producer already computes `video`/`audio` for media elements, so mapping
 * keeps the two producers speaking one language.
 *
 * Every other entry is a Blink token for an element the specs map
 * themselves. Where HTML-AAM gives a WAI-ARIA role, that role: `<dl>` is a
 * `list` (§3.5.36), `<figcaption>` a `caption` (§3.5.41), and `<table>`,
 * `<tr>`, `<td>` are `table`, `row`, `cell` (§3.5.127, §3.5.141, §3.5.129) —
 * including a table Chromium takes for layout, since HTML-AAM makes no
 * exception for one. Where it says "No corresponding role", the computed role
 * §3.5.1 defines for it (`html-input-date`, `html-legend`, `html-iframe`,
 * …), as the DOM producer prints for the inputs. `<math>` is WAI-ARIA's
 * `math` role, and a root `<svg>` SVG-AAM's `graphics-document`.
 *
 * `<summary>` is `html-summary` (§3.5.124). Chromium uses its disclosure
 * tokens only for the first `<summary>` of a `<details>` and exposes any other
 * as `generic`, which is the line HTML-AAM draws.
 *
 * An `<iframe>` with `role="none"` (`IframePresentational`) prints as
 * `html-iframe` too: an iframe has no WAI-ARIA role for the author to remove,
 * and the row is what holds the frame's document in the tree.
 *
 * Not here: Chromium's MathML tokens below `<math>` (`MathMLIdentifier`,
 * `MathMLFraction`, …). HTML-AAM defers MathML to MathML-AAM, and no spec this
 * project follows names a role for them, so they print as Chromium names them.
 * `DateTime` is mapped by {@link mapNativeDateTimeRole}, which needs the
 * input's `type`.
 *
 * Mapped at the output only: the other tables here, and the normalizer's
 * rules, read the RAW Blink token.
 */
export const NATIVE_AX_ROLE_MAP: Readonly<Record<string, string>> = {
  Video: "video",
  Audio: "audio",
  image: "img",
  DescriptionList: "list",
  Date: "html-input-date",
  InputTime: "html-input-time",
  ColorWell: "html-input-color",
  Abbr: "html-abbr",
  Canvas: "html-canvas",
  EmbeddedObject: "html-embed",
  PluginObject: "html-object",
  Ruby: "html-ruby",
  Legend: "html-legend",
  Figcaption: "caption",
  DisclosureTriangle: "html-summary",
  DisclosureTriangleGrouped: "html-summary",
  Iframe: "html-iframe",
  IframePresentational: "html-iframe",
  LayoutTable: "table",
  LayoutTableRow: "row",
  LayoutTableCell: "cell",
  MathMLMath: "math",
  SvgRoot: "graphics-document",
};

/**
 * The input types Chromium exposes as one `DateTime` token, each with the
 * computed role HTML-AAM gives it (§3.5.62, §3.5.67, §3.5.80).
 */
const DATE_TIME_INPUT_ROLES: Readonly<Record<string, string>> = {
  "datetime-local": "html-input-datetime-local",
  month: "html-input-month",
  week: "html-input-week",
};

/** Map a raw Blink AX role to the engine's printed role. */
export function mapNativeAXRole(role: string): string {
  return ownEntry(NATIVE_AX_ROLE_MAP, role) ?? role;
}

/**
 * The printed role of a node Chromium calls `DateTime`, the one token it
 * shares between three input types, given the `<input>`'s `type` attribute.
 * Without a type it knows, the token stays raw: the accessibility tree alone
 * can't say which of the three the input is.
 */
export function mapNativeDateTimeRole(inputType: string | undefined): string {
  return (
    (inputType !== undefined &&
      ownEntry(DATE_TIME_INPUT_ROLES, inputType.toLowerCase())) ||
    "DateTime"
  );
}

/** `table[key]`, never an `Object.prototype` member such as `constructor`. */
function ownEntry(
  table: Readonly<Record<string, string>>,
  key: string,
): string | undefined {
  return Object.prototype.hasOwnProperty.call(table, key)
    ? table[key]
    : undefined;
}

/**
 * Roles whose accessible name Chromium often leaves on a `StaticText` /
 * `LabelText` child instead of the node itself. Dropping those children
 * without promoting the text loses real content (`listitem "Alpha"` became a
 * bare `listitem` in the spikes) — see `promoteNameFromDroppedDescendants`
 * in the normalizer. (A node's DIRECT `StaticText` children are read by
 * `directText` there first, and that step reads only `StaticText`: a
 * `LabelText` is a `<label>` element, not the node's own text. See
 * {@link NATIVE_AX_OWN_TEXT_ROLES}.)
 */
export const NATIVE_AX_NAME_SOURCE_ROLES: ReadonlySet<string> = new Set([
  "StaticText",
  "LabelText",
]);

/**
 * Prose roles whose text IS their content, so their own `StaticText`
 * children are kept even when they also have kept children — a paragraph that
 * mixes sentences with a `link` or `code`. Beside kept children each run is a
 * `text` row where it reads (`visitTextRuns` in the normalizer); with none,
 * the text is the node's name (`directText`). Chromium leaves these unnamed
 * because ARIA prohibits naming them (paragraph, code, strong…) or never
 * computes one from content (listitem, blockquote…), not because anything is
 * missing.
 *
 * Deliberately NOT here: every role named by its author only — dialog,
 * alertdialog, img, the landmarks, form, and widgets. Chromium's empty name
 * on those IS the finding: `<div role="dialog">Delete this project?
 * <button>Cancel</button></div>` has no accessible name, and the audit rules
 * (`dialog-labeled`, `image-alt`, `no-unlabeled-interactive`) read exactly that
 * emptiness. Naming them from their loose text would pass an unlabeled dialog.
 * The ones the audit reads never take a name from text even as a leaf — see
 * {@link NATIVE_AX_AUTHOR_NAMED_ROLES}.
 *
 * Raw Blink role strings (Chromium 151), like the other tables here.
 */
export const NATIVE_AX_OWN_TEXT_ROLES: ReadonlySet<string> = new Set([
  "paragraph",
  "blockquote",
  "listitem",
  "term",
  "definition",
  "caption",
  "Figcaption",
  "code",
  "strong",
  "emphasis",
  "mark",
  "deletion",
  "insertion",
  "subscript",
  "superscript",
  "time",
]);

/**
 * Roles named by their author only, where Chromium's EMPTY name is the
 * information. An image, a dialog, a landmark or a form field with no
 * `aria-label`, `aria-labelledby`, `alt`, `<label>` or `title` is unlabeled,
 * and the audit rules (`image-alt`, `dialog-labeled`,
 * `no-unlabeled-interactive`) report exactly that emptiness. So none of these
 * takes a name from the text inside it: not as a leaf, not from its direct
 * text, not from deeper in its dropped subtree. `<span role="img">🎉</span>` is
 * `image ""` with a `StaticText "🎉"` child, and prints as a bare `img`, not
 * `img "🎉"`. The text is dropped with its StaticText, as it already is beside
 * kept children: the native tree prints names, and this text is not one.
 *
 * The form fields are the name-from-author roles in the audit's interactive
 * set. The text inside one is a typed value, or a `<label>` that labels
 * nothing — never its name. Name-from-content roles (button, link, checkbox,
 * tab…) are not here: Chromium names those from their content itself, and
 * leaves one empty only when that content is hidden or absent.
 *
 * The range widgets — `progressbar`, `meter`, `scrollbar`, `separator` — are
 * here for the same reason as the fields: ARIA names them from the author
 * only, and the text inside one is fallback for its value, never its name.
 * Chromium 151 reports a value for every `meter` and `scrollbar` and for a
 * focusable `separator`, which already keeps their text out (see
 * `carriesValue` in the normalizer). An indeterminate
 * `<div role="progressbar">Loading files</div>` and a static
 * `<div role="separator">Or</div>` carry none, so this table is what keeps
 * "Loading files" and "Or" from reading as their names. No audit rule reads
 * these names, so listing them moves no finding. The DOM producer lists all
 * four for the same reason.
 *
 * Also here: the roles WAI-ARIA, DPUB-ARIA and Graphics-ARIA give a name from
 * author only and no audit rule reads — `article`, `group`, `feed`, `note`,
 * `tabpanel`, `doc-toc`, `graphics-document`, `graphics-symbol`. Their text is
 * content, not a name: Chromium leaves them unnamed, so a text-only
 * `<article>a</article>` is a bare `article`, not `article "a"`. (They are
 * content containers, not text-owning roles — see
 * {@link NATIVE_AX_TEXT_OWNING_ROLES}.)
 *
 * Not here: the live regions (alert, status), whose text is the announcement
 * itself, and the roles that take a name from content as well as from their
 * author (`comment`, `doc-noteref`, `graphics-object`…). The DPUB roles not
 * listed above have not been checked against the spec text yet.
 *
 * Checked against Chromium 151: each comes back unnamed with its text on a
 * child, except `region` and `role="form"`, which Chromium does not expose at
 * all until they are named. (A `<form>` element with no name it does expose,
 * as `form`, but the normalizer reads any unnamed `form` as `generic` before
 * this table is consulted — HTML-AAM §3.5.45, see `ruleRole` in the
 * normalizer — so `form` here only ever meets a named one. It stays listed
 * with the other landmarks.) They are listed anyway, so a milestone that starts
 * exposing them unnamed can't slip one past. (The native `<hr>`, `<progress>`
 * and `<meter>` expose no text child at all; their `role=` forms do.) Raw
 * Blink role strings.
 */
export const NATIVE_AX_AUTHOR_NAMED_ROLES: ReadonlySet<string> = new Set([
  "image",
  "dialog",
  "alertdialog",
  // Sectioning and structure roles named by their author only.
  "article",
  "feed",
  "group",
  "note",
  "tabpanel",
  "doc-toc",
  "graphics-document",
  "graphics-symbol",
  // A root `<svg>`, which prints as `graphics-document` (SVG-AAM). Chromium
  // leaves it unnamed with its text on a child, as it does `graphics-document`.
  "SvgRoot",
  // Landmarks, and HTML-AAM's scoped header/footer.
  "banner",
  "complementary",
  "contentinfo",
  "form",
  "main",
  "navigation",
  "region",
  "search",
  "sectionheader",
  "sectionfooter",
  // Form fields.
  "combobox",
  "listbox",
  "searchbox",
  "slider",
  "spinbutton",
  "textbox",
  // Range widgets: their text is fallback for a value.
  "meter",
  "progressbar",
  "scrollbar",
  "separator",
]);

/**
 * Roles Chromium names from their content: it reads every descendant's text
 * into the node's own name. So a block of text inside one is already said —
 * `<a><div>Card title</div><div>Card desc</div><img alt="pic"></a>` is
 * `link "Card title Card desc pic"`, and a `generic "Card desc"` beneath it
 * would say it twice — and is never kept as a node of its own (see
 * `textBlock` in the normalizer). That holds whatever the name's source: a
 * link with an `aria-label` is read by its label, not by the text inside it.
 *
 * Only while the node HAS a name, though. One Chromium leaves unnamed took no
 * text into it: a row in a table (not a grid) and a `LayoutTableRow` come back
 * unnamed, so a block straight inside one, outside any cell, is kept.
 *
 * Checked against Chromium 141 (`__fixtures__/ax-text-owning.json`): each came
 * back named after the `<div>` inside it. Raw Blink role strings.
 */
export const NATIVE_AX_NAME_FROM_CONTENT_ROLES: ReadonlySet<string> = new Set([
  "button",
  "cell",
  "checkbox",
  "columnheader",
  // A `<summary>`, and one in a `<details name>` accordion.
  "DisclosureTriangle",
  "DisclosureTriangleGrouped",
  "doc-backlink",
  "doc-biblioref",
  "doc-glossref",
  "doc-noteref",
  "gridcell",
  "heading",
  // A table Chromium takes for layout, such as one with no headers.
  "LayoutTableCell",
  "LayoutTableRow",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "row",
  "rowheader",
  "switch",
  "tab",
  "term",
  "tooltip",
  "treeitem",
]);

/**
 * Roles that own every text inside them, named or not, so no block of text
 * among their descendants is loose. Elsewhere, a bare `generic` holding text
 * of its own (a `<div>` around a sentence) is kept wherever its text would
 * otherwise be lost, named from that text — see `textBlock` in the
 * normalizer. Inside one of these its text must not be:
 *
 * - **Naming another node.** A `<label>`'s text names its field
 *   (`textbox "Email hint"`), and a `<legend>`'s its fieldset.
 * - **A value, or fallback for one.** A field's text is what it holds, down to
 *   the `/` and `:` a date or time input shows between its parts, even while
 *   it holds nothing. A range widget's text is fallback for its value (see
 *   {@link NATIVE_AX_AUTHOR_NAMED_ROLES}). So is any node that carries a value
 *   or is editable, whatever its role — the normalizer checks those itself.
 * - **Presentational, or the browser's own.** An image's children are
 *   presentational, and a media element's are its player's controls.
 *
 * The content containers among the author-named roles are not here: a
 * sentence beside a button in `main` or in a dialog is content, and is kept as
 * a node of its own. The dialog stays unnamed. Nor are the roles named from
 * their content, which own their text only while named — see
 * {@link NATIVE_AX_NAME_FROM_CONTENT_ROLES}.
 *
 * Checked against Chromium 141 (`__fixtures__/ax-text-owning.json`). Raw Blink
 * role strings.
 */
export const NATIVE_AX_TEXT_OWNING_ROLES: ReadonlySet<string> = new Set([
  // Naming another node.
  "LabelText",
  "Legend",
  // Fields: their text is their value.
  "ColorWell",
  "combobox",
  "Date",
  "DateTime",
  "InputTime",
  "listbox",
  "searchbox",
  "slider",
  "spinbutton",
  "textbox",
  // Range widgets: their text is fallback for a value.
  "meter",
  "progressbar",
  "scrollbar",
  "separator",
  // Presentational, or the player's own.
  "image",
  "Audio",
  "Video",
]);

/**
 * Decode one CDP `AXValue` of a state property (`busy`, `pressed`,
 * `expanded`, …) into what `a11y.states` holds, so a native state reads the
 * way the DOM producer writes the same one. It takes the whole `AXValue`
 * because the decoding depends on its `type` (the CDP `AXValueType`), not only
 * on its JSON `value`.
 *
 * Chromium's wire encoding is not uniform. Most boolean states arrive as JSON
 * booleans, but `busy` arrives as a NUMBER under a boolean type —
 * `{"type":"boolean","value":1}` in Chromium 151 and 153, the only property
 * that does across every ARIA state and property. The tristates (`checked`,
 * `pressed`) arrive as the strings `"true"` / `"false"` / `"mixed"`, and
 * `invalid` as the token `"true"` or `"false"`: Chromium 153 reads
 * `aria-invalid`'s `grammar` and `spelling` as `"true"` on a textbox and
 * sends nothing elsewhere. So a boolean-typed value is a boolean whatever its
 * JSON type, `"true"` and `"false"` are booleans, and everything else —
 * `"mixed"`, any other token — stays a string.
 *
 * Every native transport decodes states through this, so none can drift from
 * the others. It never touches `normalizeNativeAX`'s output (states aren't
 * part of it), so it doesn't move {@link NATIVE_AX_VOCABULARY_VERSION}.
 *
 * @internal Shared between `core` and the native transports (`browser`'s
 * producer, the extension's debugger mode). All three are internal packages;
 * no published surface re-exports it.
 */
export function nativeAXStateValue(axValue: {
  type?: string;
  value?: unknown;
}): boolean | string {
  const { type, value } = axValue;
  if (typeof value === "boolean") return value;
  if (
    typeof value === "number" &&
    (type === "boolean" || type === "booleanOrUndefined")
  ) {
    return value !== 0;
  }
  if (value === "true") return true;
  if (value === "false") return false;
  return String(value);
}
