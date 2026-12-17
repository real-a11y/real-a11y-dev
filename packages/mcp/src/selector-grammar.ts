/**
 * The selector grammar a `rootSelector` from the model may use.
 *
 * Every read this server makes withholds what a user typed and what they
 * chose (ADR-0001): a field's value, and inside a field the `checked`,
 * `selected`, `pressed` and `current` states of its options. A selector
 * answers one question per call, whatever the read prints: does it match.
 * One that matches on that state (`input[type=password]:placeholder-shown`,
 * `option:checked`, `input[value^="4"]` where a framework mirrors the value
 * into the attribute) would answer, a question at a time, what the read
 * withholds.
 *
 * So a `rootSelector` may say what an element is and where it is, never what
 * state it is in:
 *
 * - **Pseudo-classes:** an allowlist. The logical ones (`:is()`, `:where()`,
 *   `:not()`, `:has()`), whose arguments are held to the same grammar, the
 *   tree-structural ones and `:lang()`. Not `:empty`, which reads whether a
 *   rich-text editor holds anything (its content is its children), and not
 *   `:dir()`, which reads the direction `dir="auto"` takes from a field's
 *   value. No pseudo-element: none can match in a selector query anyway.
 * - **Attributes:** any, except the ones that carry what a user typed or
 *   chose, which may not appear in an attribute selector at all, by presence
 *   or by value: `value`, `checked`, `selected`, the ARIA attributes for the
 *   same choices (`aria-checked`, `aria-selected`, `aria-pressed`,
 *   `aria-current`), a range's value (`aria-valuenow`, `aria-valuetext`) and
 *   whether a value passed validation (`aria-invalid`). Nor the ones that
 *   can point at the chosen item: `tabindex` and `autofocus`, since where
 *   keyboard focus goes in a list is its chosen option, and every ARIA
 *   attribute that refers to another element by id
 *   (`aria-activedescendant`, `aria-labelledby`, `aria-controls`, …), since
 *   the reads withhold what they find by following one to it. Nor
 *   `aria-description`: the reads drop every description in a sensitive
 *   field's popup, since one only the chosen option carries names it.
 *   In strict mode (`REAL_A11Y_REDACT_INPUT=1`) also the ones a rich-text
 *   editor's content carries, which the reads withhold there: `href`, `src`,
 *   `poster` and `id`. A prefix match on a pasted link's `href` would read it
 *   out a character at a time.
 *
 * The check reads the selector the way Chromium does, with CSS Syntax's
 * tokenizer, so an escape (`:\63 hecked`), a comment between the colon and
 * the name, or a case change names here what it names there. Strings and url
 * tokens end where Chromium ends them too, which matters because `:is()` and
 * `:where()` take a forgiving list: Chromium drops the part it can't parse
 * and keeps the rest, so `:is(url(x"), :checked)` is a valid selector there
 * (`:checked`) and must not read here as one long bad url.
 *
 * What no grammar can close: a page that mirrors a choice into an attribute
 * or a class of its own (`data-state="checked"`, `.is-filled`, a `title` on
 * the chosen option alone: too many iframes are told apart by theirs to refuse
 * it), or keeps a rich-text editor's content in elements a structural
 * pseudo-class can count. This closes the platform's own channels. A walk in
 * the page can still answer by where it starts: `withheld-choice.ts` refuses
 * those.
 */

/** A CSS token, as much of it as the check reads. */
interface Token {
  type:
    | "ident"
    | "function"
    | "at-keyword"
    | "hash"
    | "string"
    | "bad-string"
    | "url"
    | "bad-url"
    | "delim"
    | "number"
    | "percentage"
    | "dimension"
    | "whitespace"
    | "cdo"
    | "cdc"
    | "colon"
    | "semicolon"
    | "comma"
    | "["
    | "]"
    | "("
    | ")"
    | "{"
    | "}";
  /** An ident's, function's or delim's text, escapes resolved. */
  value?: string;
}

const EOF = -1;

const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isHexDigit = (c: number) =>
  isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
