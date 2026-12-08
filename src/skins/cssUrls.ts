/**
 * Finds every address a piece of CSS could load, for the skin checks in
 * `./readSkin`.
 *
 * The scan follows the tokenizer in CSS Syntax Level 3, so an escape such as
 * `\75rl(` reads as `url(` here just as it does in the webview. It errs towards
 * finding too much: a `url(` the browser would read as part of a number, or keep
 * in a rule it then drops, is still reported. A skin refused for one of those has
 * written CSS that does nothing.
 *
 * {@link stylesheetAddresses} and {@link cssValueAddresses} scan two texts: the CSS
 * as written, and the CSS as the webview parsed and wrote it back out. The parsed
 * one is what the app will act on. The written one catches what a parser drops
 * but a later webview might keep, and is the only one the tests can check, because
 * happy-dom's parser drops rules with escapes and `@import` rules outright.
 */

/** What a scan of some CSS found. */
export interface CssAddresses {
  /** Each address a `url()`, `src()`, `image()` or `image-set()` names, in order. */
  urls: string[];
  /** How many `@import` rules there were. */
  imports: number;
  /**
   * How many `var()`, `env()` or `attr()` sit inside a function that loads
   * something. Their value is only known when the page draws, so it cannot be
   * checked: `image-set(var(--a) 1x)` loads whatever string `--a` holds.
   */
  hidden: number;
}

/** Functions whose string arguments are addresses. */
const LOADING_FUNCTIONS: ReadonlySet<string> = new Set([
  "url",
  "src",
  "image",
  "image-set",
  "-webkit-image-set",
]);

/** Functions that substitute a value only known when the page draws. */
const SUBSTITUTIONS: ReadonlySet<string> = new Set(["var", "env", "attr"]);

const isHex = (c: string) => /^[0-9a-fA-F]$/.test(c);
const isNewline = (c: string) => c === "\n";
const isSpace = (c: string) => c === " " || c === "\t" || c === "\n";
const isNameStart = (c: string) =>
  /^[A-Za-z_]$/.test(c) || (c !== "" && c.charCodeAt(0) >= 0x80);
const isName = (c: string) => isNameStart(c) || /^[0-9-]$/.test(c);

/** CSS Syntax 3.3: newlines folded to `\n`, NUL to the replacement character. */
function preprocess(text: string): string {
  return text.replace(/\r\n|[\r\f]/g, "\n").replace(/\0/g, "�");
}

/**
 * Scan CSS text for the addresses it could load. Pure, so it runs without a DOM.
 * The webview's parse is added by {@link stylesheetAddresses}.
 */
export function scanCss(source: string): CssAddresses {
  return scan(source).found;
}

/** Where one address was written, as offsets into the preprocessed text. */
interface Span {
  start: number;
  end: number;
  value: string;
}

/**
 * Replace each address in some CSS with what `rewrite` returns for it, written as
 * a quoted string. An address it returns `null` for stays as written.
 */
