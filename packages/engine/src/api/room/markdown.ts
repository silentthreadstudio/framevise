/**
 * A film's Markdown as HTML for the gate page: headings, lists, emphasis, code, tables and links,
 * and nothing else. A film is never trusted, so every character of it is escaped, no image or
 * address is loaded, and a link is made only of an http or https address, which is shown whole.
 * The app's `shared/review/Markdown.tsx` reads the same way.
 */

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Every character that changes the direction text is drawn in. */
const TURNS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Those characters spelled out, so a line reads as it is and no address is turned round. */
export const spelled = (value: string) =>
  value.replace(TURNS, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase()}]`);

const say = (value: string) => escapeHtml(spelled(value));

/**
 * The address a link may open, as it will be opened: a look-alike host reads as what it is.
 * Undefined for another scheme, or one that carries a user name or password.
 */
export function safeAddress(written: string): string | undefined {
  if (!/^https?:\/\//i.test(written)) return undefined;
  try {
    const url = new URL(written);
    const named = url.username !== "" || url.password !== "";
    return !named && /^https?:$/.test(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** A path or an address may wrap after its own separators, never inside a word of it. */
export const breakable = (value: string) =>
  say(value).replace(/(\/|\?|=|&#38;)(?![/\s])/g, "$1<wbr>");

const link = (href: string) =>
  `<a href="${escapeHtml(href)}" rel="noreferrer noopener" target="_blank" dir="ltr">${breakable(href)}</a>`;

// Each part is bounded, or cannot start again inside itself, so a hostile line stays quick.
const INLINE = new RegExp(
  [
    "(`[^`]+`)",
    "(!\\[[^\\[\\]]{0,300}\\]\\([^()\\s]{0,2000}\\))",
    "(\\[[^\\[\\]]{0,300}\\]\\((?:[^()\\s]|\\([^()\\s]{0,200}\\)){1,2000}\\))",
    "(\\*\\*[^*]+\\*\\*)",
    "((?<![\\w*])\\*(?![\\s*])[^*\\n]{0,500}(?<![\\s*])\\*(?![\\w*]))",
    "(<https?://[^<>\\s]{1,2000}>)",
    '(https?://[^\\s<>"`]+)',
  ].join("|"),
  "g",
);

/** Where a bare address ends: before the punctuation of the sentence around it. */
export function addressEnd(found: string): number {
  let end = found.length;
  const count = (c: string) => found.slice(0, end).split(c).length - 1;
  let open = count("(") - count(")");
  while (end > 0) {
    const last = found.charAt(end - 1);
    if (last === ")" && open < 0) open++;
    else if (!".,;:!?'\"]*_".includes(last) && last.search(TURNS) < 0) break;
    end--;
  }
  return end;
}

export function inline(text: string): string {
  let out = "";
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    const [all, code, image, named, bold, italic, angled, bare] = match;
    out += say(text.slice(from, match.index));
    from = match.index + all.length;
    if (code) out += `<code>${breakable(code.slice(1, -1))}</code>`;
    else if (image) out += say(image);
    else if (named) {
      const at = named.indexOf("](");
      const label = named.slice(1, at);
      const href = safeAddress(named.slice(at + 2, -1));
      if (!href) out += say(named);
      else out += label && label !== href ? `${say(label)} (${link(href)})` : link(href);
    } else if (bold) out += `<strong>${inline(bold.slice(2, -2))}</strong>`;
    else if (italic) out += `<em>${inline(italic.slice(1, -1))}</em>`;
    else if (angled) {
      const href = safeAddress(angled.slice(1, -1));
      out += href ? link(href) : say(angled);
    } else if (bare) {
      const end = addressEnd(bare);
      const href = safeAddress(bare.slice(0, end));
      out += href ? `${link(href)}${say(bare.slice(end))}` : say(bare);
    }
  }
  return out + say(text.slice(from));
}

