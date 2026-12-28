/** The two or three films it could be, side by side, each under the things of the table it grew from. */
import type { FormatId, SheetAnswer } from "@framevise/spec";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { pickId, useNumberKeys } from "../../../shared/review/number-keys.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { type Files, fileOf } from "../files.ts";
import { Unsure } from "../Side.tsx";
import { Sight } from "../Stage.tsx";
import { Letters, Look } from "./Look.tsx";
import { fontOf, GROUPS, looksOf, type Thing } from "./things.ts";

/** What a thing is high above its film, where there is room and where not, and the line between. */
const GREW = [104, 60] as const;
const LINE = 40;
const GAP = 24;
/** The name of a film and what is said of it. */
const SAID = 124;
/** How high the words under a film of `w` stand, by how many letters go on a line. */
const saidOf = ({ title, line = "", weak }: SheetAnswer, w: number) =>
  14 +
  Math.ceil((title.length * 10.5) / w) * 25 +
  (line ? 4 + Math.ceil((line.length * 7.8) / w) * 21 : 0) +
  (weak ? 4 + Math.ceil(((weak.length + 10) * 7.8) / w) * 21 : 0);
/** The least that its words need beside a film. */
const WORDS = 260;
/** Below this the window shows one film beside nothing. */
const NARROW = 600;

