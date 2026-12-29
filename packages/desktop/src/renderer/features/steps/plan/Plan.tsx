/**
 * The film plan: on the right the whole film as a storyboard, on the left what it is and its songs, or
 * the one part he opened. It is here while the Director still writes it, part by part, and stays as he
 * left it once he answered.
 */
import {
  asPlanned,
  inSeconds,
  lengthOf,
  MOMENTS_MAX,
  type MomentPut,
  momentsNow,
  putMoment,
  type RoomGate,
  rowKind,
  type Sheet,
  type SheetMoment,
  type SheetRow,
  stamp,
  withLength,
} from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import { type About, type Draft, type Update, writeMark } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { Button, Icon, Tag } from "../../../shared/ui/index.ts";
import { Onward, type StepViewProps, Told, ToTheTeam, useHeading } from "../Around.tsx";
import { Ask } from "../Ask.tsx";
import { Asked, ratioOf, SkipToAnswer } from "../Intent.tsx";
import { useLookedBack } from "../LookedBack.tsx";
import { askedFor, spotOf } from "../model.ts";
import { changeKey, Rows } from "../Rows.tsx";
import { Said } from "../Said.tsx";
import { Say } from "../Say.tsx";
import type { Pen } from "../use-pen.ts";
import { YourNotes } from "../YourNotes.tsx";
import { Board, Large } from "./Board.tsx";
import { doubts, headOf, newIn, readOf, type Song, songsOf, span } from "./facts.ts";
import { inPlan, lengthsNear, momentAt, orderOf, reorder, type Tile, tilesOf } from "./order.ts";
import { Songs } from "./Songs.tsx";
import { useSize } from "./use-size.ts";

/** A song of another length than the film, by more seconds than this, does not say where the film is. */
const NEAR = 1;
/** What a new part lasts until he says otherwise. */
const ADDED = 3;
const NONE: SheetMoment[] = [];

/** Whether he used the keyboard last, and not the mouse. */
let byKeys = false;
addEventListener("keydown", () => (byKeys = true), true);
addEventListener("pointerdown", () => (byKeys = false), true);

