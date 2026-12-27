/**
 * The film plan: on the right the whole film as sketches on the time of its sound, on the left what
 * it is, or the one moment he looks at. It is here while the Director still writes it, moment by
 * moment, and stays as he left it once he answered.
 */
import {
  asPlanned,
  inSeconds,
  lengthOf,
  MOMENTS_MAX,
  type MomentPut,
  momentsNow,
  type RoomGate,
  rowKind,
  type Sheet,
  type SheetMoment,
  type SheetRow,
  stamp,
  withLength,
} from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import type { About, Draft, Update } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { Button, Icon } from "../../../shared/ui/index.ts";
import { LookBack, Onward, type StepViewProps, Told, ToTheTeam, useHeading } from "../Around.tsx";
import { Ask } from "../Ask.tsx";
import { useWave } from "../explore/media.ts";
import { Asked, ratioOf, SkipToAnswer } from "../Intent.tsx";
import { askedFor, spotOf } from "../model.ts";
import { Notes } from "../Pencil.tsx";
import { Rows } from "../Rows.tsx";
import { Said } from "../Said.tsx";
import type { Pen } from "../use-pen.ts";
import { useSpace } from "../use-space.ts";
import { Board } from "./Board.tsx";
import { useClock } from "./clock.ts";
import { inPlan, lengthsNear, momentAt, orderOf, reorder, type Tile, tilesOf } from "./order.ts";
import { Playing } from "./Playing.tsx";
import { Strip } from "./Strip.tsx";

/** Longer than this, the sentence is read and no longer a headline. */
const HEADLINE = 90;
/** What a new moment lasts until he says otherwise. */
const ADDED = 3;
const NONE: SheetMoment[] = [];

