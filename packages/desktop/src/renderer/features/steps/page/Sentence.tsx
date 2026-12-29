/**
 * What the film is made with, said as one sentence. Each underlined word opens what it could be
 * instead, and a press takes it; taking the first one again undoes it. A row the sentence has no
 * words for follows it, a line of its own.
 */
import {
  rowKind,
  rowValues,
  type Sheet,
  type SheetRow,
  type StepId,
  withShape,
} from "@framevise/spec";
import { Fragment, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { type Mark, type Update, writeMark } from "../../../shared/review/draft.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { PlayKey } from "../PlayKey.tsx";
import { changeKey } from "../Rows.tsx";
import type { Pen } from "../use-pen.ts";

/** The order in which a sentence says them. */
const SAID = ["length", "shape", "voice", "sound", "language"] as const;

const lower = (text: string) =>
  /^\p{Lu}\p{Ll}|^\p{Lu}\s/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

/** A row of no kind the sentence knows: folded in as it reads, or under its name. */
export function folded(name: string, value: string): { lead: string; word: string } {
  const { word } = phrase(undefined, value);
  return /^(as|with|without|in|on|like|from|for|no)\b/i.test(word)
    ? { lead: "", word: lower(word) }
    : { lead: `${name.toLowerCase()}: `, word: lower(word) };
}

/** Its last word and the comma after it are never parted by a line's end. */
function Tailed({ text, tail }: { text: string; tail: string }) {
  const at = text.lastIndexOf(" ") + 1;
  return (
    <>
      {text.slice(0, at)}
      <span className="word-last">
        {text.slice(at)}
        {tail && <span className="word-tail">{tail}</span>}
      </span>
    </>
  );
}

/** The words before a value, and the value as the sentence has it. */
export function phrase(kind: string | undefined, value: string): { lead: string; word: string } {
  const short = value.split(/\s+[—–]\s+|\s+\(/)[0] ?? value;
  switch (kind) {
    case "shape":
      return { lead: "", word: lower(short) };
    case "voice":
      if (/^no(ne)?\b/i.test(short)) return { lead: "with ", word: "no voice" };
      return { lead: "with ", word: lower(short) };
    case "sound":
      return { lead: "with ", word: short };
    case "language":
      return { lead: "in ", word: short };
    default:
      return { lead: "", word: short };
  }
}

export function Sentence(props: {
  step: StepId;
  sheet: Sheet;
  /** Every row is part of the one sentence: where height is what a page is short of. */
  fold?: boolean | undefined;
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
  const { step, heard, before, pen, update, hide, fold } = props;
  // One that was shown before the engine named the shape has it as the Director wrote it.
  const sheet = withShape({ ...props.sheet, rows: [...(props.sheet.rows ?? [])] });
  const rows = (sheet.rows ?? [])
    .map((row, i) => ({ row, at: i + 1, kind: rowKind(row) }))
    .filter(({ at }) => at !== hide);
  if (rows.length === 0) return null;
  const order = (kind: string | undefined) => SAID.indexOf(kind as (typeof SAID)[number]);
  const said = rows.filter(({ kind }) => order(kind) >= 0);
  said.sort((a, b) => order(a.kind) - order(b.kind));
  const rest = rows.filter(({ kind }) => order(kind) < 0);
  if (fold) said.push(...rest.splice(0));
  const say = (kind: string | undefined, name: string, value: string) =>
    fold && order(kind) < 0 ? folded(name, value) : phrase(kind, value);

  const word = ({ row, at, kind }: (typeof rows)[number], first: boolean, tail = "") => {
    const mark = update && pen.marks.find(({ key }) => key === changeKey(at));
    const was = mark ? { from: row.value, to: mark.text } : before(row);
    const now = was?.to ?? row.value;
    const { lead, word } = say(kind, row.name, now);
    const up = (text: string) => (first ? text.charAt(0).toUpperCase() + text.slice(1) : text);
    return (
      <>
        {lead ? up(lead) : ""}
        {was && (
          <>
            <s>
              <span className="sr-only">not </span>
              {say(kind, row.name, was.from).word}
            </s>{" "}
          </>
        )}
        {update ? (
          <Word
            name={row.name}
            said={lead ? word : up(word)}
            tail={tail}
            now={now}
            values={rowValues(sheet, row)}
            heard={heard}
            onTake={(value) => {
              const next: Mark = {
                ...{ key: changeKey(at), at: { step, row: at }, on: row.name, was: row.value },
                text: value === row.value ? "" : value,
              };
              update((d) => writeMark(d, next));
            }}
            onOther={pen.write && (() => pen.write?.({ at: { step, row: at }, on: row.name }))}
          />
        ) : (
          <b dir="auto">
            {lead ? word : up(word)}
            {tail}
          </b>
        )}
      </>
    );
  };

  return (
    <div className="sentence">
      {said.length > 0 && (
        <p>
          {said.map((one, i) => (
            <Fragment key={one.at}>
              {i > 0 && " "}
              {word(one, i === 0, i < said.length - 1 ? "," : ".")}
            </Fragment>
          ))}
        </p>
      )}
      {rest.map((one) => (
        <p key={one.at} className="sentence-own">
          {one.row.name}: {word(one, false)}
        </p>
      ))}
    </div>
  );
}

function Word(props: {
  name: string;
  said: string;
  /** The comma or the full stop after it. */
  tail: string;
  now: string;
  values: readonly { value: string; file?: string | undefined }[];
  heard(path: string): string | undefined;
  onTake(value: string): void;
  onOther: (() => void) | undefined;
}) {
  const { name, said, tail, now, values, heard, onTake, onOther } = props;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
  const shut = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read when it opens
  useEffect(() => {
    if (!open) return;
    const all = items();
    (all.find((one) => one.ariaChecked === "true") ?? all[0])?.focus();
    const press = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    addEventListener("pointerdown", press);
    return () => removeEventListener("pointerdown", press);
  }, [open]);
  const steer = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return shut();
    }
    if (event.key === "Tab") return setOpen(false);
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + by + all.length) % all.length]?.focus();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows of the menu in it
    <span className="word" ref={box} onKeyDown={steer}>
      <button
        ref={button}
        type="button"
        className="bare word-key"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${name}: ${now}. Change it`}
        dir="auto"
        onClick={() => setOpen(!open)}
      >
        <Tailed text={said} tail={tail} />
      </button>
      {open && (
        <span className="float word-menu" role="menu" aria-label={name}>
          {values.map((one) => {
            const url = one.file && heard(one.file);
            return (
              <span key={one.value} className="word-row">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={one.value === now}
                  className="bare menu-item"
                  dir="auto"
                  onClick={() => {
                    onTake(one.value);
                    shut();
                  }}
                >
                  <span className="word-tick">{one.value === now && <Icon name="done" />}</span>
                  {one.value}
                </button>
                {url && <PlayKey url={url} name={`${name}: ${one.value}`} />}
              </span>
            );
          })}
          {onOther && (
            <button
              type="button"
              role="menuitem"
              className="bare menu-item"
              onClick={() => {
                setOpen(false);
                onOther();
              }}
            >
              <span className="word-tick">
                <Icon name="pencil" />
              </span>
              Something else
            </button>
          )}
        </span>
      )}
    </span>
  );
}
