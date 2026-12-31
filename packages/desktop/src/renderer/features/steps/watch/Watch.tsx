/**
 * Big moment and Film, one screen: the clip large, the line of time with his notes under it, and the
 * bar about the second he stands on. Where there is more to judge than the picture, its words stand
 * at the left; else they are one press away.
 */
import type { SoundLane } from "@framevise/spec";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import type { Scene } from "../../../shared/player/scenes.ts";
import type { Pin } from "../../../shared/player/Timeline.tsx";
import type { Player as Playing } from "../../../shared/player/transport.ts";
import { useStanding } from "../../../shared/player/use-transport.ts";
import { begin as writeOn } from "../../../shared/review/draft.ts";
import { useNumberKeys } from "../../../shared/review/number-keys.ts";
import { Button, Icon } from "../../../shared/ui/index.ts";
import { useHeading } from "../Around.tsx";
import { answersAt, threadOf } from "../comments.ts";
import { useStage } from "../compare/use-stage.tsx";
import { DonePage } from "../export/Done.tsx";
import { useDone } from "../export/use-done.ts";
import { AfterFilm, Worn } from "../export/Worn.tsx";
import type { Every } from "../layers/every.ts";
import { Frames, usePicked, type Way, Ways, Which } from "../layers/Frames.tsx";
import { question, triesMoments } from "../model.ts";
import { StripClip } from "../page/StripClip.tsx";
import { ofRound, type PageProps, parted, useShown } from "../page/shown.ts";
import { Head } from "../page/Words.tsx";
import { Page } from "../parts/Page.tsx";
import { Adding } from "../parts/Places.tsx";
import { pointOut } from "../parts/point-out.ts";
import { StepBar } from "../parts/StepBar.tsx";
import { aboutScene, GENERAL } from "../parts/topic.ts";
import { spanOf, useTopics } from "../parts/use-topics.ts";
import { Say } from "../Say.tsx";
import { talkOf } from "../talk.ts";
import { useArrival } from "../use-arrival.ts";
import { held, type Item, itemsOf, REST_AT, ratioOf, useClips } from "../use-clips.tsx";
import { Player, scenesFrom } from "./Player.tsx";
import { Now } from "./Selected.tsx";
import { TimeLine } from "./TimeLine.tsx";
import { useLanes } from "./use-lanes.ts";
import { useTracks } from "./use-tracks.ts";
import { aroundOf, pinsOf, stretchesOf } from "./yours.ts";

type View = "before" | "now" | "both";

