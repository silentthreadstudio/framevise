/**
 * The film plan: its parts in the strip, the chosen one large on the page with its words, and in the
 * bar what may be done to it. A last place of the strip holds what is of the whole film: its songs
 * and its other facts. It is here while the Director still writes it, part by part, and stays as he
 * left it once he answered.
 */
import {
  asPlanned,
  lengthOf,
  MOMENTS_MAX,
  type MomentPut,
  momentChanges,
  momentsNow,
  putMoment,
  type RoomGate,
  rowKind,
  type Sheet,
  type SheetMoment,
  type SheetRow,
  type StepId,
  stamp,
  withLength,
} from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type About,
  type Draft,
  says,
  type Update,
  writeMark,
} from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { count } from "../../../shared/review/model.ts";
import { Onward, type StepViewProps, Told, useHeading } from "../Around.tsx";
import { groupsOf, namePart, nameTakes, pickedTakes, pickTake } from "../compare/choices.ts";
import { Takes } from "../compare/Takes.tsx";
import { Ask } from "../intent/Ask.tsx";
import { Answered, YouWrote } from "../LookedBack.tsx";
import { askedFor } from "../model.ts";
import { widen } from "../page/area.ts";
import { ratioOfFormat } from "../page/shown.ts";
import type { Action } from "../parts/Menu.tsx";
import { Page } from "../parts/Page.tsx";
import { type Doing, StepBar } from "../parts/StepBar.tsx";
import { type Part as Place, Strip, TRIED } from "../parts/Strip.tsx";
import { changeKey, Rows } from "../Rows.tsx";
import { Said } from "../Said.tsx";
import { Say } from "../Say.tsx";
import { isGrowing, STILL_MADE, TeamStage } from "../team/Stage.tsx";
import type { BarState, Pen } from "../use-pen.ts";
import { Kept, PLAN_WAITS, stays } from "../watch/Waits.tsx";
import { LATER } from "../who.ts";
import { doubts, headOf, newIn, readOf, type Song, songsOf } from "./facts.ts";
import { inPlan, momentAt, orderOf, reorder, type Tile, tilesOf } from "./order.ts";
import { Part } from "./Part.tsx";
import { Songs } from "./Songs.tsx";
import { typed } from "./typed.ts";
import { long, wordsOf } from "./words.ts";

/** A song of another length than the film, by more seconds than this, does not say where the film is. */
const NEAR = 1;
/** What a new part lasts until he says otherwise. */
const ADDED = 3;
/** A press on minus or plus changes this much, and no part is shorter. */
const STEP = 0.5;
/** The strip's last place: what is of the whole film. */
const WHOLE = "whole";
const NONE: SheetMoment[] = [];