const isLetter = (c: number) =>
  (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
// Chromium's: any non-ASCII code point starts a name (EOF is -1, never one).
const isIdentStart = (c: number) => isLetter(c) || c >= 0x80 || c === 0x5f;
const isIdentCodePoint = (c: number) =>
  isIdentStart(c) || isDigit(c) || c === 0x2d;
const isNonPrintable = (c: number) =>
  (c >= 0 && c <= 8) || c === 0x0b || (c >= 0x0e && c <= 0x1f) || c === 0x7f;
const isNewline = (c: number) => c === 0x0a;
const isWhitespace = (c: number) => c === 0x0a || c === 0x09 || c === 0x20;
const isQuote = (c: number) => c === 0x22 || c === 0x27;

/** CSS names are ASCII case-insensitive: `:CHECKED` is `:checked`. */
const asciiLower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** CSS Syntax 3 §3.3: newlines normalized, NUL and surrogates replaced. */
function preprocess(input: string): number[] {
  const out: number[] = [];
  for (const ch of input.replace(/\r\n?|\f/g, "\n")) {
    const cp = ch.codePointAt(0) ?? 0xfffd;
    out.push(cp === 0 || (cp >= 0xd800 && cp <= 0xdfff) ? 0xfffd : cp);
  }
  return out;
}

/** The single code points that are a token by themselves. */
const SINGLE: ReadonlyMap<number, Token["type"]> = new Map([
  [0x28, "("],
  [0x29, ")"],
  [0x2c, "comma"],
  [0x3a, "colon"],
  [0x3b, "semicolon"],
  [0x5b, "["],
  [0x5d, "]"],
  [0x7b, "{"],
  [0x7d, "}"],
]);

const delim = (c: number): Token => ({
  type: "delim",
  value: String.fromCodePoint(c),
});

// §4.3.8: a backslash not followed by a newline. A backslash at the end of
// the input is one, and reads as U+FFFD.
const validEscape = (a: number, b: number) => a === 0x5c && !isNewline(b);

// §4.3.9
function startsIdent(a: number, b: number, c: number): boolean {
  if (a === 0x2d) return isIdentStart(b) || b === 0x2d || validEscape(b, c);
  if (isIdentStart(a)) return true;
  return validEscape(a, b);
}

// §4.3.10
function startsNumber(a: number, b: number, c: number): boolean {
  if (a === 0x2b || a === 0x2d) {
    return isDigit(b) || (b === 0x2e && isDigit(c));
  }
  if (a === 0x2e) return isDigit(b);
  return isDigit(a);
}

/**
 * CSS Syntax Level 3's tokenizer (§4.3), as Chromium runs it on a selector
 * before parsing it. Every token type is produced, though the check reads
 * only a few, so that each one ends exactly where Chromium's does. Each
 * method is the spec algorithm of the same name.
 */
class Tokenizer {
  private i = 0;

  constructor(private readonly cps: readonly number[]) {}

  tokens(): Token[] {
    const out: Token[] = [];
    for (;;) {
      this.consumeComments();
      if (this.at(0) === EOF) return out;
      out.push(this.consumeToken());
    }
  }

  private at(k: number): number {
    const c = this.cps[this.i + k];
    return c === undefined ? EOF : c;
  }

  // §4.3.2: comments are not tokens, so `:/**/checked` is `:checked`.
  private consumeComments(): void {
    while (this.at(0) === 0x2f && this.at(1) === 0x2a) {
      this.i += 2;
      while (
        this.at(0) !== EOF &&
        !(this.at(0) === 0x2a && this.at(1) === 0x2f)
      ) {
        this.i++;
      }
      if (this.at(0) !== EOF) this.i += 2;
    }
  }

  // §4.3.1
  private consumeToken(): Token {
    const c = this.at(0);
    this.i++;
    const single = SINGLE.get(c);
    if (single) return { type: single };
    if (isWhitespace(c)) {
      while (isWhitespace(this.at(0))) this.i++;
      return { type: "whitespace" };
    }
    if (isQuote(c)) return this.consumeString(c);
    if (isDigit(c)) return this.reconsume(() => this.consumeNumeric());
    if (isIdentStart(c)) return this.reconsume(() => this.consumeIdentLike());
    return this.consumeDelimLike(c) ?? delim(c);
  }

  /** The code points whose token depends on what follows them. */
  private consumeDelimLike(c: number): Token | undefined {
    switch (c) {
      case 0x23: // #
        return isIdentCodePoint(this.at(0)) ||
          validEscape(this.at(0), this.at(1))
          ? { type: "hash", value: this.consumeIdentSequence() }
          : undefined;
      case 0x2b: // +
      case 0x2e: // .
        return startsNumber(c, this.at(0), this.at(1))
          ? this.reconsume(() => this.consumeNumeric())
          : undefined;
      case 0x2d: // -
        return this.consumeHyphen();
      case 0x3c: // <
        return this.consumeIf([0x21, 0x2d, 0x2d], "cdo");
      case 0x40: // @
        return startsIdent(this.at(0), this.at(1), this.at(2))
          ? { type: "at-keyword", value: this.consumeIdentSequence() }
          : undefined;
      case 0x5c: // \
        return validEscape(c, this.at(0))
          ? this.reconsume(() => this.consumeIdentLike())
          : undefined;
      default:
        return undefined;
    }
  }

  private consumeHyphen(): Token | undefined {
    if (startsNumber(0x2d, this.at(0), this.at(1))) {
      return this.reconsume(() => this.consumeNumeric());
    }
    const cdc = this.consumeIf([0x2d, 0x3e], "cdc");
    if (cdc) return cdc;
    return startsIdent(0x2d, this.at(0), this.at(1))
      ? this.reconsume(() => this.consumeIdentLike())
      : undefined;
  }

  /** `type`, after consuming `next`, when the input continues with it. */
  private consumeIf(next: number[], type: Token["type"]): Token | undefined {
    if (!next.every((c, k) => this.at(k) === c)) return undefined;
    this.i += next.length;
    return { type };
  }

  /** Steps back over the code point just consumed, then runs `consume`. */
  private reconsume(consume: () => Token): Token {
    this.i--;
    return consume();
  }

  // §4.3.7, after the backslash.
  private consumeEscaped(): number {
    const c = this.at(0);
    if (c === EOF) return 0xfffd;
    this.i++;
    if (!isHexDigit(c)) return c;
    let hex = String.fromCodePoint(c);
    while (hex.length < 6 && isHexDigit(this.at(0))) {
      hex += String.fromCodePoint(this.at(0));
      this.i++;
    }
    if (isWhitespace(this.at(0))) this.i++;
    const value = parseInt(hex, 16);
    const replaced =
      value === 0 || (value >= 0xd800 && value <= 0xdfff) || value > 0x10ffff;
    return replaced ? 0xfffd : value;
  }

  // §4.3.11
  private consumeIdentSequence(): string {
    let out = "";
    for (;;) {
      const c = this.at(0);
      if (isIdentCodePoint(c)) {
        out += String.fromCodePoint(c);
        this.i++;
      } else if (validEscape(c, this.at(1))) {
        this.i++;
        out += String.fromCodePoint(this.consumeEscaped());
      } else {
        return out;
      }
    }
  }

  // §4.3.12
  private consumeNumber(): void {
    if (this.at(0) === 0x2b || this.at(0) === 0x2d) this.i++;
    this.consumeDigits();
    if (this.at(0) === 0x2e && isDigit(this.at(1))) {
      this.i += 2;
      this.consumeDigits();
    }
    const e = this.at(0) === 0x45 || this.at(0) === 0x65;
    const signed = this.at(1) === 0x2b || this.at(1) === 0x2d;
    if (e && isDigit(this.at(1))) {
      this.i += 2;
      this.consumeDigits();
    } else if (e && signed && isDigit(this.at(2))) {
      this.i += 3;
      this.consumeDigits();
    }
  }

  private consumeDigits(): void {
    while (isDigit(this.at(0))) this.i++;
  }

  // §4.3.3
  private consumeNumeric(): Token {
    this.consumeNumber();
    if (startsIdent(this.at(0), this.at(1), this.at(2))) {
      this.consumeIdentSequence();
      return { type: "dimension" };
    }
    return this.consumeIf([0x25], "percentage") ?? { type: "number" };
  }

  // §4.3.4
  private consumeIdentLike(): Token {
    const name = this.consumeIdentSequence();
    if (this.at(0) !== 0x28) return { type: "ident", value: name };
    this.i++;
    if (asciiLower(name) !== "url") return { type: "function", value: name };
    while (isWhitespace(this.at(0)) && isWhitespace(this.at(1))) this.i++;
    const quoted =
      isQuote(this.at(0)) || (isWhitespace(this.at(0)) && isQuote(this.at(1)));
    return quoted ? { type: "function", value: name } : this.consumeUrl();
  }

  // §4.3.5, after the opening quote. A newline ends it as a bad string,
  // and is not consumed.
  private consumeString(ending: number): Token {
    for (;;) {
      const c = this.at(0);
      if (c === EOF) return { type: "string" };
      this.i++;
      if (c === ending) return { type: "string" };
      if (isNewline(c)) {
        this.i--;
        return { type: "bad-string" };
      }
      if (c === 0x5c) this.consumeStringEscape();
    }
  }

  private consumeStringEscape(): void {
    if (this.at(0) === EOF) return;
    if (isNewline(this.at(0))) {
      this.i++;
      return;
    }
    this.consumeEscaped();
  }

  // §4.3.6, after `url(`.
  private consumeUrl(): Token {
    while (isWhitespace(this.at(0))) this.i++;
    for (;;) {
      const c = this.at(0);
      if (c === EOF) return { type: "url" };
      this.i++;
      if (c === 0x29) return { type: "url" };
      if (isWhitespace(c)) return this.consumeUrlEnd();
      if (isQuote(c) || c === 0x28 || isNonPrintable(c)) return this.badUrl();
      if (c === 0x5c) {
        if (!validEscape(c, this.at(0))) return this.badUrl();
        this.consumeEscaped();
      }
    }
  }

  /** Whitespace in a url: the end of it, or a bad url. */
  private consumeUrlEnd(): Token {
    while (isWhitespace(this.at(0))) this.i++;
    if (this.at(0) === EOF) return { type: "url" };
    if (this.at(0) === 0x29) {
      this.i++;
      return { type: "url" };
    }
    return this.badUrl();
  }

  // §4.3.14: up to the `)` that ends it, which an escape does not.
  private badUrl(): Token {
    for (;;) {
      const c = this.at(0);
      if (c === EOF) return { type: "bad-url" };
      this.i++;
      if (c === 0x29) return { type: "bad-url" };
      if (validEscape(c, this.at(0))) this.consumeEscaped();
    }
  }
}

function tokenize(input: string): Token[] {
  return new Tokenizer(preprocess(input)).tokens();
}

/** Pseudo-classes a `rootSelector` may use, besides the functional ones. */
const PSEUDO_CLASSES: ReadonlySet<string> = new Set([
  "root",
  "scope",
  "first-child",
  "last-child",
  "only-child",
  "first-of-type",
  "last-of-type",
  "only-of-type",
]);

/** Functional pseudo-classes a `rootSelector` may use. */
const FUNCTIONAL_PSEUDO_CLASSES: ReadonlySet<string> = new Set([
  "is",
  "where",
  "not",
  "has",
  "nth-child",
  "nth-last-child",
  "nth-of-type",
  "nth-last-of-type",
  "lang",
]);

/**
 * Attributes that carry what a user typed or chose, or point at it, and may
 * not appear in an attribute selector at all.
 */
const ATTRIBUTES_REFUSED: ReadonlySet<string> = new Set([
  "value",
  "checked",
  "selected",
  "aria-checked",
  "aria-selected",
  "aria-pressed",
  "aria-current",
  "aria-valuenow",
  "aria-valuetext",
  "aria-invalid",
  // Where keyboard focus goes: in a list, its chosen option.
  "tabindex",
  "autofocus",
  // Every ARIA reference by id, which can name that option.
  "aria-activedescendant",
  "aria-controls",
  "aria-describedby",
  "aria-details",
  "aria-errormessage",
  "aria-flowto",
  "aria-labelledby",
  // Chromium reads this spelling as `aria-labelledby`.
  "aria-labeledby",
  "aria-owns",
  // Which a page can put on that option alone.
  "aria-description",
]);

/**
 * Refused in strict mode too: what a user pastes or types into a rich-text
 * editor ends up in these (`browser`'s `EDITABLE_CONTENT_ATTRIBUTES`).
 */
const ATTRIBUTES_REFUSED_STRICT: ReadonlySet<string> = new Set([
  "href",
  "src",
  "poster",
  "id",
]);

/** The token that closes the block each opening token starts. */
const CLOSER: Partial<Record<Token["type"], Token["type"]>> = {
  "(": ")",
  function: ")",
  "[": "]",
  "{": "}",
};

/**
 * The refused attribute an attribute selector names (`[value]`), if it
 * names one. Reads the tokens of the block that starts at `start` up to its
 * matcher (`=`, or the `=` of `~=`, `|=`, …) or its closing `]`, as CSS nests
 * blocks: a `]` inside a nested `(…)` does not end it, and neither end is
 * needed (an unclosed block closes at the end of the input).
 */
function refusedAttribute(
  tokens: Token[],
  start: number,
  redactInput: boolean,
): string | undefined {
  const open: Token["type"][] = [];
  for (let k = start; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (open.length === 0) {
      if (t.type === "]") return undefined;
      if (t.type === "delim" && t.value === "=") return undefined;
      // The name, or a namespace prefix before it (`ns|value`): any ident
      // before the matcher.
      if (t.type === "ident") {
        const name = asciiLower(t.value ?? "");
        if (ATTRIBUTES_REFUSED.has(name)) return `[${name}]`;
        if (redactInput && ATTRIBUTES_REFUSED_STRICT.has(name)) {
          return `[${name}], which strict mode (REAL_A11Y_REDACT_INPUT=1) withholds inside a rich-text editor`;
        }
      }
    }
    const closer = CLOSER[t.type];
    if (closer) open.push(closer);
    else if (open.length > 0 && t.type === open[open.length - 1]) open.pop();
  }
  return undefined;
}

/**
 * The pseudo-class or pseudo-element a `:` at `k` starts, when the grammar
 * refuses it. A `:` not followed by a name starts neither, to Chromium too.
 */
function refusedPseudo(tokens: Token[], k: number): string | undefined {
  const next = tokens[k + 1];
  if (next?.type === "colon") return `::${nameOf(tokens[k + 2])}`;
  const name = nameOf(next);
  if (next?.type === "ident" && !PSEUDO_CLASSES.has(name)) return `:${name}`;
  if (next?.type === "function" && !FUNCTIONAL_PSEUDO_CLASSES.has(name)) {
    return `:${name}()`;
  }
  return undefined;
}

/** An ident's or a function's name as CSS compares it, else nothing. */
function nameOf(token: Token | undefined): string {
  return token?.type === "ident" || token?.type === "function"
    ? asciiLower(token.value ?? "")
    : "";
}

/**
 * The part of `selector` a `rootSelector` may not use, as it reads after
 * escapes and case (`:checked`, `[value]`, `::before`), or `undefined` when
 * the whole selector keeps to the grammar. Every `:` and `[` is read, at any
 * depth, so what `:is()`, `:not()`, `:has()` or `:nth-child(… of …)` hold is
 * held to the same grammar. `redactInput` is strict mode. Says nothing about
 * whether the selector is valid: an invalid one is the browser's to refuse.
 */
export function refusedSelectorPart(
  selector: string,
  redactInput: boolean,
): string | undefined {
  const tokens = tokenize(selector);
  for (let k = 0; k < tokens.length; k++) {
    const type = tokens[k]!.type;
    const part =
      type === "colon"
        ? refusedPseudo(tokens, k)
        : type === "["
          ? refusedAttribute(tokens, k + 1, redactInput)
          : undefined;
    if (part !== undefined) return part;
  }
  return undefined;
}

/**
 * The grammar in one sentence, for the description of every parameter that
 * takes a `rootSelector` from the model.
 */
export const SELECTOR_GRAMMAR =
  "Name the element by what it is and where it is: type, id, class and attribute selectors, combinators, :is(), :where(), :not(), :has(), and structural pseudo-classes such as :nth-child(). A selector on what a field holds, what was chosen in it, or what points at the choice (:checked, :placeholder-shown, :valid, [value], [checked], [selected], [aria-checked], [tabindex], [aria-activedescendant], [aria-labelledby]) is refused, since every read withholds that.";

/**
 * What a selector may say, for the refusal of one that says more. The list of
 * what it may not say is the reason, so the remedy carries it.
 */
export const grammarRemedy = (subject: string): string =>
  `${subject} says what an element is and where it is, never what state it is in: type, id, class and attribute selectors, combinators, :is(), :where(), :not(), :has(), :lang(), :root and the :nth-*, :first-*, :last-* and :only-* pseudo-classes. Not what a field holds, what was chosen in it, or what points at the choice (:checked, :placeholder-shown, :valid, [value], [checked], [selected], [aria-checked], [aria-invalid], [tabindex], [aria-activedescendant], [aria-controls], [aria-labelledby] and the like): every read withholds that, and a selector that matched on it would answer what the read withholds.`;
