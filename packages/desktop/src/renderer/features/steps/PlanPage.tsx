/**
 * The film plan as one sheet: a row for each thing that happens, with room for a note, and under it
 * the rest of the page as written. In a small window each row is a card.
 */
import type { StepId } from "@framevise/spec";
import type { CSSProperties } from "react";
import { type Read, TextBody } from "../../shared/review/Files.tsx";
import { type FirstTable, Line, Markdown } from "../../shared/review/Markdown.tsx";
import { Paper } from "../../shared/ui/index.ts";
import { placeOf } from "./model.ts";
import { noteId, Pencil, type Pens } from "./Pencil.tsx";

export function PlanPage(props: {
  step: StepId;
  path: string;
  read: Read;
  table: FirstTable | undefined;
  pens: Pens;
}) {
  const { step, path, read, table, pens } = props;
  if (!table || table.head.length < 3) {
    return (
      <Paper>
        <TextBody path={path} read={read} />
      </Paper>
    );
  }
  const { head, rows } = table;
  const rest = `${table.before}\n\n${table.after}`.trim();
  const write = (row: number) => {
    // A press on the row takes up the pencil; words being marked to copy do not.
    if (!pens.write || !window.getSelection()?.isCollapsed) return;
    const at = document.getElementById(noteId({ step, row }));
    if (at instanceof HTMLTextAreaElement) at.focus();
    else at?.click();
  };
  return (
    <Paper>
      <div className="plan" style={{ "--more": head.length - 3 } as CSSProperties}>
        <p className="plan-head" aria-hidden="true">
          {head.map((name, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the columns of a fixed string
            <span key={i}>{name}</span>
          ))}
        </p>
        <ol>
          {rows.map((cells, i) => {
            const row = i + 1;
            const on = placeOf({ step, row }, { say: "" }, rows) ?? "";
            const [when = "", name = "", ...more] = cells;
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the row's Note button does the same
              <li
                key={row}
                id={`row-${row}`}
                className="plan-row"
                data-open={pens.write ? "" : undefined}
                onClick={(event) => {
                  if (!(event.target as HTMLElement).closest("button, textarea, a")) write(row);
                }}
              >
                <p className="plan-when">
                  <Line text={when} />
                </p>
                <h2 dir="auto">
                  <Line text={name} />
                </h2>
                {more.map((cell, n) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the cells of a fixed string
                  <div key={n} className="plan-cell">
                    <span className="plan-label">{head[n + 2]?.split(",")[0]}</span>
                    <p dir="auto">
                      <Line text={cell} />
                    </p>
                  </div>
                ))}
                <div className="plan-note">
                  <Pencil at={{ step, row }} on={on} pens={pens} />
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      {rest && (
        <div className="plan-rest">
          <Markdown text={rest} rich />
        </div>
      )}
    </Paper>
  );
}
