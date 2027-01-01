/**
 * What is judged by eye and ear, playing as one (group.ts): a second is the same second in each clip
 * on screen, and his notes lie on the picture where he marked it. The steps say where each stands.
 */
import type { Box, Note, SheetAnswer, ShownMedia, StepId } from "@framevise/spec";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type Clip, createGroup, type Group } from "../../shared/player/group.ts";
import { command } from "../../shared/player/keys.ts";
import { Screen, type Seen } from "../../shared/player/Screen.tsx";
import { firstFrame, type Scene, sceneBeside } from "../../shared/player/scenes.ts";
import type { Pin } from "../../shared/player/Timeline.tsx";
import type { Player as Playing } from "../../shared/player/transport.ts";
import { useStanding } from "../../shared/player/use-transport.ts";
import { type About, type Mark, placesOf } from "../../shared/review/draft.ts";
import { FileMedia, FileNotice, type Source } from "../../shared/review/Files.tsx";
import { reload } from "../../shared/ui/loads.ts";
import { Telling } from "../../shared/ui/Telling.tsx";
import type { Marked } from "./Area.tsx";
import { Frame } from "./Frame.tsx";
import { type Files, fileOf } from "./files.ts";
import { nameOf } from "./model.ts";
import type { Pen } from "./use-pen.ts";

/** One picture or clip on screen. */
export interface Item {
  key: string;
  /** The answer it stands for; the film stands for none. */
  answer?: string;
  title: string;
  path: string;
  files: Files;
  media: ShownMedia | undefined;
  round: number;
}

export const held = (files: Files, path: string) => ({
  path,
  files,
  media: files.media.find((one) => one.path === path),
});

export const itemsOf = (answers: readonly SheetAnswer[], files: Files, round: number): Item[] =>
  answers.flatMap(({ id, title, file }) =>
    file ? [{ key: id, answer: id, title, ...held(files, file), round }] : [],
  );

/** Where a clip rests before it is played: a moment that tells something, never an empty first frame. */
export const REST_AT = 0.6;

export const isClip = ({ path, files }: Item) => fileOf(files, path).kind === "video";
const sizeOf = ({ media }: Item) => ({ w: media?.w ?? 1920, h: media?.h ?? 1080 });
export const ratioOf = (item: Item | undefined) => {
  const { w, h } = item ? sizeOf(item) : { w: 16, h: 9 };
  return w / h;
};

/** The name of the version that is to take the place of the clip on screen. */
const NEXT = "next";

/** What stands between the key of a comment and the number of a further place of it. */
const MORE = "~";
/** The comment that a place on the picture or the line of time belongs to. */
export const ownKey = (key: string) => key.split(MORE)[0] ?? key;
/** Which of its places it is; the first is 0. */
const placeIn = (key: string) => {
  const more = key.split(MORE)[1];
  return more === undefined ? 0 : Number(more) + 1;
};

/** The second a note is on, or where its stretch begins. */
const startOf = ({ time, range }: Pick<Mark, "time" | "range">) => time ?? range?.[0];

export interface Clips {
  group: Group;
  /** Whether there is anything that plays, and whether it can by now. */
  moving: boolean;
  ready: boolean;
  checking: boolean;
  /** Every clip can be gone through picture by picture. */
  numbered: boolean;
  rate: number;
  /** The clip he hears; none while it is quiet. */
  heard: Item | undefined;
  /** The clip whose sound comes from separate files now: its own is quiet. */
  instead: string | undefined;
  onInstead(key: string | undefined): void;
  /** Hears this one, or nothing when it is the one he hears. */
  onHear(item: Item): void;
  /** Hears the one with this key. */
  hear(key: string): void;
  /** What a note is on: that one at its second, or a place in its picture there. */
  about(item: Item, region?: Box): About;
  /** Its picture or clip, with his marks; `asks` lights it, to mark a part of it. */
  picture(item: Item, over?: ReactNode, asks?: boolean): ReactNode;
  pins: readonly Pin[];
  onPin(pin: Pin): void;
  /** The note that is open in the bar. */
  selected: string | undefined;
  /**
   * The address of the picture that stands for a clip until he plays or goes through it; none once
   * he has, and none for what is no clip.
   */
  rest(item: Item | undefined): string | undefined;
  /** The clip that plays for it, once it can. */
  clipOf(item: Item): Clip | undefined;
  /** What was to take the place of a clip is under it, on the same picture as the clip is. */
  arrived: boolean;
  /** Plays a stretch of seconds, and is then back where he was. */
  around(from: number, to: number): void;
  /** He is about to mark the picture: the clip shows the second that is written. */
  wake(): void;
  /** He has not played it, gone into it or marked anything: he sees all of it, and no second. */
  untouched: boolean;
}

