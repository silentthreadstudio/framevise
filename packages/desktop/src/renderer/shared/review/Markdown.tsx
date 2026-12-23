/**
 * Submitted text, laid out for reading. It builds elements, never markup, and drops nothing: a line it
 * does not know stays a paragraph, and links show their address.
 */
import type { ReactNode } from "react";

/** `code` and **bold**; everything else is as written. */
function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a fixed string
    if (/^`[^`]+`$/.test(part)) return <code key={i}>{part.slice(1, -1)}</code>;
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a fixed string
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
    return part;
  });
}

const LIST = /^\s*([-*+]|\d+[.)])\s+/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;
/** The line under a table's headings: `|---|:--:|`. */
const RULE = /^\s*\|?(\s*:?-+:?\s*\|)+(\s*:?-+:?)?\s*$/;

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));

/** Every cell of every row is drawn: a row longer than its headings widens the table. */
function Table({ lines }: { lines: readonly string[] }) {
  const [head = [], , ...rows] = lines.map(cells);
  const width = Math.max(head.length, ...rows.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, i) => i);
  return (
    // A scrolling region has to take focus to be read by keyboard.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls
    <div className="doc-table" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {columns.map((i) => (
              <th key={i}>{inline(head[i] ?? "")}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the rows of a fixed string
            <tr key={n}>
              {columns.map((i) => (
                <td key={i}>{inline(row[i] ?? "")}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const BLOCK = (line: string) =>
  HEADING.test(line) || FENCE.test(line) || LIST.test(line) || /^\s*[|>]/.test(line);

export function Markdown({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const out: ReactNode[] = [];
  let i = 0;
  const take = (test: (line: string) => boolean) => {
    const taken: string[] = [];
    while (i < lines.length && test(lines[i] ?? "")) taken.push(lines[i++] ?? "");
    return taken;
  };
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const key = i;
    const heading = HEADING.exec(line);
    if (!line.trim()) {
      i++;
    } else if (heading) {
      i++;
      // The file's name is the h2 above, so its headings start a level down.
      const Tag = `h${Math.min((heading[1]?.length ?? 1) + 2, 6)}` as "h3";
      out.push(<Tag key={key}>{inline(heading[2] ?? "")}</Tag>);
    } else if (FENCE.test(line)) {
      i++;
      const after = (l: string) => l.replace(FENCE, "").trim();
      const code = take((l) => !FENCE.test(l));
      const closing = lines[i++];
      // What stands on a fence line is shown too: the word after the opening one, any after the last.
      const opening = after(line);
      out.push(<pre key={key}>{(opening ? [opening, ...code] : code).join("\n")}</pre>);
      if (closing && after(closing)) out.push(<p key={`${key}+`}>{inline(after(closing))}</p>);
    } else if (/^\s*\|/.test(line)) {
      const rows = take((l) => /^\s*\|/.test(l));
      out.push(
        RULE.test(rows[1] ?? "") ? (
          <Table key={key} lines={rows} />
        ) : (
          <pre key={key}>{rows.join("\n")}</pre>
        ),
      );
    } else if (/^\s*>/.test(line)) {
      const quote = take((l) => /^\s*>/.test(l)).map((l) => l.replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={key}>{inline(quote.join("\n"))}</blockquote>);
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
              <span>{inline(item.text)}</span>
            </li>
          ))}
        </ul>,
      );
    } else {
      i++;
      const paragraph = [line, ...take((l) => l.trim() !== "" && !BLOCK(l))];
      out.push(<p key={key}>{inline(paragraph.join("\n"))}</p>);
    }
  }
  return <div className="prose">{out}</div>;
}