export function Plan(
  props: StepViewProps & { row: RoomGate | undefined; draft: Draft; update: Update; pen: Pen },
) {
  const { gateId, step, detail, client, online, version, row, draft, pen } = props;
  const { film, work, draft: writing } = detail;
  const shown = row?.submission?.shown;
  const last = shown?.sheet.moments ? shown : undefined;
  const asks = row?.gate.status === "pending" && last !== undefined;
  const decision = row?.gate.status === "decided" ? row.gate.decision : undefined;
  const update = asks ? props.update : undefined;
  const sheet: Sheet = writing
    ? { ...writing, say: writing.say ?? "" }
    : (last?.sheet ?? { say: "" });
  const media = writing?.media ?? last?.media ?? [];
  const round = shown?.round;
  const moments = sheet.moments ?? NONE;
  const order = update
    ? orderOf(draft, moments)
    : (!writing && decision?.moments) || asPlanned(moments);

  /** What it would be if he let go now of the one he moves. */
  const [trial, setTrial] = useState<MomentPut[]>();
  const [chosen, setChosen] = useState<string>();
  const [open, setOpen] = useState<number>();
  const now = useMemo(() => momentsNow(moments, trial ?? order), [moments, trial, order]);
  const length = lengthOf(now);
  const reordered = update
    ? draft.order !== undefined
    : !writing && decision?.moments !== undefined;
  /** The sound is cut to other parts than these. */
  const uncut = reordered || writing?.uncut === true;

  const there = (path: string) => media.find((one) => one.path === path);
  const url = (path: string) => {
    if (!there(path)) return undefined;
    // Drawn again under the same name, it is another picture.
    const at = work?.files.find((one) => one.path === path)?.at;
    return client.mediaUrl(film, path, `${version}.${round ?? 0}.${at ?? 0}`);
  };
  const source: Source = { client, film, revision: version, report: () => {}, loads: new Map() };

  /** The second that his song has reached, where that is a second of the film. */
  const second = useRef<number>(undefined);
  const [lit, setLit] = useState<number>();
  const [sounds, setSounds] = useState(false);
  const tiles = useMemo(() => tilesOf(moments, order), [moments, order]);
  const one = tiles.find(({ key, at }) => key === chosen && at !== undefined);
  const size = media.find(({ path, w }) => w && moments.some(({ file }) => file === path));
  const intent = detail.gates.find(({ gate }) => gate.stage === "intent")?.submission?.shown;
  const ratio = Math.min(
    2.4,
    Math.max(0.5, size?.w && size.h ? size.w / size.h : ratioOf(intent?.sheet.format)),
  );

  const heading = useHeading(round);
  const looked = useLookedBack();
  const about = (tile: Tile | undefined, time?: number): About | undefined =>
    !tile || tile.at === undefined
      ? undefined
      : tile.of === undefined
        ? { at: { step }, on: "the new moment", fresh: Number(tile.key.slice(4)) }
        : {
            at: { step, moment: tile.of },
            on: stamp(time ?? tile.now.at),
            ...(time === undefined ? {} : { time: inPlan(tile.now, time) }),
          };
  const main = useRef<HTMLElement>(null);
  const room = useRef<HTMLElement>(null);
  const space = useSize(room);
  // He just starts to write: on the part that his song has reached, else on the one he looks at.
  pen.chosen.current = () => {
    const key = document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key;
    if (lit !== undefined && (sounds || (!key && !one))) {
      const at = second.current;
      for (const tag of main.current?.querySelectorAll("audio") ?? []) tag.pause();
      return about(
        tiles.find((tile) => tile.at === lit),
        at,
      );
    }
    return about(tiles.find((tile) => tile.key === (chosen ?? key)));
  };
  const choose = (tile: Tile | undefined) => {
    if (!tile) return;
    setChosen(tile.key);
    setOpen(undefined);
    // Words he began are on what he began them about; an empty note goes along.
    if (!pen.open || pen.open.text.trim()) return;
    const on = about(tile);
    if (on) pen.write?.(on);
  };
  const beside = (by: number) =>
    one?.at === undefined ? undefined : tiles.find(({ at }) => at === (one.at ?? 0) + by);
  const whole = () => {
    const key = one?.key;
    setChosen(undefined);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-key="${key}"] > .moment-key`)?.focus(),
    );
  };
  // It stays the same one while the page is drawn anew: one that is swapped as the key goes down
  // never hears of it.
  const steer = useRef((_: KeyboardEvent) => {});
  steer.current = (event) => {
    if (!one || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if ((event.target as Element).closest("textarea, input, select")) return;
    if (event.key === "Escape") return whole();
    const to = beside({ ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0);
    if (to && to !== one) {
      event.preventDefault();
      choose(to);
    }
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => steer.current(event);
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  const setOrder = update && ((put: MomentPut[]) => update((d) => reorder(d, moments, put)));
  const lasts = (tile: Tile, seconds: number) =>
    setOrder?.(
      order.map((put, i) => {
        if (i !== tile.at) return put;
        const { seconds: _, ...still } = put as { of: number; seconds?: number };
        // As long as it was planned, it was not changed.
        if (still.of && moments[still.of - 1]?.seconds === seconds) return still;
        return { ...put, seconds };
      }),
    );
  const add = (before: number) => {
    if (!setOrder) return;
    const next: MomentPut[] = [...order];
    next.splice(before, 0, { seconds: ADDED });
    setOrder(next);
    const tile = tilesOf(moments, next).find(({ at }) => at === before);
    setChosen(tile?.key);
    // Nothing is known of it but what he writes now.
    const on = about(tile);
    if (on) pen.write?.(on);
  };

  // Another round, or his answer to it: the whole film again.
  const status = row?.gate.status;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it is another one
  useEffect(() => {
    setChosen(undefined);
    setOpen(undefined);
  }, [round, status]);

  const drawn = moments.filter(({ file }) => there(file)).length;
  const away = work?.away === true;
  const mine = detail.notes.filter(({ where, to }) => where.at?.step === step && to !== "team");
  const of = (at: number | undefined) =>
    mine.filter(({ where }) => (where.at?.round ?? round) === at);
  const asked = update && askedFor(detail, gateId);
  const before = asked ? row?.earlier?.at(-1)?.shown?.sheet.rows : undefined;
  const rowBefore = (one: SheetRow) => {
    const own = writing ? undefined : decision?.changes?.find(({ name }) => name === one.name);
    if (own) return own;
    if (rowKind(one) === "length" && reordered) {
      const to = withLength(one.value, length);
      return to === one.value ? undefined : { from: one.value, to };
    }
    const was = before?.find(({ name }) => name === one.name)?.value;
    return was && was !== one.value ? { from: was, to: one.value } : undefined;
  };
  const { rows = [], answers = [], weak } = sheet;
  const fresh = useMemo(
    () => newIn(moments, row?.earlier?.at(-1)?.shown?.sheet.moments),
    [moments, row],
  );
  const making = !last || writing !== undefined;

  // His songs, and the sound that is cut to the parts where it is none of them.
  const found = useMemo(() => songsOf(sheet), [sheet]);
  const songRow = found && rows[found.at];
  const songMark = pen.marks.find(({ key }) => found && key === changeKey(found.at + 1));
  const songWas = songRow && (songMark ? undefined : rowBefore(songRow));
  const song = songMark?.text ?? songWas?.to ?? songRow?.value;
  const long = (path: string | undefined) => (path ? there(path)?.seconds : undefined);
  const fits = (path: string | undefined) => Math.abs((long(path) ?? 0) - length) <= NEAR;
  const cutTo = uncut ? undefined : sheet.sound;
  const voiced = rows.some((one) => rowKind(one) === "voice" && one.file);
  const songs: Song[] = (found?.songs ?? []).map((one) =>
    // A song that goes on after the film is heard as it was cut to it.
    cutTo && !voiced && one.value === songRow?.value && !fits(one.file) && fits(cutTo)
      ? { ...one, file: cutTo }
      : one,
  );
  if (sheet.sound && (!found || voiced)) {
    songs.push({ value: "", name: "The film's sound", file: sheet.sound, fixed: true });
  }
  const setSong =
    update && found && songRow
      ? (value: string) => {
          const [name, was] = [songRow.name, songRow.value];
          update((d) =>
            writeMark(d, {
              ...{ key: changeKey(found.at + 1), at: { step, row: found.at + 1 }, on: name, was },
              text: value === was ? "" : value,
            }),
          );
        }
      : undefined;
  const reached = ({ file }: Song, at: number | undefined, plays: boolean) => {
    second.current = at !== undefined && fits(file) ? at : undefined;
    // Only when it is another one: the page is not drawn anew with every picture of the song.
    setLit(second.current === undefined ? undefined : momentAt(now, second.current));
    setSounds(plays && second.current !== undefined);
  };

  return (
    <main ref={main} className="step-page two plan">
      <div className="pane">
        <SkipToAnswer />
        <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
        {one ? (
          <One
            key={one.key}
            {...{ tile: one, pen, update, open }}
            weak={doubts(weak, one.now) ? weak : undefined}
            onOpen={setOpen}
            onMove={
              setOrder && ((by) => setOrder(putMoment(order, one.at ?? 0, (one.at ?? 0) + by)))
            }
            all={order.length}
            onWhole={whole}
            onSeconds={(seconds) => lasts(one, seconds)}
            onRemove={() => {
              setOrder?.(order.filter((_, i) => i !== one.at));
              whole();
            }}
            onAdd={order.length < MOMENTS_MAX ? () => add((one.at ?? 0) + 1) : undefined}
          />
        ) : (
          <>
            {decision && !looked && (
              <Said
                decision={decision}
                picked={answers.find(({ id }) => id === decision.pick)?.title}
                notes={of(round)}
                place={({ where }) => spotOf(where, last?.sheet ?? sheet, [])}
              >
                <Onward {...props} sheet={sheet} verdict={decision.verdict} />
              </Said>
            )}
            {asked && <Asked asked={asked} notes={of((round ?? 1) - 1)} sheet={sheet} />}
            {looked ?? (
              <h1 ref={heading} tabIndex={-1}>
                {headOf(moments.length, drawn)}
              </h1>
            )}
            {sheet.say && <Say key={`say-${round}`} text={sheet.say} />}
            {!looked && (
              <p className="plan-read" role={making ? "status" : undefined}>
                {readOf({
                  all: moments.length,
                  ...{ drawn, making, away },
                  writes: pen.write !== undefined,
                })}
              </p>
            )}
            {rows.length > 0 && (
              <Rows
                {...{ step, sheet, rows, pen, update, open }}
                hide={found && found.at + 1}
                before={rowBefore}
                heard={url}
                onOpen={setOpen}
              />
            )}
            {songs.length > 0 && (
              <Songs
                key={`songs-${round}`}
                {...{ songs, source }}
                chosen={song}
                mine={
                  songMark !== undefined ||
                  (!writing && decision?.changes?.some(({ name }) => name === songRow?.name)) ===
                    true
                }
                version={`${version}.${round ?? 0}`}
                there={(path) => there(path) !== undefined}
                lights={songs.some(({ file }) => fits(file))}
                onChoose={setSong}
                onSecond={reached}
              />
            )}
            {uncut && sheet.sound && (
              <Unsure head="The sound does not fit yet">
                The Director fits it to your changes.
              </Unsure>
            )}
            {weak && <Unsure head="The Director is not sure">{weak}</Unsure>}
            {answers.length > 0 && (
              <Ask
                {...{ step, sheet, answers, draft, update, pen }}
                picked={decision?.pick}
                still={open !== undefined}
              />
            )}
            <ToTheTeam notes={detail.notes} step={step} />
          </>
        )}
        <YourNotes />
      </div>
      <section ref={room} className="film-plan" aria-label="The storyboard">
        {moments.length === 0 ? (
          <Empty ratio={ratio} />
        ) : one ? (
          <Large
            {...{ tile: one, ratio }}
            picture={one.now.moment && url(one.now.moment.file)}
            before={beside(-1)}
            after={beside(1)}
            onGo={choose}
          />
        ) : (
          <Board
            {...{ moments, ratio, fresh, lit, sounds }}
            size={space}
            order={trial ?? order}
            picture={url}
            notes={(n) => pen.marks.filter(({ at }) => at.step === step && at.moment === n).length}
            onOpen={choose}
            onOrder={setOrder}
            onTry={setTrial}
            onAdd={setOrder && order.length < MOMENTS_MAX ? add : undefined}
          />
        )}
      </section>
    </main>
  );
}

const Unsure = ({ head, children }: { head: string; children: React.ReactNode }) => (
  <p className="unsure" role="status" dir="auto">
    <strong>{head}</strong>
    {children}
  </p>
);

/** Before the first part is written: where they will lie. */
const Empty = ({ ratio }: { ratio: number }) => (
  <div className="board-empty" style={{ "--ratio": ratio } as React.CSSProperties}>
    <p>The first one comes here</p>
    <i />
    <i />
  </div>
);

/** One part: how long it is, what we see and hear, what it becomes, and what he may do with it. */
function One(props: {
  tile: Tile;
  pen: Pen;
  update: Update | undefined;
  open: number | undefined;
  /** How many parts the film has. */
  all: number;
  weak: string | undefined;
  onOpen(row: number | undefined): void;
  onWhole(): void;
  onSeconds(seconds: number): void;
  /** Absent where the order is not his to change. */
  onMove: ((by: -1 | 1) => void) | undefined;
  onRemove(): void;
  onAdd: (() => void) | undefined;
}) {
  const { tile, pen, update, open, all, weak, onOpen, onMove } = props;
  const { of, now, at = 0 } = tile;
  const { moment, title, seconds, was, see } = now;
  const planned = was?.seconds ?? seconds;
  const row: SheetRow = {
    ...{ name: "Length", kind: "length", value: inSeconds(planned) },
    others: lengthsNear(planned).map((value) => ({ value })),
  };
  const about =
    of === undefined ? undefined : { at: { step: "plan" as const, moment: of }, on: stamp(now.at) };
  const heading = useRef<HTMLHeadingElement>(null);
  // A script that moves the focus is shown a ring by the browser, also after a press of the mouse.
  const [keyed] = useState(() => byKeys);
  // From here the arrow keys go to the parts beside it, and a letter begins a note on it.
  useEffect(() => {
    const on = document.activeElement;
    if (!on?.closest("textarea, .drawing")) heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <>
      <Button className="plan-back" onClick={props.onWhole}>
        <Icon name="left" />
        All parts
      </Button>
      <h1
        ref={heading}
        className="plan-now"
        data-keys={keyed ? "" : undefined}
        tabIndex={-1}
        dir="auto"
      >
        <span className="plan-number">{at + 1}</span> {title}
      </h1>
      <p className="plan-span">
        {moment?.big && <Tag tone="light">The big moment</Tag>}
        {`${inSeconds(seconds)}, ${span(now)}`}
      </p>
      <dl className="plan-facts">
        {see && <Fact name="We see" text={see} />}
        {moment?.hear && <Fact name="We hear" text={moment.hear} />}
        {moment?.becomes && <Fact name="It becomes" text={moment.becomes} />}
      </dl>
      {weak && <Unsure head="The Director is not sure">{weak}</Unsure>}
      <Rows
        step="plan"
        sheet={{ say: "" }}
        rows={[row]}
        heard={() => undefined}
        before={() => undefined}
        {...{ pen, update, open, onOpen }}
        own={{
          now: planned === seconds ? undefined : inSeconds(seconds),
          take: (value) => props.onSeconds(Number.parseFloat(value)),
          about,
        }}
      />
      {update && (
        <div className="plan-keys">
          {onMove && (
            <>
              <Button disabled={at === 0} onClick={() => onMove(-1)}>
                <Icon name="left" />
                Earlier
              </Button>
              <Button disabled={at === all - 1} onClick={() => onMove(1)}>
                <Icon name="right" />
                Later
              </Button>
            </>
          )}
          {props.onAdd && (
            <Button onClick={props.onAdd}>
              <Icon name="plus" />
              Add one after it
            </Button>
          )}
          <Button onClick={props.onRemove} disabled={all <= 1}>
            <Icon name="bin" />
            Remove
          </Button>
        </div>
      )}
    </>
  );
}

const Fact = ({ name, text }: { name: string; text: string }) => (
  <div>
    <dt>{name}</dt>
    <dd dir="auto">{text}</dd>
  </div>
);
