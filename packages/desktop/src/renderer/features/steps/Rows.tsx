/**
 * What the film is made with, a row for each thing: its name, what it is now, and what can be heard
 * of it. A press opens the row in its place, one at a time, and a press on another value takes it.
 * To play one takes nothing.
 */
import {
  type FormatId,
  type RowValue,
  rowKind,
  rowValues,
  type Sheet,
  type SheetRow,
  type StepId,
  shapeOf,
  withShape,
} from "@framevise/spec";
import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Mark, type Update, writeMark } from "../../shared/review/draft.ts";
import { Icon } from "../../shared/ui/index.ts";
import { struck } from "./model.ts";
import { PlayKey } from "./PlayKey.tsx";
import type { Pen } from "./use-pen.ts";

export const changeKey = (row: number) => `change-${row}`;

/** A shape by its numbers too: a word alone does not say how tall it is. */
const SHAPES: Record<FormatId, string> = {
  "16x9": "16:9, wide",
  "9x16": "9:16, tall",
  "1x1": "1:1, square",
  "4x5": "4:5, a little taller than square",
};

export function Rows(props: {
  step: StepId;
  sheet: Sheet;
  /** The number of one that the page shows in another way. */
  hide?: number | undefined;
  /** What was made of a value's sound; none until it is there. */
  heard(path: string): string | undefined;
  /** What a row was before the answer or the round that changed it. */
  before(row: SheetRow): { from: string; to: string } | undefined;
  pen: Pen;
  /** Absent once the step is answered. */
  update?: Update | undefined;
}) {
  const { step, heard, before, pen, update, hide } = props;
  const [open, setOpen] = useState<number>();
  // One that was shown before the engine named the shape has it as the Director wrote it.
  const sheet = withShape({ ...props.sheet, rows: [...(props.sheet.rows ?? [])] });
  const rows = (sheet.rows ?? [])
    .map((row, i) => ({ row, at: i + 1 }))
    .filter(({ at }) => at !== hide);
  if (rows.length === 0) return null;
  return (
    <section className="settings" aria-label="What the film is made with">
      {update && <p>Press one to change it</p>}
      <ul>
        {rows.map(({ row, at }) => {
          const mark = update && pen.marks.find(({ key }) => key === changeKey(at));
          return (
            <Row
              key={at}
              {...{ sheet, row, heard }}
              was={mark ? { from: row.value, to: mark.text } : before(row)}
              mine={mark !== undefined}
              open={open === at && update !== undefined}
              onOpen={update && ((on) => setOpen(on ? at : undefined))}
              onTake={(value) => {
                const next: Mark = {
                  ...{ key: changeKey(at), at: { step, row: at }, on: row.name, was: row.value },
                  text: value === row.value ? "" : value,
                };
                update?.((d) => writeMark(d, next));
              }}
              onOther={pen.write && (() => pen.write?.({ at: { step, row: at }, on: row.name }))}
            />
          );
        })}
      </ul>
    </section>
  );
}

function Row(props: {
  sheet: Sheet;
  row: SheetRow;
  was: { from: string; to: string } | undefined;
  /** He changed it, and it is not sent yet. */
  mine: boolean;
  open: boolean;
  heard(path: string): string | undefined;
  onOpen: ((open: boolean) => void) | undefined;
  onTake(value: string): void;
  onOther: (() => void) | undefined;
}) {
  const { sheet, row, was, mine, open, heard, onOpen, onTake, onOther } = props;
  const { name, value } = row;
  const id = useId();
  const box = useRef<HTMLLIElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const now = was?.to ?? value;
  const values = rowValues(sheet, row);
  const says = (text: string) => {
    const shape = rowKind(row) === "shape" ? shapeOf(sheet, row, text) : undefined;
    return shape ? SHAPES[shape] : text;
  };
  const file = values.find((one) => one.value === now)?.file;
  const url = file && heard(file);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>(".option-key") ?? [])];
  const shut = () => {
    onOpen?.(false);
    button.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!open) return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>(".option-key") ?? [])];
    (all.find((one) => one.ariaChecked === "true") ?? all[0])?.focus({ preventScroll: true });
    // All of it stays in view, also when the box below grows by what he took.
    const row = box.current;
    const words = row?.closest(".page-words");
    const show = () => row?.scrollIntoView({ block: "nearest" });
    show();
    const watch = new ResizeObserver(show);
    if (words) watch.observe(words);
    return () => watch.disconnect();
  }, [open]);
  const steer = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return shut();
    }
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const all = items();
    const at = all.findIndex((one) => one.parentElement?.contains(document.activeElement));
    all[at < 0 ? 0 : (at + by + all.length) % all.length]?.focus();
  };
  const shown = (
    <>
      <span className="setting-name" dir="auto">
        {name}
      </span>
      <span className="setting-value" dir="auto">
        {was && (
          <>
            <s>
              <span className="sr-only">not </span>
              {struck(says(was.from), says(now))}
            </s>{" "}
          </>
        )}
        <b>{says(now)}</b>
      </span>
    </>
  );
  return (
    <li
      ref={box}
      className="setting"
      data-open={open ? "" : undefined}
      data-mine={mine ? "" : undefined}
      onKeyDown={steer}
    >
      <div className="setting-head">
        {onOpen ? (
          <button
            ref={button}
            type="button"
            className="bare setting-key"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-label={`${name}: ${says(now)}${was ? `, not ${says(was.from)}` : ""}. Change it`}
            onClick={() => (open ? shut() : onOpen(true))}
          >
            {shown}
          </button>
        ) : (
          <div className="setting-key">{shown}</div>
        )}
        {/* Opened, each value has its own. */}
        {url && !open && <PlayKey key={url} url={url} name={`${name}: ${says(now)}`} />}
        {onOpen && <Icon name={open ? "up" : "down"} />}
      </div>
      {open && (
        <div id={id} className="options" role="radiogroup" aria-label={name}>
          {values.map((one) => (
            <Option
              key={one.value}
              {...{ one, name }}
              says={says(one.value)}
              url={one.file && heard(one.file)}
              now={one.value === now}
              onTake={() => {
                onTake(one.value);
                shut();
              }}
            />
          ))}
          {onOther && (
            <div className="option">
              <button
                type="button"
                className="bare option-key"
                onClick={() => {
                  onOpen?.(false);
                  onOther();
                }}
              >
                <Icon name="pencil" />
                Something else
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function Option(props: {
  one: RowValue;
  says: string;
  name: string;
  url: string | undefined;
  now: boolean;
  onTake(): void;
}) {
  const { one, says, name, url, now, onTake } = props;
  /** How much of it was heard, while it plays. */
  const [heard, setHeard] = useState<number>();
  return (
    <div className="option" data-now={now ? "" : undefined}>
      {/* biome-ignore lint/a11y/useSemanticElements: its own play button stands beside it */}
      <button
        type="button"
        role="radio"
        aria-checked={now}
        className="bare option-key"
        dir="auto"
        onClick={onTake}
      >
        <span className="option-dot" />
        <span className="option-words">
          {says}
          {one.line && <small>{one.line}</small>}
          {heard !== undefined && (
            <span className="option-heard" style={{ "--heard": heard } as CSSProperties} />
          )}
        </span>
      </button>
      {url && <PlayKey url={url} name={`${name}: ${says}`} onHeard={setHeard} />}
    </div>
  );
}