export function Directions(props: {
  answers: readonly SheetAnswer[];
  things: readonly Thing[];
  files: Files;
  source: Source;
  sample: string;
  format: FormatId | undefined;
  picked: string | undefined;
  onPick?: ((id: string) => void) | undefined;
  onOpen(id: string): void;
}) {
  const { answers, things, files, source, picked, onPick } = props;
  const list = useRef<HTMLUListElement>(null);
  const room = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const at = room.current;
    if (!at) return;
    const look = () => setSize({ w: at.clientWidth, h: at.clientHeight });
    look();
    const watch = new ResizeObserver(look);
    watch.observe(at);
    return () => watch.disconnect();
  }, []);
  useNumberKeys(
    list,
    answers.map(({ id }) => id),
    onPick,
  );
  const from = (one: SheetAnswer) =>
    (one.from ?? []).flatMap((id) => things.find((thing) => thing.id === id && !thing.gone) ?? []);
  const grown = answers.some((one) => from(one).length > 0);
  const [w = 16, h = 9] = (props.format ?? "16x9").split("x").map(Number);
  const n = answers.length;
  // One under the other where there is no room beside.
  const narrow = size.w < NARROW;
  const pictures = answers.some(({ file }) => file);
  // Every film whole and in one look: over the bar, and with its words.
  const [across, down] = [size.w - 56, size.h - 96 - 28];
  const wide = narrow ? Math.min(across, 560) : (across - GAP * (n - 1)) / n;
  // A narrower film has more lines under it: looked at twice, that is near enough. It keeps half.
  const under = (grew: number) => {
    const free = down - (grown ? grew + LINE : 0);
    const by = (said: number) => Math.max(free - said, free / 2, 150) * (w / h);
    const once = by(SAID);
    return by(Math.max(SAID, ...answers.map((one) => saidOf(one, Math.min(wide, once)))));
  };
  const [roomy, tight] = GREW;
  // What it grew from is large only where that takes nothing from the films.
  const grew = narrow || under(roomy) >= wide ? roomy : tight;
  const beside = Math.max(180, narrow ? wide : Math.min(wide, under(grew)));
  // Wide films are larger one under the other, with their words at the side.
  const row = ((down - GAP * (n - 1)) / n) * (w / h);
  const rows = pictures && !narrow && row > beside && across - row - GAP >= WORDS;
  const each = rows ? row : beside;
  const thumbs = rows
    ? Math.min(tight, ...answers.map((one) => highOf(from(one), across - each - 2 * GAP, tight)))
    : Math.min(grew, ...answers.map((one) => highOf(from(one), each, grew)));
  return (
    <section ref={room} className="sight ways-room" aria-label="The films it could be">
      <ul
        ref={list}
        className="films-to-be"
        data-rows={rows ? "" : undefined}
        style={{ "--each": `${each}px`, "--shape": w / h } as CSSProperties}
      >
        {answers.map((one, i) => {
          const { id, title, line, file, suggested, weak } = one;
          const there = file !== undefined && files.media.some(({ path }) => path === file);
          const mine = picked === id;
          return (
            <li key={id} data-picked={mine ? "" : undefined}>
              {grown && (
                <Grew
                  {...props}
                  {...{ rows, from: from(one), w: each, high: thumbs }}
                  room={rows ? thumbs : grew}
                />
              )}
              <button
                type="button"
                id={pickId(id)}
                className="bare to-be"
                aria-pressed={mine}
                aria-keyshortcuts={String(i + 1)}
                disabled={!onPick}
                onClick={() => onPick?.(id)}
              >
                {pictures && (
                  <span className="to-be-picture">
                    {there ? (
                      <Sight
                        file={fileOf(files, file)}
                        url={source.client.mediaUrl(source.film, file, source.revision)}
                      />
                    ) : (
                      <span>The sketch comes here</span>
                    )}
                    {suggested && <em>The Director would take this</em>}
                    {mine && <Icon name="done" />}
                  </span>
                )}
                <strong dir="auto">{title}</strong>
                {!pictures && suggested && <em>The Director would take this</em>}
                <span className="to-be-line" dir="auto">
                  {line}
                </span>
                <Unsure of={weak} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Between two things that one film grew from. */
const BESIDE = 8;
const ratioOf = (thing: Thing) => {
  const { w, h } = looksOf(thing)[0] ?? {};
  return w && h ? Math.min(Math.max(w / h, 0.6), 1.8) : 1.2;
};
/** How high they are when they fill `w` side by side. */
const highOf = (from: readonly Thing[], w: number, most: number) =>
  from.length === 0
    ? most
    : (w - BESIDE * (from.length - 1)) / from.reduce((sum, one) => sum + ratioOf(one), 0);

/** What he liked, and the lines from it to the film that came of it. */
function Grew(props: {
  from: readonly Thing[];
  w: number;
  high: number;
  /** What there is for them above the film. */
  room: number;
  /** They stand beside the film, on the line that leads to it. */
  rows: boolean;
  source: Source;
  sample: string;
  onOpen(id: string): void;
}) {
  const { from, w, high, room, rows, source, sample, onOpen } = props;
  let x = rows ? GAP : 0;
  const places = from.map((thing) => {
    const place = { x, w: ratioOf(thing) * high };
    x += place.w + BESIDE;
    return place;
  });
  const end = w / 2;
  return (
    <div className="grew" style={{ height: rows ? high : room + LINE }}>
      {rows && from.length > 0 && <span className="grew-line" style={{ width: x - BESIDE }} />}
      {from.map((thing, i) => {
        const [look] = looksOf(thing);
        const font = fontOf(thing);
        const place = places[i] ?? { x: 0, w: 0 };
        return (
          <button
            key={thing.id}
            type="button"
            aria-label={`Because of ${thing.title}`}
            title={thing.title}
            data-like={thing.mark === "like" ? "" : undefined}
            style={{ left: place.x, top: room - high, width: place.w, height: high }}
            onClick={() => onOpen(thing.id)}
          >
            {look ? (
              <Look file={look} version={thing.version} source={source} w={place.w} />
            ) : font ? (
              <Letters {...{ thing, source, sample }} file={font} />
            ) : (
              <span className="grew-words">
                <Icon name={GROUPS.find(([id]) => id === thing.kind)?.[2] ?? "star"} />
                <span dir="auto">{thing.title}</span>
              </span>
            )}
          </button>
        );
      })}
      {!rows && (
        <svg width={w} height={LINE} aria-hidden="true">
          {places.map((place) => {
            const start = place.x + place.w / 2;
            return (
              <path
                key={place.x}
                d={`M${start} 0C${start} ${LINE * 0.6} ${end} ${LINE * 0.3} ${end} ${LINE}`}
              />
            );
          })}
        </svg>
      )}
    </div>
  );
}
