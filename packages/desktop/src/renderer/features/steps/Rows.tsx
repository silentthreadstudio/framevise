/**
 * What the film is made with, a row for each thing. "Change" opens a row in its place: a press on a
 * value takes it, and nothing has to be typed. One row is open at a time.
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
import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { type About, type Mark, type Update, writeMark } from "../../shared/review/draft.ts";
import { Icon } from "../../shared/ui/index.ts";
import { struck } from "./model.ts";
import { PlayKey } from "./PlayKey.tsx";
import type { Pen } from "./use-pen.ts";

const SHAPES = { "16x9": "wide", "9x16": "tall", "1x1": "square", "4x5": "upright" } as const;
const SIGNS = {
  length: "length",
  voice: "voice",
  sound: "waves",
  language: "language",
} as const;

/** What a name of its own is about; one that says none of it has the sign of a thing to set. */
const NAMED: readonly (readonly [RegExp, keyof typeof SIGNS | "letter" | "picture"])[] = [
  [/\b(?:words?|text|titles?|letters?|fonts?|captions?|subtitles?)\b/i, "letter"],
  [/\b(?:song|music|noises?)\b/i, "sound"],
  [/\b(?:speaker|narrator)\b/i, "voice"],
  [/\b(?:looks?|style|colou?rs?|light)\b/i, "picture"],
];

/** The widest a line of a name may be, in letters. */
const NAME_MAX = 14;
/** How many letters a line needs so that every name stands on one or two. */
export function nameWidth(names: readonly string[]): number {
  const needs = names.map((name) => {
    const words = name.split(/\s+/);
    const cuts = words.map((_, i) =>
      Math.max(words.slice(0, i).join(" ").length, words.slice(i).join(" ").length),
    );
    return Math.min(...cuts);
  });
  return Math.min(NAME_MAX, Math.max(0, ...needs));
}

export const changeKey = (row: number) => `change-${row}`;