export function Plan(
  props: StepViewProps & {
    row: RoomGate | undefined;
    draft: Draft;
    update: Update;
    pen: Pen;
    bar: BarState | undefined;
    /** He looks back at it: where to go on. */
    back: { to: StepId; go(): void } | undefined;
  },
) {
  const { gateId, step, detail, client, online, version, row, draft, pen, bar, back } = props;
  const { film, work, draft: writing } = detail;
  const shown = row?.submission?.shown;
  const last = shown?.sheet.moments ? shown : undefined;
  const asks = row?.gate.status === "pending" && last !== undefined && !back;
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
  const now = useMemo(() => momentsNow(moments, order), [moments, order]);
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

  const tiles = useMemo(
    () => tilesOf(moments, order).filter(({ at }) => at !== undefined),
    [moments, order],
  );
  const changes = useMemo(() => momentChanges(moments, order), [moments, order]);
  const fresh = useMemo(
    () => newIn(moments, row?.earlier?.at(-1)?.shown?.sheet.moments),
    [moments, row],
  );
  const size = media.find(({ path, w }) => w && moments.some(({ file }) => file === path));
  const intent = detail.gates.find(({ gate }) => gate.stage === "intent")?.submission?.shown;
  const ratio = Math.min(
    2.4,
    Math.max(0.5, size?.w && size.h ? size.w / size.h : ratioOfFormat(intent?.sheet.format)),
  );

  const [chosen, setChosen] = useState<string>();
  /** All the Director said of the plan is read when he asks. */
  const [told, setTold] = useState(false);
  const whole = chosen === WHOLE;
  const tile = whole ? undefined : (tiles.find(({ key }) => key === chosen) ?? tiles[0]);
  /** The part he chose himself. The first one stands there before that, and he pointed at nothing. */
  const pointed = chosen === undefined ? undefined : tile;

  /** The second that his song has reached, where that is a second of the film. */
  const second = useRef<number>(undefined);
  const [lit, setLit] = useState<number>();
  const [sounds, setSounds] = useState(false);

  const about = (of: Tile | undefined, time?: number): About | undefined =>
    !of || of.at === undefined
      ? undefined
      : of.of === undefined
        ? { at: { step }, on: "the new part", fresh: Number(of.key.slice(4)) }
        : {
            at: { step, moment: of.of },
            on: stamp(time ?? of.now.at),
            ...(time === undefined ? {} : { time: inPlan(of.now, time) }),
          };
  const page = useRef<HTMLDivElement>(null);
  // He just starts to write: on the part that his song has reached, else on the one he chose.
  pen.chosen.current = () => {
    if (lit !== undefined && sounds) {
      const at = second.current;
      for (const tag of page.current?.querySelectorAll("audio") ?? []) tag.pause();
      return about(tiles[lit], at);
    }
    return about(pointed);
  };

  const choose = (key: string) => {
    setChosen(key);
    setTold(false);
    // With no word in the field yet, it is about what he chose last.
    const on = about(tiles.find((one) => one.key === key)) ?? { at: { step } };
    props.update((d) =>
      d.writing && !says(d.writing)
        ? { ...d, writing: { ...on, key: d.writing.key, text: d.writing.text } }
        : d,
    );
  };

  // A note taken up again, from the list or from the page: its part comes with it.
  const taken = pen.open && (pen.open.at.moment ?? pen.open.fresh);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when another one is taken up
  useEffect(() => {
    const note = pen.open;
    if (note?.at.moment !== undefined) choose(`m-${note.at.moment}`);
    else if (note?.fresh !== undefined) choose(`new-${note.fresh}`);
  }, [pen.open?.key, taken]);

  /** The orders before each change of his, to go back through. */
  const was = useRef<(MomentPut[] | undefined)[]>([]);
  const setOrder =
    update &&
    ((put: MomentPut[]) => {
      was.current.push(draft.order?.put);
      update((d) => reorder(d, moments, put));
    });
  const undo = useRef(() => {});
  undo.current = () => {
    if (!update || was.current.length === 0) return;
    const put = was.current.pop() ?? asPlanned(moments);
    update((d) => reorder(d, moments, put));
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const on = event.target as Element;
      if (on.closest("textarea, input, select")) return;
      if (event.key.toLowerCase() === "z" && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
        event.preventDefault();
        undo.current();
      }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  /** The arrows choose also while nothing has the keyboard. */
  const steer = useRef((_: KeyboardEvent) => {});
  steer.current = (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const on = event.target as Element;
    if (on !== document.body && !on.matches(".part-title")) return;
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const to = by === undefined ? undefined : tiles[(tile?.at ?? tiles.length) + by];
    if (!to) return;
    event.preventDefault();
    choose(to.key);
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => steer.current(event);
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  const move = (from: number, to: number) => {
    if (!setOrder || to < 0 || to >= order.length || to === from) return;
    setOrder(putMoment(order, from, to));
    choose(tiles[from]?.key ?? WHOLE);
  };
  const lasts = (at: number, seconds: number) =>
    setOrder?.(
      order.map((put, i) => {
        if (i !== at) return put;
        const { seconds: _, ...still } = put as { of: number; seconds?: number };
        // As long as it was planned, it was not changed.
        if (still.of && moments[still.of - 1]?.seconds === seconds) return still;
        return { ...put, seconds };
      }),
    );
  const add = (before: number) => {
    if (!setOrder || order.length >= MOMENTS_MAX) return;
    const next: MomentPut[] = [...order];
    next.splice(before, 0, { seconds: ADDED });
    setOrder(next);
    const made = tilesOf(moments, next).find(({ at }) => at === before);
    if (!made) return;
    choose(made.key);
    // Nothing is known of it but what he writes now.
    const on = about(made);
    if (on) pen.write?.(on);
  };
  const remove = (at: number) => {
    if (!setOrder || order.length <= 1) return;
    const beside = tiles[at + 1] ?? tiles[at - 1];
    setOrder(order.filter((_, i) => i !== at));
    // One that he added is named by its place among those: the part before it stays.
    choose(beside?.of === undefined ? (tiles[0]?.key ?? WHOLE) : beside.key);
  };

  // Another round, or his answer to it: from its first part again.
  const status = row?.gate.status;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it is another one
  useEffect(() => {
    setChosen(undefined);
    setTold(false);
    was.current = [];
  }, [round, status]);

  const heading = useHeading(round);
  const drawn = moments.filter(({ file }) => there(file)).length;
  const away = work?.away === true;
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
  const making = !last || writing !== undefined;

  // His songs, and the sound that is cut to the parts where it is none of them.
  const found = useMemo(() => songsOf(sheet), [sheet]);
  const songRow = found && rows[found.at];
  const songMark = pen.marks.find(({ key }) => found && key === changeKey(found.at + 1));
  const songWas = songRow && (songMark ? undefined : rowBefore(songRow));
  const song = songMark?.text ?? songWas?.to ?? songRow?.value;
  const seconds = (path: string | undefined) => (path ? there(path)?.seconds : undefined);
  const fits = (path: string | undefined) => Math.abs((seconds(path) ?? 0) - length) <= NEAR;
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

  const wordsFor = (one: Tile) => [
    ...(one.of !== undefined && fresh.has(one.of) ? ["new in this round"] : []),
    ...wordsOf(one, changes).map((word) => word.toLowerCase()),
  ];
  const notesOn = (one: Tile) =>
    one.of === undefined
      ? []
      : pen.marks.filter(
          ({ at, was }) => was === undefined && at.step === step && at.moment === one.of,
        );
  const takes = shown?.sheet.takes;
  const groups = takes ? groupsOf(takes) : [];
  const [group] = groups;
  const listen =
    groups.length > 1
      ? "Sound"
      : group
        ? namePart(group.part)
        : songs.length > 0
          ? "Song"
          : undefined;
  const wholeThere = listen !== undefined || rows.length > 0;
  const places: Place[] = [
    ...tiles.map((one, i): Place => {
      const { title, moment } = one.now;
      const src = moment && url(moment.file);
      const said = notesOn(one).length;
      const words = wordsFor(one);
      return {
        key: one.key,
        src,
        marked: said > 0 || words.length > 0,
        hard: moment?.hard,
        label: [
          `${i + 1}, ${title}`,
          long(one.now.seconds),
          ...(moment?.big ? ["the big moment"] : []),
          ...(moment?.hard ? [TRIED.toLowerCase()] : []),
          ...(moment?.new ? [`new in the picture: ${moment.new}`] : []),
          ...words,
          ...(said > 0 ? [count(said, "comment")] : []),
          ...(src ? [] : ["no drawing yet"]),
        ].join(", "),
      };
    }),
    ...(wholeThere
      ? [
          {
            key: WHOLE,
            place: listen ?? "Film",
            label: listen ? `${listen}, and all of the film` : "All of the film",
          },
        ]
      : []),
  ];

  // The page shows the part he chose; for the whole film, the one that the song has reached.
  const seen =
    tile ?? (lit !== undefined ? tiles[lit] : tiles.find(({ now }) => now.moment?.big)) ?? tiles[0];
  const drawing = seen?.now.moment && url(seen.now.moment.file);
  const held = !last && !writing ? stays(detail, step) : undefined;
  const picture = drawing ? { src: drawing, alt: `The drawing of ${seen?.now.title}` } : undefined;
  // A doubt that names no part is of the whole film, and stands there; without that place, first.
  const weakAt = tiles.find(({ now }) => doubts(weak, now)) ?? (wholeThere ? undefined : tiles[0]);
  const doubt = tile && weakAt?.key === tile.key ? weak : undefined;

  const noted = (
    <>
      {decision && !back && (
        <Said decision={decision} picked={answers.find(({ id }) => id === decision.pick)?.title}>
          <Onward {...props} sheet={sheet} verdict={decision.verdict} />
        </Said>
      )}
    </>
  );
  const waits = PLAN_WAITS();

  const title = (text: string) => (
    <h1 ref={heading} tabIndex={-1} className="part-title" data-long="">
      {text}
    </h1>
  );

  const at = tile?.at ?? 0;
  const actions: Action[] =
    setOrder && tile
      ? [
          {
            id: "earlier",
            icon: "earlier",
            label: "Move earlier",
            disabled: at === 0,
            onPress: () => move(at, at - 1),
          },
          {
            id: "later",
            icon: "later",
            label: "Move later",
            disabled: at === order.length - 1,
            onPress: () => move(at, at + 1),
          },
          {
            id: "add",
            icon: "plus",
            label: "Add a part after",
            disabled: order.length >= MOMENTS_MAX,
            onPress: () => add(at + 1),
          },
          {
            id: "length",
            value: `${Math.round(tile.now.seconds * 10) / 10} s`,
            shortest: tile.now.seconds <= STEP,
            longest: tile.now.seconds >= 600,
            onShorter: () => lasts(at, Math.max(STEP, tile.now.seconds - STEP)),
            onLonger: () => lasts(at, tile.now.seconds + STEP),
          },
          { id: "rule", rule: true },
          {
            id: "remove",
            icon: "bin",
            label: "Remove",
            disabled: order.length <= 1,
            onPress: () => remove(at),
          },
        ]
      : [];

  // What the bar is about: the part of the words that he began, else the one he chose.
  const begun = draft.writing?.text.trim() ? draft.writing : undefined;
  const about_ = begun
    ? tiles.find(
        ({ of, key }) =>
          key === `new-${begun.fresh}` || (of !== undefined && of === begun.at.moment),
      )
    : pointed;
  const selected = {
    name: about_ ? `“${about_.now.title}”` : "all of it",
    onWider: draft.writing?.at.moment === undefined ? undefined : () => widen(props.update, step),
  };
  const asksFor =
    draft.writing?.fresh !== undefined ? "What do we see?" : "Ask, or say what to change";

  /** Words that are one of these actions; the same ones as the menu's, on the same parts. */
  const read = (text: string): Doing | undefined => {
    const asked = typed(text, {
      parts: tiles.map(({ now }) => now),
      at: (about_ ?? tile)?.at,
      step: STEP,
      most: MOMENTS_MAX,
    });
    if (!asked) return undefined;
    const { says } = asked;
    switch (asked.what) {
      case "move":
        return {
          says,
          icon: asked.to < asked.from ? "earlier" : "later",
          verb: "Move it",
          run: () => move(asked.from, asked.to),
        };
      case "add":
        return { says, icon: "plus", verb: "Add it", run: () => add(asked.before), writes: true };
      case "remove":
        return { says, icon: "bin", verb: "Remove it", run: () => remove(asked.from) };
      case "length":
        return {
          says,
          icon: "length",
          verb: "Set it",
          run: () => lasts(asked.from, asked.seconds),
        };
    }
  };

  return (
    <>
      <Page
        picture={picture}
        ratio={ratio}
        instead={
          making && (moments.length === 0 || seen?.of !== undefined) ? (
            <TeamStage detail={detail} />
          ) : (
            <p className="page-wait">
              {seen?.of === undefined ? "It is drawn after your yes" : "Its drawing comes here"}
            </p>
          )
        }
      >
        <button
          type="button"
          className="step-skip"
          onClick={() =>
            document.querySelector<HTMLElement>(".box button, .side textarea")?.focus()
          }
        >
          Go to your answer
        </button>
        <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
        {back && (
          <p className="part-looked">You look back at the Film Plan. Nothing changes here.</p>
        )}
        {noted}
        {held ? (
          <>
            {title(waits.head)}
            <p className="part-see">{away ? LATER : waits.line}</p>
            <YouWrote detail={detail} step="explore" />
            <p className="part-quiet">{!away && isGrowing(work) ? STILL_MADE : waits.next}</p>
            <Kept {...{ detail, client, version }} chosen={held} name={waits.tag} />
          </>
        ) : moments.length === 0 ? (
          <>
            {title(headOf(0, 0))}
            <p className="part-see" role="status">
              {readOf({
                ...{ all: 0, drawn: 0, making, away, who: detail.who },
                writes: pen.write !== undefined,
              })}
            </p>
          </>
        ) : tile ? (
          <Part
            key={tile.key}
            {...{ tile, heading }}
            all={order.length}
            words={wordsFor(tile)}
            weak={doubt}
            onDoubt={weak && !doubt && bar ? bar.look : undefined}
            notes={notesOn(tile)}
            numbers={pen.numbers}
            onNote={pen.edit}
          />
        ) : null}
        {/* It stays while he looks at a part, so that a song goes on. */}
        {wholeThere && (
          <div ref={page} className="part-whole" hidden={!whole}>
            <h1 className="sr-only">{headOf(moments.length, drawn)}</h1>
            {songs.length === 0 && <p className="part-n">All of the film</p>}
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
            {takes && (
              <section className="plan-takes" aria-label={nameTakes(groups)}>
                {groups.length === 1 && <h2>{nameTakes(groups)}</h2>}
                <Takes
                  {...{ takes, source, version, media }}
                  keys={false}
                  taken={row?.submission?.taken ?? {}}
                  picked={pickedTakes(draft, step, takes)}
                  onPick={
                    update &&
                    ((take) => {
                      update((d) => pickTake(d, step, take, takes));
                      bar?.look();
                    })
                  }
                />
              </section>
            )}
            <Rows
              {...{ step, sheet, pen, update }}
              hide={found && found.at + 1}
              before={rowBefore}
              heard={url}
            />
            {sheet.say && songs.length > 0 && (
              <button
                type="button"
                className="bare part-more part-told"
                aria-expanded={told}
                onClick={() => setTold(!told)}
              >
                {told ? "Less about the plan" : "More about the plan"}
              </button>
            )}
            {sheet.say && (told || songs.length === 0) && (
              <Say key={`say-${round}`} text={sheet.say} />
            )}
            {weak && (
              <p className="part-quiet panel-says" dir="auto">
                <strong>Not sure yet:</strong> {weak}
              </p>
            )}
          </div>
        )}
        {uncut && sheet.sound && (
          <p className="part-quiet" role="status">
            The sound does not fit yet. The Director fits it to your changes.
          </p>
        )}
        {making && !held && moments.length > 0 && !back && (
          <p className="part-quiet" role="status">
            {readOf({
              all: moments.length,
              ...{ drawn, making, away, who: detail.who },
              writes: pen.write !== undefined,
            })}
          </p>
        )}
        {back && <Answered step={step} detail={detail} />}
        {answers.length > 0 && !back && (
          <Ask
            {...{ step, sheet, answers, draft, update, pen }}
            picked={decision?.pick}
            still={false}
          />
        )}
      </Page>
      <div className="step-dock">
        {places.length > 0 ? (
          <Strip
            label="The parts of the film"
            parts={places}
            chosen={whole ? WHOLE : tile?.key}
            ratio={ratio}
            lit={lit === undefined ? undefined : tiles[lit]?.key}
            sounds={sounds}
            onChoose={choose}
            onMove={setOrder && move}
            onRemove={setOrder && remove}
            onAdd={setOrder && add}
          />
        ) : (
          <div
            className="parts-strip"
            aria-hidden="true"
            style={{ "--ratio": ratio } as React.CSSProperties}
          >
            {[1, 2, 3, 4].map((n) => (
              <span key={n} className="strip-part">
                <span className="strip-blank" />
              </span>
            ))}
          </div>
        )}
        <StepBar
          bar={back ? undefined : bar}
          {...{ detail, online, selected, actions, back }}
          asks={asksFor}
          onOpen={props.onOpen}
          read={setOrder ? read : undefined}
          see={({ moment }) => {
            if (moment !== undefined) choose(`m-${moment}`);
          }}
        />
      </div>
    </>
  );
}
