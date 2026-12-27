/**
 * Submitted text, laid out for reading. It builds elements, never markup, and drops nothing: a line it
 * does not know stays a paragraph, and links show their address.
 *
 * `rich` is for the research: emphasis, and links to press, only of http and https addresses, shown
 * whole. The engine's `api/room/markdown.ts` reads the same way for the browser page.
 */
import { Fragment, type ReactNode } from "react";
import { named as spelled } from "./model.ts";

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
export function breakable(value: string): ReactNode[] {
  return value.split(/(?<=[/?=&])(?![/\s])/).map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a fixed string
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

const link = (href: string, key: number) => (
  <a key={key} href={href} rel="noreferrer noopener" target="_blank" dir="ltr">
    {breakable(href)}
  </a>
);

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
function addressEnd(found: string): number {
  let end = found.length;
  const count = (c: string) => found.slice(0, end).split(c).length - 1;
  let open = count("(") - count(")");
  while (end > 0) {
    const last = found.charAt(end - 1);
    if (last === ")" && open < 0) open++;
    else if (!".,;:!?'\"]*_".includes(last) && spelled(last) === last) break;
    end--;
  }
  return end;
}

/** As drawn: no character of a film is left to turn its words, or an address, round. */
function richInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    const [all, code, image, named, bold, italic, angled, bare] = match;
    const key = match.index;
    out.push(text.slice(from, key));
    from = key + all.length;
    if (code) out.push(<code key={key}>{breakable(spelled(code.slice(1, -1)))}</code>);
    else if (image) out.push(image);
    else if (named) {
      const at = named.indexOf("](");
      const label = named.slice(1, at);
      const href = safeAddress(named.slice(at + 2, -1));
      if (!href) out.push(named);
      else if (!label || label === href) out.push(link(href, key));
      else out.push(<Fragment key={key}>{[`${spelled(label)} (`, link(href, 0), ")"]}</Fragment>);
    } else if (bold) out.push(<strong key={key}>{richInline(bold.slice(2, -2))}</strong>);
    else if (italic) out.push(<em key={key}>{richInline(italic.slice(1, -1))}</em>);
    else if (angled) {
      const href = safeAddress(angled.slice(1, -1));
      out.push(href ? link(href, key) : angled);
    } else if (bare) {
      const end = addressEnd(bare);
      const href = safeAddress(bare.slice(0, end));
      if (!href) out.push(bare);
      else out.push(<Fragment key={key}>{[link(href, 0), spelled(bare.slice(end))]}</Fragment>);
    }
  }
  out.push(text.slice(from));
  return out.map((part) => (typeof part === "string" ? spelled(part) : part));
}