export function useClips(props: {
  step: StepId;
  round: number;
  items: readonly Item[];
  /**
   * The first of them, made anew: it is loaded under that one, and goes along with it. Once it is
   * given as that item itself, it is seen and heard without a stop.
   */
  next?: Item | undefined;
  /** It comes over the one on screen now, before his eyes. */
  comes?: boolean;
  source: Source;
  pen: Pen;
  /** His notes on this step that the engine has, of every round. */
  notes: readonly Note[];
  inView(item: Item): boolean;
  /** The one he hears until he asks for another. */
  first?: string | undefined;
  /** What he writes on when he just starts to write. */
  chosen: string | undefined;
  /** A press on a picture does this; without it, it plays and stops. */
  onPress?: ((item: Item) => void) | undefined;
  /** Brings one that is out of sight. */
  onSeek?: ((item: Item) => void) | undefined;
  /** The time beside it says where it stands, so it shows that picture and rests on no other. */
  timed?: boolean;
  /** They play once by themselves as the page opens, without a sound. */
  begins?: boolean;
  /** What a clip rests on is looked for: a raw screen colour in its middle is passed over. */
  telling?: boolean;
  /** What the up and down arrows go by. */
  scenes?: readonly Scene[] | undefined;
  /** What plays in the place of these clips and has the keys of the player. */
  instead?: RefObject<Playing | undefined> | undefined;
  /** Keys of the step itself; true when it took one. */
  onKey?: ((event: KeyboardEvent) => boolean) | undefined;
}): Clips {
  const { step, round, items, source, pen, inView, chosen, onPress, onSeek } = props;
  const { client, revision, loads, report, film: slug } = source;
  const clips = items.filter(isClip);

  const group = useMemo(() => createGroup(), []);
  const [seen, setSeen] = useState<ReadonlyMap<string, Seen>>(new Map());
  const onSeen = useCallback((path: string, of: string, part: Seen) => {
    const key = `${of} ${path}`;
    setSeen((last) => new Map(last).set(key, { ...last.get(key), ...part }));
  }, []);
  const [elements, setElements] = useState<ReadonlyMap<string, HTMLVideoElement>>(new Map());
  const onElement = useCallback((path: string, element: HTMLVideoElement | null) => {
    setElements((last) => {
      const next = new Map(last);
      if (element) next.set(path, element);
      else next.delete(path);
      return next;
    });
  }, []);
  const factsOf = ({ path }: Item) => seen.get(`${revision} ${path}`)?.facts;
  const { next } = props;
  const settled = (item: Item) => Boolean(factsOf(item) || loads.get(item.path));
  const broken = ({ path }: Item) => ["failed", "unshown"].includes(loads.get(path) ?? "");
  const checking = clips.some((item) => !settled(item));
  const playable = checking ? [] : clips.filter((item) => !broken(item));
  const asClip = (item: Item): Clip | undefined => {
    const video = elements.get(item.path);
    const facts = factsOf(item);
    const rate = facts?.rate ?? 30;
    const frames = facts?.frames ?? Math.round((item.media?.seconds ?? 0) * rate);
    return video && frames > 0 ? { video, rate, frames } : undefined;
  };
  const ready = new Map<string, Clip>();
  for (const item of playable) {
    const clip = asClip(item);
    if (clip) ready.set(item.key, clip);
  }
  const under = next && ready.size > 0 && settled(next) && !broken(next) && asClip(next);
  if (under) ready.set(NEXT, under);
  // It compares what it is given with what it has: the same clips are no change.
  useEffect(() => group.set(ready));
  useEffect(() => () => group.set(new Map()), [group]);
  const rate = Math.max(1, ...[...ready.values()].map((clip) => clip.rate));
  const stands = () => group.stands(NEXT);
  const arrived = useSyncExternalStore(group.subscribe, stands, stands);
  const numbered = ready.size > 0 && playable.every((item) => factsOf(item)?.exact);

  const [asked, setAsked] = useState<string>();
  const [quiet, setQuiet] = useState(false);
  const [apart, onInstead] = useState<string>();
  const sounding = clips.filter((item) => item.media?.sound !== false && inView(item));
  const leads = sounding.find(({ key }) => key === (asked ?? props.first)) ?? sounding[0];
  useEffect(() => group.lead(leads?.key), [group, leads?.key]);
  /** They go by themselves, until their end or until he does something. */
  const [itself, setItself] = useState(false);
  const runs = useStanding(group, ({ playing }) => playing);
  useEffect(() => {
    if (!runs) setItself(false);
  }, [runs]);
  const began = useRef<number>(undefined);
  const there = !checking && ready.size > 0;
  const { begins } = props;
  useEffect(() => {
    if (began.current === round) return;
    // He wrote before they were there: they do not begin under his hands later either.
    if (!begins) began.current = round;
    if (!begins || !there) return;
    const start = () => {
      // Where nobody sees the window they wait until somebody does.
      if (document.hidden || began.current === round) return;
      began.current = round;
      const { wanted, playing, frames } = group.current();
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (calm || playing || wanted > 0) return;
      group.around(0, frames - 1);
      setItself(true);
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => document.removeEventListener("visibilitychange", start);
  }, [there, begins, round, group]);
  const heard = quiet || itself ? undefined : leads;

  /** The note in the bar, when it is on what is watched here. */
  const open = pen.open?.at.step === step ? pen.open : undefined;
  const openKey = open?.key;
  const own = pen.marks.filter(({ key, at }) => at.step === step && key !== openKey);
  const each = [
    ...[...own, ...(open ? [open] : [])].map((mark) => ({ mark, round })),
    ...props.notes.map((note) => ({
      mark: { key: note.id, text: note.text, ...note.where, at: note.where.at ?? { step } },
      round: note.where.at?.round ?? round,
    })),
  ];
  // A comment in several places lies in each of them, with its one number.
  const all = each.flatMap(({ mark, round }) => [
    { mark, round },
    ...placesOf(mark)
      .slice(1)
      .map((place, i) => ({ mark: { ...mark, ...place, key: `${mark.key}${MORE}${i}` }, round })),
  ]);
  const lies = (item: Item) =>
    all.filter((one) => one.round === item.round && one.mark.at.answer === item.answer);
  // Counted in the order one meets them: by their second, over all that is on screen.
  const order = items
    .flatMap((item) => lies(item).map((one) => ({ ...one, item })))
    .sort((a, b) => (startOf(a.mark) ?? -1) - (startOf(b.mark) ?? -1));
  // Those that wait have the numbers of his list; those the team has are counted on after them.
  const numbered_ = new Map(pen.numbers);
  const numberOf = { get: (key: string) => numbered_.get(ownKey(key)) };
  let last = Math.max(0, ...pen.numbers.values());
  for (const { mark } of order) {
    const key = ownKey(mark.key);
    if (!numbered_.has(key)) numbered_.set(key, ++last);
  }
  /** Those whose second is on screen, as one word, so that playing draws nothing anew. */
  const near = useStanding(group, ({ wanted }) =>
    order
      .filter(({ mark: { time } }) => {
        const past = time === undefined ? 0 : wanted / group.rate() - time;
        return past > -0.04 && past < 0.6;
      })
      .map(({ mark }) => mark.key)
      .join(" "),
  ).split(" ");

  const frameOf = (seconds: number) => Math.floor(seconds * group.rate() + 1e-3);
  const go = (mark: Mark, item: Item) => {
    if (!inView(item)) onSeek?.(item);
    const start = startOf(mark);
    if (start !== undefined) group.go(frameOf(start));
    else group.pause();
  };
  const alone = (item: Item) => !item.answer || items.length === 1;
  /**
   * The second it stands on: one clip alone is judged by its seconds, the first of them too. Of
   * several side by side it is all of one, until he has gone into it.
   */
  const aboutIt = (item: Item, region?: Box): About => {
    const second = isClip(item) && ready.has(item.key) ? group.seconds(item.key) : undefined;
    const time = second !== undefined && (region || alone(item) || second > 0) ? second : undefined;
    return {
      at: item.answer ? { step, answer: item.answer } : { step },
      ...(time === undefined ? {} : { time }),
      ...(region ? { region } : {}),
      on: nameOf(item.answer && item.title, time),
    };
  };
  // Until he plays or goes through it, a clip rests on a telling picture; the time says the start.
  const moves = useStanding(group, ({ wanted, playing }) => (playing || wanted > 0 ? "yes" : ""));
  /** The round that he has gone into. */
  const [into, setInto] = useState<number>();
  const goes = (moves !== "" && !itself) || (open !== undefined && startOf(open) !== undefined);
  useEffect(() => {
    if (goes) setInto(round);
  }, [goes, round]);
  const untouched = props.timed === true && !goes && into !== round;
  // He just starts to write: on the film, on the one that is large, or on his pick.
  pen.chosen.current = () => {
    // On a second with nothing picked, it is the one he hears.
    const item =
      items.find(({ key }) => key === chosen) ?? (group.current().wanted > 0 ? leads : undefined);
    if (item?.round !== round) return undefined;
    // He had not gone to this second himself, so his words are not on it.
    if (itself) group.go(0);
    else group.pause();
    // The first second is one of many to him, until he has been to it.
    if (untouched && alone(item) && isClip(item) && group.current().wanted === 0) {
      return { at: { step } };
    }
    const about = aboutIt(item);
    // What he writes on is what he sees: the picture that stood for all of it goes.
    if (about.time !== undefined) wake();
    return about;
  };
  pen.goTo.current = (time) => {
    group.go(frameOf(time));
    wake();
  };
  // A note opened from the bar brings its picture and its second with it.
  const follow = useRef<() => void>(() => {});
  follow.current = () => {
    const item = open && items.find((one) => one.round === round && one.answer === open.at.answer);
    const start = open && startOf(open);
    if (!item || start === undefined) return;
    if (Math.abs(group.seconds(item.key) - start) > 0.02) go(open, item);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each note
  useEffect(() => follow.current(), [openKey]);

  const run = useRef<(event: KeyboardEvent) => void>(() => {});
  run.current = (event) => {
    const at = document.activeElement;
    const tag = at?.tagName.toLowerCase() ?? "body";
    const chord = event.ctrlKey || event.metaKey || event.altKey;
    if (event.defaultPrevented || chord || tag === "textarea") return;
    // Letters are his notes, so that he can just start to write.
    if (/^\p{L}$/u.test(event.key) || props.onKey?.(event) || clips.length === 0) return;
    const plays = props.instead?.current ?? group;
    // In the panel and in a list the arrows go through what is there.
    const up = event.key === "ArrowUp";
    if ((up || event.key === "ArrowDown") && props.scenes?.length && !at?.closest(".side")) {
      const next = sceneBeside(props.scenes, plays.current().wanted, rate, up ? -1 : 1);
      if (next) plays.go(firstFrame(next, rate));
      return event.preventDefault();
    }
    const type = at instanceof HTMLInputElement ? { type: at.type } : {};
    const told = command({ key: event.key, shift: event.shiftKey, chord, tag, ...type });
    if (!told) return;
    if (told.do === "toggle" && !event.repeat) plays.toggle();
    else if (told.do === "step") plays.step(told.by * (told.second ? Math.round(rate) : 1));
    else if (told.do === "first") plays.go(0);
    else if (told.do === "last") plays.go(plays.current().frames - 1);
    else return;
    event.preventDefault();
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => run.current(event);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  const [woken, setWoken] = useState(false);
  useEffect(() => {
    if (moves) setWoken(true);
  }, [moves]);
  const wake = () => setWoken(true);
  /** A mark at the very start is read on the very start. */
  const marked = all.some(({ mark }) => mark.region && (mark.time ?? 1) < 0.6);
  const rest = (item: Item | undefined) => {
    const seconds = item?.media?.seconds;
    if (!item || props.timed || woken || moves || marked || !isClip(item) || !seconds)
      return undefined;
    return `${client.mediaUrl(slug, item.path, revision)}#t=${(seconds * REST_AT).toFixed(2)}`;
  };

  /** The picture he pressed on: a drag from there marks that one, however the clip went on. */
  const pressed = useRef(0);
  const picture = (item: Item, over?: ReactNode, asks?: boolean) => {
    const { key, path, title, media } = item;
    const clip = isClip(item);
    const file = fileOf(item.files, path);
    const marks = lies(item).flatMap(({ mark }): Marked[] =>
      mark.region && (near.includes(mark.key) || (mark.key === openKey && !mark.also))
        ? [
            {
              key: mark.key,
              number: numberOf.get(mark.key) ?? 1,
              region: mark.region,
              text: mark.text,
              open: ownKey(mark.key) === openKey,
            },
          ]
        : [],
    );
    return (
      <Frame
        key={key}
        size={sizeOf(item)}
        marks={marks}
        onHold={() => {
          wake();
          const { playing, wanted } = group.current();
          pressed.current = wanted;
          // Where a press takes one of several, the others go on.
          if (playing && !onPress) group.pause();
          return playing;
        }}
        asks={asks}
        onArea={(key, region) => pen.area(placeIn(key), region)}
        onLet={() => {
          if (!group.current().playing) group.toggle();
        }}
        onPress={(wasPlaying) => {
          if (pen.adding) {
            group.go(pressed.current);
            pen.write?.(aboutIt(item));
          } else if (onPress) onPress(item);
          else if (!wasPlaying && clip) group.toggle();
        }}
        onPlace={
          pen.write && item.round === round
            ? (box) => {
                group.go(pressed.current);
                pen.write?.(aboutIt(item, box));
                requestAnimationFrame(() =>
                  document.querySelector<HTMLElement>(".bar-write")?.focus(),
                );
              }
            : undefined
        }
        onMark={(id) => {
          const mark = lies(item).find((one) => one.mark.key === id)?.mark;
          if (!mark) return;
          go(mark, item);
          const mine = own.find((one) => one.key === ownKey(mark.key));
          if (mine) pen.edit(mine);
        }}
      >
        {clip ? (
          <>
            {(item === items[0] && next ? [next, item] : [item]).map((one) => (
              <Screen
                key={client.mediaUrl(slug, one.path, revision)}
                client={client}
                film={slug}
                file={fileOf(one.files, one.path)}
                label={item.answer ? `Clip: ${title}` : `The film, ${title}`}
                revision={revision}
                active={inView(item)}
                under={one !== item}
                comes={one !== item && props.comes === true}
                muted={one !== item || heard?.key !== key || apart === key}
                report={report}
                onSeen={onSeen}
                onElement={onElement}
              />
            ))}
            {props.comes && next && item === items[0] && <span className="screen-edge" />}
            <FileNotice load={loads.get(path)} />
            {rest(item) && props.telling && (
              <span className="rest-frame">
                <Telling
                  src={client.mediaUrl(slug, path, revision)}
                  clip={{ seconds: media?.seconds }}
                  whole
                  onNothing={() => setWoken(true)}
                />
              </span>
            )}
            {rest(item) && !props.telling && (
              <video
                className="rest-frame"
                src={rest(item)}
                crossOrigin="anonymous"
                muted
                playsInline
                preload="auto"
                tabIndex={-1}
                aria-hidden="true"
                onError={reload}
              />
            )}
          </>
        ) : (
          <FileMedia file={file} source={source} alt={`Picture: ${title}`} />
        )}
        {media?.sound === false && clip && <span className="sr-only">This clip has no sound.</span>}
        {over}
      </Frame>
    );
  };

  const pins = order.flatMap(({ mark, item }): Pin[] => {
    const from = startOf(mark);
    if (from === undefined || !inView(item) || !(mark.text.trim() || mark.also)) return [];
    const { key: id, text, time, range } = mark;
    const where = range ? { range: [...range] as [number, number] } : { time };
    const note: Note = { id, kind: "frame", where, text, state: "open" };
    const tie = mark.also || id !== ownKey(id) ? { tie: ownKey(id) } : {};
    return [
      { note, number: numberOf.get(id) ?? 1, from, ...tie, ...(range ? { to: range[1] } : {}) },
    ];
  });

  return {
    ...{ group, checking, numbered, rate, heard, picture, pins, selected: openKey, rest, wake },
    untouched,
    around: (from, to) => {
      wake();
      group.around(Math.max(0, frameOf(from)), frameOf(to));
    },
    clipOf: ({ key }) => ready.get(key),
    arrived,
    moving: clips.length > 0,
    ready: ready.size > 0,
    onHear: ({ key }) => {
      setItself(false);
      setQuiet(heard?.key === key);
      setAsked(key);
    },
    hear: (key) => {
      setItself(false);
      setQuiet(false);
      setAsked(key);
    },
    about: aboutIt,
    ...{ instead: apart, onInstead },
    onPin: ({ note }) => {
      const at = order.find(({ mark }) => mark.key === note.id);
      if (!at) return;
      go(at.mark, at.item);
      const mine = own.find(({ key }) => key === ownKey(note.id));
      if (mine) pen.edit(mine);
    },
  };
}