export function rewriteCssAddresses(
  source: string,
  rewrite: (address: string) => string | null,
): string {
  const { text, spans } = scan(source);
  let out = "";
  let from = 0;
  for (const span of spans) {
    const next = rewrite(span.value);
    if (next === null) continue;
    const quoted = next.replace(/["\\\n]/g, (c) => encodeURIComponent(c));
    out += `${text.slice(from, span.start)}"${quoted}"`;
    from = span.end;
  }
  return out + text.slice(from);
}

function scan(source: string): {
  found: CssAddresses;
  spans: Span[];
  text: string;
} {
  const s = preprocess(source);
  const out: CssAddresses = { urls: [], imports: 0, hidden: 0 };
  const spans: Span[] = [];
  const found = (value: string, start: number, end: number) => {
    out.urls.push(value);
    spans.push({ start, end, value });
  };
  // One frame per open function or bracket: the function's name, lowercased,
  // or "" for a plain `(`.
  const stack: string[] = [];
  let i = 0;
  const at = (k: number) => s[k] ?? "";
  const validEscape = (k: number) => at(k) === "\\" && !isNewline(at(k + 1));
  const startsIdent = (k: number) => {
    const c = at(k);
    if (c === "-")
      return isNameStart(at(k + 1)) || at(k + 1) === "-" || validEscape(k + 1);
    if (isNameStart(c)) return true;
    return validEscape(k);
  };
  /** Consume an escape whose backslash is at `i`, returning the character. */
  const consumeEscape = (): string => {
    i++;
    if (i >= s.length) return "�";
    if (isHex(at(i))) {
      let hex = "";
      while (hex.length < 6 && isHex(at(i))) hex += s[i++];
      if (isSpace(at(i))) i++;
      const code = Number.parseInt(hex, 16);
      if (code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff)
        return "�";
      return String.fromCodePoint(code);
    }
    return s[i++];
  };
  const ident = (): string => {
    let name = "";
    while (i < s.length) {
      if (isName(at(i))) name += s[i++];
      else if (validEscape(i)) name += consumeEscape();
      else break;
    }
    return name;
  };
  const string = (quote: string): string => {
    let value = "";
    i++;
    while (i < s.length) {
      const c = s[i];
      if (c === quote) {
        i++;
        break;
      }
      // An unescaped newline ends a bad string, which no rule keeps.
      if (isNewline(c)) break;
      if (c === "\\") {
        if (isNewline(at(i + 1))) {
          i += 2;
          continue;
        }
        value += consumeEscape();
        continue;
      }
      value += c;
      i++;
    }
    return value;
  };
  /** The rest of an unquoted `url(`, whose `(` has been consumed. */
  const urlToken = (): void => {
    const start = i;
    while (isSpace(at(i))) i++;
    let value = "";
    while (i < s.length) {
      const c = s[i];
      if (c === ")") {
        found(value, start, i);
        i++;
        return;
      }
      if (isSpace(c)) {
        while (isSpace(at(i))) i++;
        if (at(i) === ")" || i >= s.length) continue;
        break;
      }
      if (c === '"' || c === "'" || c === "(") break;
      if (c === "\\") {
        if (!validEscape(i)) break;
        value += consumeEscape();
        continue;
      }
      value += c;
      i++;
    }
    if (i >= s.length) {
      // An unclosed `url(` at the end of the text still loads.
      found(value, start, s.length);
      return;
    }
    // A bad url, which loads nothing. Skip to its end as the tokenizer does.
    while (i < s.length && s[i] !== ")") {
      if (validEscape(i)) consumeEscape();
      else i++;
    }
    i++;
  };

  while (i < s.length) {
    const c = s[i];
    if (c === "/" && at(i + 1) === "*") {
      const end = s.indexOf("*/", i + 2);
      i = end === -1 ? s.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const start = i;
      const value = string(c);
      const top = stack[stack.length - 1];
      if (top !== undefined && LOADING_FUNCTIONS.has(top))
        found(value, start, i);
      continue;
    }
    if (c === "@" && startsIdent(i + 1)) {
      i++;
      if (ident().toLowerCase() === "import") out.imports++;
      continue;
    }
    if (startsIdent(i)) {
      const name = ident().toLowerCase();
      if (at(i) !== "(") continue;
      i++;
      if (name === "url") {
        let k = i;
        while (isSpace(at(k))) k++;
        if (at(k) !== '"' && at(k) !== "'") {
          urlToken();
          continue;
        }
      }
      if (
        SUBSTITUTIONS.has(name) &&
        stack.some((f) => LOADING_FUNCTIONS.has(f))
      )
        out.hidden++;
      stack.push(name);
      continue;
    }
    if (c === "(") stack.push("");
    else if (c === ")") stack.pop();
    else if (c === "\\" && !validEscape(i)) i++;
    i++;
  }
  return { found: out, spans, text: s };
}

function merge(a: CssAddresses, b: CssAddresses): CssAddresses {
  return {
    urls: [...a.urls, ...b.urls],
    imports: a.imports + b.imports,
    hidden: a.hidden + b.hidden,
  };
}

/**
 * A document with no window behind it, which loads nothing: neither an `@import`
 * nor a `url()` in a stylesheet attached to it is fetched.
 */
function inertDocument(): Document {
  return document.implementation.createHTMLDocument("");
}

/**
 * Every address a stylesheet could load, read from the text and from the
 * webview's own parse of it.
 *
 * The parse uses a `<style>` in an inert document rather than a constructed
 * `CSSStyleSheet`, because `replaceSync` drops `@import` rules without a trace and
 * this check has to see them. Needs a DOM.
 */
export function stylesheetAddresses(css: string): CssAddresses {
  const doc = inertDocument();
  const style = doc.createElement("style");
  style.textContent = css;
  doc.head.append(style);
  const parsed = Array.from(style.sheet?.cssRules ?? [], (r) => r.cssText);
  return merge(scanCss(css), scanCss(parsed.join("\n")));
}

/**
 * Every address one property value could load, such as a `theme` entry, read
 * from the text and from the webview's parse of it as `property`. Needs a DOM.
 */
export function cssValueAddresses(
  property: string,
  value: string,
): CssAddresses {
  const el = inertDocument().createElement("div");
  el.style.setProperty(property, value);
  return merge(scanCss(value), scanCss(el.style.getPropertyValue(property)));
}