/** `code` and **bold**; everything else is as written. */
function inline(text: string, rich: boolean): ReactNode[] {
  if (rich) return richInline(text);
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a fixed string
    if (/^`[^`]+`$/.test(part)) return <code key={i}>{part.slice(1, -1)}</code>;
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a fixed string
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
    return part;
  });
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
/** The line under a table's headings: `|---|:--:|`. */
const RULE = /^\s*\|?(\s*:?-+:?\s*\|)+(\s*:?-+:?)?\s*$/;

/** As `RULE`, cell by cell, so no line of spaces holds it. */
const isRule = (line: string | undefined) =>
  line?.includes("-") === true && cells(line).every((cell) => /^:?-+:?$/.test(cell));

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));

/** The most cells a `rich` table is drawn with; a larger one is shown as written. */
const CELLS_MAX = 5_000;

/** Every cell of every row is drawn: a row longer than its headings widens the table. */
function Table({ lines, rich }: { lines: readonly string[]; rich: boolean }) {
  const [head = [], , ...rows] = lines.map(cells);
  const width = rows.reduce((most, row) => Math.max(most, row.length), head.length);
  if (rich && width * (rows.length + 1) > CELLS_MAX) {
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls
    return <pre tabIndex={0}>{spelled(lines.join("\n"))}</pre>;
  }
  const columns = Array.from({ length: width }, (_, i) => i);
  return (
    // A scrolling region has to take focus to be read by keyboard.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls
    <div className="doc-table" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {columns.map((i) => (
              <th key={i}>{inline(head[i] ?? "", rich)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the rows of a fixed string
            <tr key={n}>
              {columns.map((i) => (
                <td key={i}>{inline(row[i] ?? "", rich)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const BLOCK = (line: string) =>
  headingOf(line) !== undefined || FENCE.test(line) || LIST.test(line) || /^\s*[|>]/.test(line);

/** One line of a film's words, with its emphasis and its links. */
export const Line = ({ text }: { text: string }) => <>{richInline(text)}</>;

export interface FirstTable {
  before: string;
  head: string[];
  rows: string[][];
  after: string;
}

/** The first table of a page, cell by cell, and the page around it. */
export function firstTable(text: string): FirstTable | undefined {
  const lines = text.split(/\r?\n/);
  const row = (line: string | undefined) => /^\s*\|/.test(line ?? "");
  const at = lines.findIndex((line, i) => row(line) && isRule(lines[i + 1]));
  if (at < 0) return undefined;
  const past = lines.findIndex((line, i) => i > at && !row(line));
  const end = past < 0 ? lines.length : past;
  return {
    before: lines.slice(0, at).join("\n"),
    head: cells(lines[at] ?? ""),
    rows: lines.slice(at + 2, end).map(cells),
    after: lines.slice(end).join("\n"),
  };
}

export function Markdown({ text, rich = false }: { text: string; rich?: boolean }) {
  const lines = text.split(/\r?\n/);
  const out: ReactNode[] = [];
  const written = (value: string) => (rich ? spelled(value) : value);
  let i = 0;
  const take = (test: (line: string) => boolean) => {
    const taken: string[] = [];
    while (i < lines.length && test(lines[i] ?? "")) taken.push(lines[i++] ?? "");
    return taken;
  };
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const key = i;
    const heading = headingOf(line);
    if (!line.trim()) {
      i++;
    } else if (heading) {
      i++;
      // The file's name is the h2 above, so its headings start a level down; `rich` skips none.
      const { level } = heading;
      const under = rich ? Math.max(level + 1, 3) : level + 2;
      const Tag = `h${Math.min(under, 6)}` as "h3";
      out.push(<Tag key={key}>{inline(heading.words, rich)}</Tag>);
    } else if (FENCE.test(line)) {
      i++;
      const after = (l: string) => l.replace(FENCE, "").trim();
      const code = take((l) => !FENCE.test(l));
      const closing = lines[i++];
      // What stands on a fence line is shown too: the word after the opening one, any after the last.
      const opening = after(line);
      out.push(
        <pre key={key} {...(rich ? { tabIndex: 0 } : {})}>
          {written((opening ? [opening, ...code] : code).join("\n"))}
        </pre>,
      );
      if (closing && after(closing))
        out.push(<p key={`${key}+`}>{inline(after(closing), rich)}</p>);
    } else if (/^\s*\|/.test(line)) {
      const rows = take((l) => /^\s*\|/.test(l));
      out.push(
        (rich ? isRule(rows[1]) : RULE.test(rows[1] ?? "")) ? (
          <Table key={key} lines={rows} rich={rich} />
        ) : (
          <pre key={key} {...(rich ? { tabIndex: 0 } : {})}>
            {written(rows.join("\n"))}
          </pre>
        ),
      );
    } else if (/^\s*>/.test(line)) {
      const quote = take((l) => /^\s*>/.test(l)).map((l) => l.replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={key}>{inline(quote.join("\n"), rich)}</blockquote>);
    } else if (LIST.test(line)) {
      const items: { text: string; mark: string; depth: number; at: number }[] = [];
      while (i < lines.length) {
        const next = lines[i] ?? "";
        const mark = LIST.exec(next);
        const last = items.at(-1);
        if (mark) {
          const depth = Math.min(Math.floor((next.length - next.trimStart().length) / 2), 3);
          items.push({ text: next.slice(mark[0].length), mark: mark[1] ?? "-", depth, at: i });
        } else if (last && /^\s+\S/.test(next) && !FENCE.test(next)) {
          last.text += ` ${next.trim()}`;
        } else break;
        i++;
      }
      out.push(
        <ul key={key} className="doc-list">
          {items.map((item) => (
            <li key={item.at} data-depth={item.depth}>
              <span className="doc-mark">{/\d/.test(item.mark) ? item.mark : "•"}</span>
              <span>{inline(item.text, rich)}</span>
            </li>
          ))}
        </ul>,
      );
    } else {
      i++;
      const paragraph = [line, ...take((l) => l.trim() !== "" && !BLOCK(l))];
      out.push(<p key={key}>{inline(paragraph.join("\n"), rich)}</p>);
    }
  }
  return <div className={rich ? "prose rich" : "prose"}>{out}</div>;
}
