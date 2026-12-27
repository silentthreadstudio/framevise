/**
 * The film plan as one sheet: a row for each thing that happens, with room for a note, and under it
 * the rest of the page as written. In a small window each row is a card.
 */
import type { Note, StepId } from "@framevise/spec";
import type { CSSProperties } from "react";
import { type Read, TextBody } from "../../shared/review/Files.tsx";
import { type FirstTable, Line, Markdown } from "../../shared/review/Markdown.tsx";
import { Paper } from "../../shared/ui/index.ts";
import { placeOf } from "./model.ts";
import { Notes, Pencil } from "./Pencil.tsx";
import type { Pen } from "./use-pen.ts";

export function PlanPage(props: {
  step: StepId;
  path: string;
  read: Read;
  table: FirstTable | undefined;
  pen: Pen;
  sent: readonly Note[];
}) {
  const { step, path, read, table, pen, sent } = props;
  if (!table || table.head.length < 3) {
    return (
      <Paper>
        <TextBody path={path} read={read} />
      </Paper>
    );
  }
  const { head, rows } = table;
  const rest = `${table.before}\n\n${table.after}`.trim();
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
                data-open={pen.write ? "" : undefined}
                data-now={pen.open?.at.step === step && pen.open.at.row === row ? "" : undefined}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("button, a")) return;
                  // Words being marked to copy are no press on the row.
                  if (window.getSelection()?.isCollapsed) pen.write?.({ at: { step, row }, on });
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
                  <Pencil at={{ step, row }} on={on} pen={pen} />
                </div>
                <div className="plan-notes">
                  <Notes at={{ step, row }} pen={pen} sent={sent} />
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