export function Plan(
  props: StepViewProps & { row: RoomGate | undefined; draft: Draft; update: Update; pen: Pen },
) {
  const { gateId, step, detail, client, online, version, row, draft, pen, onOpen } = props;
  const { film, work, draft: writing } = detail;
  const shown = row?.submission?.shown;
  const last = shown?.sheet.moments ? shown : undefined;
  const asks = row?.gate.status === "pending" && last !== undefined;
  const decision = row?.gate.status === "decided" ? row.gate.decision : undefined;
  const update = asks ? props.update : undefined;
  const sheet: Sheet = writing
    ? { ...writing, say: writing.say ?? "The film, moment by moment" }
    : (last?.sheet ?? { say: "The film, moment by moment" });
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
  /** The song is cut to other moments than these. */
  const uncut = reordered || writing?.uncut === true;

  const there = (path: string) => media.find((one) => one.path === path);
  const url = (path: string) => {
    if (!there(path)) return undefined;
    // Drawn again under the same name, it is another picture.
    const at = work?.files.find((one) => one.path === path)?.at;
    return client.mediaUrl(film, path, `${version}.${round ?? 0}.${at ?? 0}`);
  };
  const sound = sheet.sound === undefined ? undefined : there(sheet.sound);
  // Cut to the moments as they were, it would tell him something that is not so.
  const plays = sound && !uncut && trial === undefined ? url(sound.path) : undefined;
  const [player, setPlayer] = useState<HTMLAudioElement | null>(null);
  const clock = useClock(plays ? player : null, length);
  const source: Source = { client, film, revision: version, report: () => {}, loads: new Map() };
  const bars = useWave(source, sound, `${version}.${round ?? 0}`);
  const wave = bars && sound?.seconds ? { bars, seconds: sound.seconds } : undefined;

  const tiles = useMemo(() => tilesOf(moments, order), [moments, order]);
  const stands = clock.at === undefined ? undefined : momentAt(now, clock.at);
  const one =
    clock.at === undefined
      ? tiles.find((tile) => tile.key === chosen && tile.at !== undefined)
      : clock.playing
        ? undefined
        : tiles.find(({ at }) => at === stands);
  const size = media.find(({ path, w }) => w && moments.some(({ file }) => file === path));
  const intent = detail.gates.find(({ gate }) => gate.stage === "intent")?.submission?.shown;
  const ratio = Math.min(
    2.4,
    Math.max(0.5, size?.w && size.h ? size.w / size.h : ratioOf(intent?.sheet.format)),
  );

  const heading = useHeading(round);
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
  // He just starts to write: on the second he stands on, else on the moment he chose.
  pen.chosen.current = () => {
    if (clock.at !== undefined) {
      clock.pause();
      return about(
        tiles.find(({ at }) => at === stands),
        clock.at,
      );
    }
    const key = document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key;
    return about(tiles.find((tile) => tile.key === (key ?? chosen)));
  };
  const choose = (tile: Tile) => {
    clock.leave();
    setChosen(tile.key);
    setOpen(undefined);
    const on = about(tile);
    if (on) pen.write?.(on);
  };
  const whole = () => {
    const key = one?.key;
    clock.leave();
    setChosen(undefined);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-key="${key}"] > .moment-key`)?.focus(),
    );
  };
  const goTo = (time: number) => {
    clock.goTo(time);
    setChosen(undefined);
    // Words he began are on what he began them about; an empty note goes along.
    if (clock.playing || !pen.open || pen.open.text.trim()) return;
    const on = about(
      tiles.find(({ at }) => at === momentAt(now, time)),
      time,
    );
    if (on) pen.write?.(on);
  };
  const toggle = () => {
    setChosen(undefined);
    if (clock.playing) clock.pause();
    else clock.play();
  };
  useSpace(toggle);
  // It stays the same one while the page is drawn anew: one that is swapped as the key goes down
  // never hears of it.
  const back = useRef(whole);
  back.current = whole;
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (!(event.target as Element).closest("textarea")) back.current();
    };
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
    clock.leave();
    const tile = tilesOf(moments, next).find(({ at }) => at === before);
    setChosen(tile?.key);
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
  const away = work?.director === "away";
  const changed = useMemo(
    () =>
      new Set(
        reordered || trial ? now.flatMap(({ was, at }, i) => (was?.at === at ? [] : [i])) : [],
      ),
    [reordered, trial, now],
  );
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

  return (
    <main className="step-page two plan">
      <div className="pane">
        <SkipToAnswer />
        <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
        {one ? (
          <One
            key={one.key}
            {...{ tile: one, pen, update, open }}
            onOpen={setOpen}
            onWhole={whole}
            onSeconds={(seconds) => lasts(one, seconds)}
            onRemove={() => {
              setOrder?.(order.filter((_, i) => i !== one.at));
              whole();
            }}
            onAdd={order.length < MOMENTS_MAX ? () => add((one.at ?? 0) + 1) : undefined}
            last={order.length <= 1}
          />
        ) : (
          <>
            {decision && (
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
            <h1
              ref={heading}
              tabIndex={-1}
              dir="auto"
              data-long={sheet.say.length > HEADLINE ? "" : undefined}
            >
              {sheet.say}
            </h1>
            {!last || writing ? (
              <p className="at-work" role="status" data-away={away ? "" : undefined}>
                {atWork(moments.length, drawn, away)}
              </p>
            ) : null}
            {rows.length > 0 && (
              <Rows
                {...{ step, sheet, rows, pen, update, open }}
                before={rowBefore}
                heard={url}
                onOpen={setOpen}
              />
            )}
            {uncut && sheet.sound ? (
              <Unsure head="The song is not cut yet">
                The Director cuts it to the new order. Until then the sketches play without it.
              </Unsure>
            ) : (
              weak && <Unsure head="The Director is not sure">{weak}</Unsure>
            )}
            {answers.length > 0 && (
              <Ask
                {...{ step, sheet, answers, draft, update, pen }}
                picked={decision?.pick}
                still={open !== undefined}
              />
            )}
            <ToTheTeam notes={detail.notes} step={step} />
            <LookBack gateId={gateId} detail={detail} onOpen={onOpen} />
          </>
        )}
      </div>
      <section className="film-plan" aria-label="The film">
        {plays && (
          // biome-ignore lint/a11y/useMediaCaption: a song or a voice, with what it says beside it
          <audio key={plays} ref={setPlayer} src={plays} crossOrigin="anonymous" preload="auto" />
        )}
        {moments.length === 0 ? (
          <Empty ratio={ratio} />
        ) : clock.at === undefined ? (
          <Board
            {...{ moments, ratio }}
            order={trial ?? order}
            picture={url}
            chosen={one?.key}
            notes={(n) => pen.marks.filter(({ at }) => at.step === step && at.moment === n).length}
            drawing={writing !== undefined && !away}
            onChoose={choose}
            onOrder={setOrder}
            onTry={setTrial}
            onAdd={setOrder && order.length < MOMENTS_MAX ? add : undefined}
          />
        ) : (
          <Playing
            {...{ now, ratio }}
            current={stands ?? 0}
            picture={url}
            playing={clock.playing}
            onPress={toggle}
          />
        )}
        {moments.length > 0 && (
          <Strip
            {...{ now, length, clock, wave, changed }}
            heard={plays !== undefined}
            chosen={one?.at}
            onGo={goTo}
          />
        )}
      </section>
    </main>
  );
}

const NUMBERS = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

function atWork(all: number, drawn: number, away: boolean): string {
  if (away) return "Nobody works on it now. Go on in the chat.";
  if (all === 0) return "The Director plans the film. The first moments come in about a minute.";
  if (drawn === 0) return "The Director draws the moments. You can write on them now.";
  if (drawn === all) return "All moments are drawn. You can write on them now.";
  const here = `${NUMBERS[drawn] ?? drawn} ${drawn === 1 ? "is" : "are"} here`;
  return `The Director draws the moments. ${here}. You can write on them now.`;
}

const Unsure = ({ head, children }: { head: string; children: React.ReactNode }) => (
  <p className="unsure" role="status" dir="auto">
    <strong>{head}</strong>
    {children}
  </p>
);

/** Before the first moment is written: where they will lie. */
const Empty = ({ ratio }: { ratio: number }) => (
  <div className="board-empty" style={{ "--ratio": ratio } as React.CSSProperties}>
    <p>The first one comes here</p>
    <i />
    <i />
  </div>
);

/** One moment: how long it is, what we see and hear, and what it becomes. */
function One(props: {
  tile: Tile;
  pen: Pen;
  update: Update | undefined;
  open: number | undefined;
  last: boolean;
  onOpen(row: number | undefined): void;
  onWhole(): void;
  onSeconds(seconds: number): void;
  onRemove(): void;
  onAdd: (() => void) | undefined;
}) {
  const { tile, pen, update, open, onOpen } = props;
  const { of, now } = tile;
  const { moment, title, seconds, was, see } = now;
  const planned = was?.seconds ?? seconds;
  const row: SheetRow = {
    ...{ name: "Length", kind: "length", value: inSeconds(planned) },
    others: lengthsNear(planned).map((value) => ({ value })),
  };
  const about =
    of === undefined ? undefined : { at: { step: "plan" as const, moment: of }, on: stamp(now.at) };
  return (
    <>
      <Button className="plan-back" onClick={props.onWhole}>
        <Icon name="left" />
        The whole film
      </Button>
      <h1 dir="auto">{title}</h1>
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
      <dl className="plan-facts">
        {see && <Fact name="We see" text={see} />}
        {moment?.hear && <Fact name="We hear" text={moment.hear} />}
        {moment?.becomes && <Fact name="It becomes" text={moment.becomes} />}
      </dl>
      {of !== undefined && <Notes at={{ step: "plan", moment: of }} pen={pen} sent={[]} />}
      {update && (
        <div className="plan-keys">
          <Button onClick={props.onRemove} disabled={props.last}>
            <Icon name="bin" />
            Remove
          </Button>
          {props.onAdd && (
            <Button variant="quiet" onClick={props.onAdd}>
              <Icon name="plus" />
              Add one after it
            </Button>
          )}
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