export function Rows(props: {
  step: StepId;
  sheet: Sheet;
  rows: readonly SheetRow[];
  /** The number of one that the page shows in another way. */
  hide?: number | undefined;
  /** What was made of a value's sound; none until it is there. */
  heard(path: string): string | undefined;
  /** What a row was before the answer or the round that changed it. */
  before(row: SheetRow): { from: string; to: string } | undefined;
  pen: Pen;
  /** Absent once the step is answered. */
  update?: Update | undefined;
  open: number | undefined;
  onOpen(row: number | undefined): void;
  /** Where the row is of one moment, and not of the film: what it is now, and where a press goes. */
  own?:
    | { now: string | undefined; take(value: string): void; about: About | undefined }
    | undefined;
}) {
  const { step, own } = props;
  // One that was shown before the engine named the shape has it as the Director wrote it.
  const sheet = withShape({ ...props.sheet, rows: [...props.rows] });
  const { rows = [] } = sheet;
  const { heard, before, pen, update, open, onOpen } = props;
  const list = useRef<HTMLUListElement>(null);
  const shut = useRef(() => {});
  shut.current = () => {
    const was = open;
    onOpen(undefined);
    // The keyboard goes on where the row is.
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`#row-${was} .trait-key`)?.focus(),
    );
  };
  useEffect(() => {
    if (open === undefined) return;
    list.current?.querySelector(`#row-${open}`)?.scrollIntoView({ block: "nearest" });
    // After the press, not while the mouse is down: the rows under this one move up.
    const press = (event: MouseEvent) => {
      if (!(event.target as Element).closest(".trait[data-open], .trait-key")) onOpen(undefined);
    };
    addEventListener("click", press);
    return () => removeEventListener("click", press);
  }, [open, onOpen]);

  const take = (row: number, { name, value: was }: SheetRow, value: string) => {
    if (own) return own.take(value);
    const mark: Mark = {
      ...{ key: changeKey(row), at: { step, row }, on: name, was },
      text: value === was ? "" : value,
    };
    update?.((draft) => writeMark(draft, mark));
  };
  return (
    <ul
      ref={list}
      className="traits"
      style={
        {
          "--name": `${nameWidth(rows.flatMap(({ name }, i) => (i + 1 === props.hide ? [] : [name])))}ch`,
        } as CSSProperties
      }
    >
      {rows.map((row, i) => {
        const at = i + 1;
        if (at === props.hide) return null;
        const { name, value, file } = row;
        const mark = own ? undefined : update && pen.marks.find(({ key }) => key === changeKey(at));
        const mine = own?.now ?? mark?.text;
        const was = mine === undefined ? before(row) : { from: value, to: mine };
        const all = rowValues(sheet, row);
        const values = own
          ? all.toSorted((a, b) => Number.parseFloat(a.value) - Number.parseFloat(b.value))
          : all;
        const now = was?.to ?? value;
        const isOpen = open === at && update !== undefined;
        const sound = values.find((one) => one.value === now)?.file ?? (now === value ? file : "");
        const url = sound ? heard(sound) : undefined;
        const says = `${name}, ${now}${was ? `, not ${was.from}` : ""}`;
        return (
          <li
            key={name}
            id={`row-${at}`}
            className="trait"
            data-open={isOpen ? "" : undefined}
            data-changed={was && !isOpen ? "" : undefined}
            data-written={!own && pen.open?.at.row === at ? "" : undefined}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key !== "Escape" || !isOpen) return;
              event.stopPropagation();
              shut.current();
            }}
          >
            <div className="trait-head">
              <Icon name={sign(row, shapeOf(sheet, row, now) ?? sheet.format)} />
              <span className="trait-name" dir="auto" title={name}>
                <span>{name}</span>
              </span>
              <span className="trait-value">
                {url && <PlayKey key={url} url={url} name={`${name}: ${now}`} />}
                <span dir="auto">
                  {was && !isOpen && (
                    <>
                      <s>
                        <span className="sr-only">not </span>
                        {struck(was.from, was.to)}
                      </s>{" "}
                    </>
                  )}
                  <b>{now}</b>
                </span>
              </span>
              {update && (
                <button
                  type="button"
                  className="bare trait-key"
                  aria-expanded={isOpen}
                  aria-label={`${isOpen ? "Close" : "Change"} ${says}`}
                  onClick={() => (isOpen ? shut.current() : onOpen(at))}
                >
                  {mine === undefined || isOpen ? (isOpen ? "Close" : "Change") : null}
                </button>
              )}
              {update && mine !== undefined && !isOpen && (
                <button
                  type="button"
                  className="bare trait-undo"
                  aria-label={`Undo: ${name} is ${value} again`}
                  onClick={() => {
                    take(at, row, value);
                    list.current?.querySelector<HTMLElement>(`#row-${at} .trait-key`)?.focus();
                  }}
                >
                  Undo
                </button>
              )}
            </div>
            {isOpen && (
              // biome-ignore lint/a11y/useSemanticElements: a fieldset takes no grid
              <div className="trait-values" role="group" aria-label={`${name}: pick one`}>
                {values.map((one) => (
                  <Value
                    key={one.value}
                    one={one}
                    url={one.file && heard(one.file)}
                    name={name}
                    now={one.value === now}
                    onTake={() => {
                      take(at, row, one.value);
                      shut.current();
                    }}
                  />
                ))}
                {pen.write && (!own || own.about) && (
                  <button
                    type="button"
                    className="value"
                    data-else=""
                    onClick={() => {
                      onOpen(undefined);
                      pen.write?.(own?.about ?? { at: { step, row: at }, on: name });
                    }}
                  >
                    <Icon name="pencil" />
                    Something else
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function sign(row: SheetRow, format: FormatId | undefined) {
  const kind = rowKind(row);
  if (kind === "shape") return format ? SHAPES[format] : "square";
  const named = kind ?? NAMED.find(([is]) => is.test(row.name))?.[1];
  if (named === "letter" || named === "picture") return named;
  return named ? SIGNS[named] : "row";
}

/** The first one takes the keyboard when the row opens: the one that it is now. */
function Value(props: {
  one: RowValue;
  url: string | undefined;
  name: string;
  now: boolean;
  onTake(): void;
}): ReactNode {
  const { one, url, name, now, onTake } = props;
  const button = useRef<HTMLButtonElement>(null);
  const first = useRef(now);
  useEffect(() => {
    if (first.current) button.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="value" data-now={now ? "" : undefined} data-sound={url ? "" : undefined}>
      {url && <PlayKey url={url} name={`${name}: ${one.value}`} wave />}
      {one.format && <Icon name={SHAPES[one.format]} />}
      <button
        ref={button}
        type="button"
        className="bare"
        aria-pressed={now}
        dir="auto"
        onClick={onTake}
      >
        {one.value}
      </button>
      {now && <Icon name="done" />}
    </div>
  );
}
