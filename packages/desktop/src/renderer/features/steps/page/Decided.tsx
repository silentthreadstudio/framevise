/**
 * What the film is made with, once he said yes and looks back: its length and shape in one line and
 * what he changed himself. The Director's other settings stand behind a press.
 */
import { rowKind, type Sheet, type SheetRow, withShape } from "@framevise/spec";
import { useState } from "react";
import { Icon } from "../../../shared/ui/index.ts";

/** A value among others in one line: what it adds after a dash or in brackets is left out. */
function inLine(kind: string | undefined, value: string): string {
  const short = value.split(/\s+[—–]\s+|\s+\(/)[0] ?? value;
  return kind === "shape" ? short.toLowerCase() : short;
}

export function Decided(props: {
  sheet: Sheet;
  /** What a row was before his answer or the round that changed it. */
  before(row: SheetRow): { from: string; to: string } | undefined;
}) {
  const [all, setAll] = useState(false);
  const { rows = [] } = withShape({ ...props.sheet, rows: [...(props.sheet.rows ?? [])] });
  const said = rows.map((row) => {
    const own = props.before(row);
    return { ...{ row, own, kind: rowKind(row) }, now: own?.to ?? row.value };
  });
  const short = ["length", "shape"].flatMap((kind) => said.filter((one) => one.kind === kind));
  const line = short.map(({ kind, now }) => inLine(kind, now)).join(", ");
  const rest = said.filter((one) => !short.includes(one));
  const seen = all ? rest : rest.filter(({ own }) => own);
  const hidden = rest.length - rest.filter(({ own }) => own).length;
  if (said.length === 0) return null;
  return (
    <section className="decided" aria-label="What was decided">
      {line && (
        <p className="decided-line" dir="auto">
          {line}
        </p>
      )}
      {seen.length > 0 && (
        <dl id="decided">
          {seen.map(({ row, now }) => (
            <div key={row.name}>
              <dt dir="auto">{row.name}</dt>
              <dd dir="auto">{now}</dd>
            </div>
          ))}
        </dl>
      )}
      {hidden > 0 && (
        <button
          type="button"
          className="bare decided-all"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Fewer settings" : `All ${said.length} settings`}
          <Icon name={all ? "up" : "down"} />
        </button>
      )}
    </section>
  );
}