/** `from`: the second of the film that a new round opens on. */
export function Watch(props: PageProps & { from?: number | undefined }) {
  const { step, detail, pen, row, draft, update, bar, back } = props;
  const of = useShown(props);
  const { sheet, round, decision, source, files, answers, pick, onPick } = of;
  const film = step === "cut";
  const finished = film && detail.stage === null && decision?.verdict === "approve";
  /** Done, and he says nothing: the film alone, and the files he takes along. */
  const calm = finished && !bar?.open && !back;

  // The clips: the film and its round before, or the versions of the big moment.
  const now = film ? filmItem(sheet.file, files, round) : undefined;
  const last = film ? row.earlier?.at(-1) : undefined;
  const before =
    last?.shown &&
    filmItem(
      last.shown.sheet.file,
      { files: last.files, media: last.shown.media },
      last.shown.round,
    );
  const [view, setView] = useState<View>("now");
  /** The round before is loaded when he first asks for it, and then kept. */
  const [opened, setOpened] = useState(false);
  const show = (next: View) => {
    if (next !== "now") setOpened(true);
    setView(next);
  };
  const several = !film && answers.length > 1;
  const items: Item[] = film
    ? [...(before && opened ? [before] : []), ...(now ? [now] : [])]
    : itemsOf(answers, files, round);
  /** The one version that is large; to look is not to pick. */
  const [looked, setLooked] = useState<string>();
  const large = film ? now : (items.find(({ key }) => key === (looked ?? pick)) ?? items[0]);
  const shownKey = film ? (view === "before" ? before?.key : now?.key) : large?.key;
  const inView = ({ key }: Item) => (film && view === "both") || key === shownKey;
  const { asked } = sheet;
  /** What became of what he asked for, on its seconds. */
  const rounds = threadOf({ detail, step, draft, writing: draft.writing?.key });
  const came = answersAt(rounds, sheet);
  const said = talkOf({ detail, step, rounds });
  const told = film && view === "before" ? last?.scenes : row.submission?.scenes;
  const scenes = useMemo(() => scenesFrom(told), [told]);
  const instead = useRef<Playing>(undefined);
  const clips = useClips({
    ...{ step, round, items, source, inView, instead },
    // Then a press on the film plays it, and nothing is drawn on it.
    pen: calm ? { ...pen, write: undefined, open: undefined } : pen,
    // What came of the notes on the round before lies there as the Director's answers.
    notes: calm ? [] : asked ? ofRound(of.notes, round, round) : of.notes,
    first: film ? now?.key : (looked ?? pick),
    chosen: film ? (view === "before" ? undefined : now?.key) : large?.key,
    onKey: ({ key }) => {
      if (key !== "0" || !before) return false;
      show(view === "now" ? "before" : "now");
      return true;
    },
    scenes,
    timed: true,
  });
  const done = useDone({ page: props, clips, on: calm });
  const see = (id: string) => {
    setLooked(id);
    clips.hear(id);
  };
  const take = (id: string) => {
    see(id);
    onPick?.(id);
  };
  const list = useRef<HTMLUListElement>(null);
  useNumberKeys(list, several ? answers.map(({ id }) => id) : [], onPick && take);

  /** Where the film goes once it can, and whether it plays from there. */
  const wanted = useRef(
    film && props.from !== undefined ? { time: props.from, plays: false } : undefined,
  );
  const begin = useRef(() => {});
  begin.current = () => {
    const to = wanted.current;
    const both = !to?.plays || !before || (opened && view === "both");
    if (!to || !both || clips.checking || !clips.ready) return;
    clips.group.go(Math.floor(to.time * clips.group.rate() + 1e-3));
    if (to.plays) clips.group.toggle();
    wanted.current = undefined;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the rounds have come
  useEffect(() => begin.current(), [clips.checking, clips.ready, opened, view]);
  const around = (from: number, to: number) => {
    stage.shut();
    clips.around(from, to);
  };
  const play = (time: number) => {
    stage.shut();
    // Where there is a round before, the two are seen side by side at that second.
    if (before) show("both");
    wanted.current = { time, plays: true };
    begin.current();
  };

  const item = film ? (view === "before" ? before : now) : large;
  const shape = ratioOf(item);
  const [way, setWay] = useState<Way>("video");
  const [every, setEvery] = useState<Every>("all");
  const { lanes, pictures } = useLanes(source, item);
  const own = film && view === "before" ? last?.shown?.sheet.sounds : sheet.sounds;
  const tracks = useTracks({
    ...{ clips, source },
    item: view === "both" ? undefined : item,
    sounds: several ? undefined : own,
  });
  const canFrame = item !== undefined && view !== "both" && clips.clipOf(item) !== undefined;
  const marks = pen.write && !decision && view !== "before" && !back;
  const stage = useStage({
    ...{ detail, step, source, clips, bar, pen, draft, update, said },
    item: view === "before" ? undefined : item,
    keys: instead,
    writes: Boolean(marks),
    onOpen: (answer) => {
      if (answer) see(answer);
      setWay("video");
      if (film) setView("now");
    },
  });
  // The keys of the player go through the outro too.
  if (calm) instead.current = done.player;
  // biome-ignore lint/correctness/useExhaustiveDependencies: as he comes to it
  useEffect(() => {
    if (!calm) return;
    stage.shut();
    setView("now");
    setWay("video");
  }, [calm]);
  const arrival = useArrival();
  const heading = useHeading(round);
  const title = sheet.title ?? question(step, sheet);
  const beside = several || finished || Boolean(decision) || Boolean(back);

  // The bar: the second he stands on, or the one his words are on.
  const writing = draft.writing;
  const open = writing?.at.step === step ? writing : undefined;
  const picked = usePicked(open, clips);
  const { topics, asks } = useTopics({
    ...{ step, clips, lanes, update, pen, scenes, writing: open },
    item: marks ? item : undefined,
    names: film
      ? { whole: { name: "The whole film", says: GENERAL }, moment: "This moment" }
      : {
          whole: several
            ? { name: answers.length === 2 ? "Both versions" : "All versions", says: GENERAL }
            : {
                name: triesMoments(sheet) ? "All these moments" : "The whole big moment",
                says: GENERAL,
              },
          one: several ? { name: "This version", says: "From start to end" } : undefined,
          moment: "This second",
        },
  });
  const selected = {
    name: "all of it",
    live: <Now transport={stage.stands?.transport ?? clips.group} rate={clips.rate} />,
    topics,
  };

  /** On a part of the sound: words that are there already are now about it. */
  const onStretch = (part: SoundLane, range: readonly [number, number]) => {
    const place = { at: { step }, part, range };
    if (open) {
      update((d) =>
        d.writing ? { ...d, writing: { ...place, key: d.writing.key, text: d.writing.text } } : d,
      );
    } else pen.write?.(place);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".bar-write")?.focus());
  };
  // A press on a scene is about all of it, until he has words or goes to another place.
  const sceneOpen = open?.range && !open.part && open.on ? open : undefined;
  const aboutId =
    sceneOpen &&
    scenes.find(({ from }) => Math.abs(from - (sceneOpen.range?.[0] ?? -1)) < 0.02)?.id;
  const onScene = (scene: Scene) => {
    if (!marks || !item || stage.on || pen.adding) return;
    if (open && (open.text.trim() || open.also || open.region)) return;
    const { at } = clips.about(item);
    update((d) => writeOn(d, aboutScene(at, spanOf(scene, clips.group)), true));
  };
  const starts = sceneOpen && !sceneOpen.text.trim() ? sceneOpen.range?.[0] : undefined;
  const left = useStanding(
    clips.group,
    ({ playing, wanted }) =>
      starts !== undefined && (playing || wanted !== Math.ceil(starts * clips.group.rate() - 1e-6)),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: as he goes away from it
  useEffect(() => {
    if (left && item) update((d) => writeOn(d, clips.about(item), true));
  }, [left]);

  const onPin = (pin: Pin) => {
    stage.shut();
    if (stage.door.pairs.has(pin.note.id)) return stage.door.openPair(pin.note.id);
    const result = came.find(({ key }) => key === pin.note.id);
    if (result) return play(result.time);
    // One that is only here is opened again; what the team has is seen and heard.
    if (pin.tone === "his") return clips.onPin(pin);
    const at = aroundOf({ time: pin.from, range: pin.note.where.range });
    if (at) around(...at);
  };

  const versions = several && (
    <ul ref={list} className="versions-list" aria-label="The versions">
      {items.map((one, i) => {
        const answer = answers.find(({ id }) => id === one.answer);
        if (!answer) return null;
        const mine = pick === answer.id && !of.decision;
        return (
          <li key={one.key}>
            <button
              type="button"
              id={`pick-${answer.id}`}
              className="bare version-one"
              aria-current={large?.key === one.key}
              aria-pressed={pick === answer.id}
              aria-keyshortcuts={String(i + 1)}
              // The keyboard stays the player's, so that Space plays what he took.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => (onPick ? take(answer.id) : see(answer.id))}
            >
              <StripClip
                src={of.url(one.path)}
                group={clips.group}
                at={clips.rest(one) ? (one.media?.seconds ?? 0) * REST_AT : 0}
              />
              <span>
                <strong dir="auto">{answer.title}</strong>
                <small dir="auto">{answer.line}</small>
                {answer.weak && <small dir="auto">Not sure: {answer.weak}</small>}
                {mine && (
                  <em>
                    <Icon name="done" />
                    Your pick
                  </em>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  const words = (
    <>
      {sheet.title && (sheet.ask || triesMoments(sheet)) && (
        <p className="see-p">{question(step, sheet)}</p>
      )}
      {sheet.say && <Say key={round} text={sheet.say} />}
      {sheet.weak && (
        <p className="see-quiet" dir="auto">
          <strong>Not sure yet:</strong> {sheet.weak}
        </p>
      )}
    </>
  );

  return (
    <>
      <Page
        wide={!beside}
        done={calm}
        see={
          <>
            <div
              className="see-card"
              data-tall={shape < 0.8 ? "" : undefined}
              {...arrival}
              data-both={film && view === "both" && before ? "" : undefined}
              style={
                { "--ratio": shape, "--n": view === "both" && before ? 2 : 1 } as CSSProperties
              }
            >
              {items.map((one) => (
                <div key={one.key} className="see-one" data-on={inView(one) ? "" : undefined}>
                  {clips.picture(one, undefined, asks?.picture && one === item)}
                  {view === "both" && before && <span className="see-name">{one.title}</span>}
                </div>
              ))}
              {calm && <Worn done={done} />}
            </div>
            {calm && detail.finished && (
              <div className="done-play" style={{ "--ratio": shape } as CSSProperties}>
                <TimeLine clips={{ ...clips, group: done.player }} name="the film" bare>
                  <AfterFilm done={done} />
                </TimeLine>
              </div>
            )}
            {item && clips.moving && !calm && (
              <Frames
                key={item.key}
                {...{ clips, item, source, pictures }}
                open={way === "frames" && canFrame}
                {...{ every, scenes }}
                picked={picked}
                onPick={marks ? () => pen.write?.(clips.about(item)) : undefined}
                onShut={() => setWay("video")}
              />
            )}
            {stage.view}
            {clips.moving && !calm && (
              <div className="see-over">
                <Ways
                  way={canFrame ? way : "video"}
                  onWay={(next) => {
                    if (stage.on) stage.door.shut();
                    setWay(next);
                  }}
                  disabled={!canFrame}
                  more={view === "now" ? stage.tabs : undefined}
                />
                {way === "frames" && canFrame && !stage.on && (
                  <Which {...{ clips, every, scenes }} item={item} onEvery={setEvery} />
                )}
                {bar && pen.adding && item ? (
                  <Adding
                    group={clips.group}
                    onAdd={() => pen.write?.(clips.about(item))}
                    onDone={() => {
                      bar.addPlaces(false);
                      document.querySelector<HTMLElement>(".bar-write")?.focus();
                    }}
                  />
                ) : stage.on ? (
                  stage.over
                ) : (
                  before && now && <Rounds {...{ before, now, view, show }} />
                )}
              </div>
            )}
          </>
        }
      >
        {beside ? (
          <Head page={props} of={of} said={!finished}>
            {calm ? (
              <DonePage page={props} sheet={sheet} heading={heading} done={done} ratio={shape} />
            ) : finished ? (
              <>
                <h1 ref={heading} tabIndex={-1}>
                  Your film is done.
                </h1>
                <Button
                  className="done-export"
                  onClick={() => {
                    bar?.close();
                    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
                  }}
                >
                  Export
                </Button>
              </>
            ) : (
              <>
                {several && (
                  <p className="see-n">{`${answers.findIndex(({ id }) => id === large?.key) + 1} of ${answers.length}`}</p>
                )}
                <h1 ref={heading} tabIndex={-1} className="see-title" dir="auto">
                  {several ? parted(title)[0] : title}
                </h1>
                {versions}
                {words}
              </>
            )}
          </Head>
        ) : (
          <>
            <Head page={props} of={of}>
              <h1 ref={heading} tabIndex={-1} className="sr-only">
                {title}
              </h1>
            </Head>
            <About doubt={Boolean(sheet.weak)} name="About it">
              <h2 dir="auto">{title}</h2>
              {words}
            </About>
          </>
        )}
      </Page>
      <div className="step-dock">
        {!calm && (
          <Player
            {...{ clips, item, scenes, lanes, pictures, onPin }}
            name={film ? "The film" : "The big moment"}
            pins={pinsOf({ own: clips.pins, came: finished ? [] : came, said })}
            selected={clips.selected}
            onPins={(pins) => {
              bar?.look();
              pointOut(pins.map(({ note }) => note.id));
            }}
            stands={stage.stands}
            chips={view === "before" ? undefined : stage.chips}
            onScene={onScene}
            about={aboutId}
            tracks={stage.stands || view === "both" ? undefined : tracks}
            stretches={stretchesOf(said, round, open)}
            onStretch={marks ? onStretch : undefined}
            onPlayStretch={({ from, to }) => around(from, to)}
            asks={asks?.sound}
            keys={{ rounds: Boolean(before), frames: Boolean(canFrame && marks) }}
          />
        )}
        <StepBar
          around={around}
          bar={back ? undefined : bar}
          {...{ detail, back }}
          selected={stage.selected ?? selected}
          actions={[]}
          others={stage.others}
          door={stage.door}
          online={props.online}
          asks={finished ? "Ask for one more change" : "Ask, or say what to change"}
          closed={finished ? "You can still ask for one more change" : undefined}
          see={({ answer, time }) => {
            if (answer !== undefined) see(answer);
            // The round before has its own way beside this one, so this plays the film alone.
            const place = stage.door.pairs.size > 0 ? aroundOf({ time }) : undefined;
            if (place) {
              show("now");
              around(...place);
            } else if (time !== undefined) play(time);
          }}
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
}

export function filmItem(
  path: string | undefined,
  files: Item["files"],
  round: number,
): Item | undefined {
  return path
    ? { key: `round-${round}`, title: `Round ${round}`, ...held(files, path), round }
    : undefined;
}

/** The words, where the picture has all of the page: a quiet line that opens them over it. */
function About(props: { name: string; doubt: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.focus();
    const press = (event: PointerEvent) => {
      const on = event.target as Node;
      if (!box.current?.contains(on) && !button.current?.contains(on)) setOpen(false);
    };
    addEventListener("pointerdown", press);
    return () => removeEventListener("pointerdown", press);
  }, [open]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape from anything in it
    <div
      className="about"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }}
    >
      {open && (
        <div ref={box} className="about-open" tabIndex={-1}>
          {props.children}
        </div>
      )}
      <button
        ref={button}
        type="button"
        className="bare about-key"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Close" : props.doubt ? "One doubt" : props.name}
      </button>
    </div>
  );
}

function Rounds(props: { before: Item; now: Item; view: View; show(view: View): void }) {
  const { before, now, view, show } = props;
  const ways = [
    ["before", before.title],
    ["now", now.title],
    ["both", "Both"],
  ] as const;
  return (
    <fieldset className="stage-ways rounds">
      <legend className="sr-only">Round</legend>
      {ways.map(([one, title]) => (
        <button
          key={one}
          type="button"
          className="bare"
          aria-pressed={view === one}
          title={one === "both" ? undefined : "0 shows the other one at the same second"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => show(one)}
        >
          {title}
        </button>
      ))}
    </fieldset>
  );
}