const LIST = /^\s*([-*+]|\d+[.)])\s+/;
/** A heading's mark; what follows it is read apart, so a long line is read once. */
const MARK = /^(#{1,6})\s+/;

function headingOf(line: string): { level: number; words: string } | undefined {
  const mark = MARK.exec(line);
  const words = mark ? line.slice(mark[0].length) : "";
  if (!mark || /[\r\u2028\u2029]/.test(words)) return undefined;
  return { level: mark[1]?.length ?? 1, words };
}
const FENCE = /^\s*(```|~~~)/;
/** The most cells a table is drawn with; a larger one is shown as written. */
export const CELLS_MAX = 5_000;

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));

/** The line under a table's headings: `|---|:--:|`. */
const isRule = (line: string | undefined) =>
  line?.includes("-") === true && cells(line).every((cell) => /^:?-+:?$/.test(cell));

const BLOCK = (line: string) =>
  headingOf(line) !== undefined || FENCE.test(line) || LIST.test(line) || /^\s*[|>]/.test(line);

/** A scrolling region takes focus, so it can be read by keyboard. */
const pre = (value: string) => `<pre tabindex="0">\n${say(value)}</pre>`;

function table(lines: readonly string[]): string {
  if (!isRule(lines[1])) return pre(lines.join("\n"));
  const [head = [], , ...rows] = lines.map(cells);
  const width = rows.reduce((most, row) => Math.max(most, row.length), head.length);
  if (width * (rows.length + 1) > CELLS_MAX) return pre(lines.join("\n"));
  const columns = Array.from({ length: width }, (_, i) => i);
  const row = (of: readonly string[], cell: "th" | "td") =>
    `<tr>${columns.map((i) => `<${cell}>${inline(of[i] ?? "")}</${cell}>`).join("")}</tr>`;
  return `<div class="table" tabindex="0"><table><thead>${row(head, "th")}</thead><tbody>${rows.map((r) => row(r, "td")).join("")}</tbody></table></div>`;
}

/** The text as HTML. Its headings start under the `h2` that names the document. */
export function markdown(text: string): string {
  const lines = text.split(/\r?\n/);
  let out = "";
  let i = 0;
  const take = (test: (line: string) => boolean) => {
    const taken: string[] = [];
    while (i < lines.length && test(lines[i] ?? "")) taken.push(lines[i++] ?? "");
    return taken;
  };
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const heading = headingOf(line);
    if (!line.trim()) {
      i++;
    } else if (heading) {
      i++;
      const level = Math.min(Math.max(heading.level + 1, 3), 6);
      out += `<h${level}>${inline(heading.words)}</h${level}>`;
    } else if (FENCE.test(line)) {
      i++;
      const after = (l: string) => l.replace(FENCE, "").trim();
      const code = take((l) => !FENCE.test(l));
      const closing = lines[i++];
      // What stands on a fence line is shown too.
      const opening = after(line);
      out += pre((opening ? [opening, ...code] : code).join("\n"));
      if (closing && after(closing)) out += `<p>${inline(after(closing))}</p>`;
    } else if (/^\s*\|/.test(line)) {
      out += table(take((l) => /^\s*\|/.test(l)));
    } else if (/^\s*>/.test(line)) {
      const quote = take((l) => /^\s*>/.test(l)).map((l) => l.replace(/^\s*>\s?/, ""));
      out += `<blockquote>${inline(quote.join("\n"))}</blockquote>`;
    } else if (LIST.test(line)) {
      const items: { text: string; mark: string; depth: number }[] = [];
      while (i < lines.length) {
        const next = lines[i] ?? "";
        const mark = LIST.exec(next);
        const last = items.at(-1);
        if (mark) {
          const depth = Math.min(Math.floor((next.length - next.trimStart().length) / 2), 3);
          items.push({ text: next.slice(mark[0].length), mark: mark[1] ?? "-", depth });
        } else if (last && /^\s+\S/.test(next) && !FENCE.test(next)) {
          last.text += ` ${next.trim()}`;
        } else break;
        i++;
      }
      out += `<ul class="list">${items
        .map(
          (item) =>
            `<li data-depth="${item.depth}"><span class="mark">${/\d/.test(item.mark) ? say(item.mark) : "•"}</span><span>${inline(item.text)}</span></li>`,
        )
        .join("")}</ul>`;
    } else {
      i++;
      const paragraph = [line, ...take((l) => l.trim() !== "" && !BLOCK(l))];
      // Lines wrapped by hand flow on; only a blank line parts paragraphs.
      out += `<p>${inline(paragraph.join("\n"))}</p>`;
    }
  }
  return out;
}
