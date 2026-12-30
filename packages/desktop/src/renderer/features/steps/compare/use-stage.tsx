/**
 * The stage beside the film itself: the versions of a place, large and side by side, or a place in
 * the round before and in this one. It is there only while he looks at them; the second of the film, the line of time and the talk stay.
 */
import type { Idea, RoomFilmResponse, StepId } from "@framevise/spec";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { Player as Playing } from "../../../shared/player/transport.ts";
import { useStanding } from "../../../shared/player/use-transport.ts";
import { type Draft, isWhole, says, type Update } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { Icon } from "../../../shared/ui/index.ts";
import { reload } from "../../../shared/ui/loads.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import { second } from "../../../shared/words.ts";
import type { Main, Selected } from "../parts/StepBar.tsx";
import { type Said, takenOf } from "../talk.ts";
import type { Item } from "../use-clips.tsx";
import { type Clips, ratioOf } from "../use-clips.tsx";
import type { BarState, Pen } from "../use-pen.ts";
import { Board, type Card } from "./Board.tsx";
import { groupsOf, nameTakes, pickedTakes, pickTake, takenTakes } from "./choices.ts";
import { Hear, Line, mediaOf, PairWays, pairCards, pairParts, usePairWay } from "./Pair.tsx";
import { keyOf, type Numbered, placeAt, placesOn, setsOf } from "./sets.ts";
import { Takes } from "./Takes.tsx";
import { asFilm, type Part, type Stands, useTogether } from "./use-together.ts";

/** What the talk needs to open something large. */
export interface Door {
  /** The idea that is on the stage now. */
  now: ReadonlySet<string>;
  open(idea: Idea): void;
  /** The comments whose place there is before and after, and the one that is open. */
  pairs: ReadonlySet<string>;
  pair: string | undefined;
  openPair(note: string): void;
  /** The voices and songs that this round came with. */
  takes?: { label: string; on: boolean; open(): void } | undefined;
  shut(): void;
}

/** A sign on the line of time that a place has versions. */
export interface Chip {
  key: string;
  from: number;
  count: number;
  label: string;
  on: boolean;
  onPress(): void;
}

export interface Tab {
  label: string;
  on: boolean;
  onPress(): void;
}

export interface Stage {
  /** Beside Video and Frames, where there is something to hold against each other. */
  tabs: readonly Tab[];
  on: boolean;
  view: React.ReactNode;
  /** What stands at the right, over it. */
  over: React.ReactNode;
  stands: Stands | undefined;
  selected: Selected | undefined;
  others: Main | undefined;
  chips: readonly Chip[];
  door: Door;
  shut(): void;
}

const COUNTS = ["None", "This one plays alone", "Both play together", "All three play together"];

export function useStage(props: {
  detail: RoomFilmResponse;
  step: StepId;
  item: Item | undefined;
  source: Source;
  clips: Clips;
  /** The keys of the page go to what plays now. */
  keys: RefObject<Playing | undefined>;
  bar: BarState | undefined;
  pen: Pen;
  draft: Draft;
  update: Update;
  said: readonly Said[];
  /** He can write and pick here. */
  writes: boolean;
  /** Another way to look at the film is opened: that one goes. */
  onOpen(answer: string | undefined): void;
}): Stage {
  const { detail, step, item, source, clips, bar, pen, draft, update, said, writes } = props;
  const places = useMemo(() => placesOn(detail, step, item?.answer), [detail, step, item?.answer]);
  const [opened, setOpened] = useState<{ place: string; set: number }>();
  const [compared, setCompared] = useState<string>();
  const pairs = detail.pairs ?? [];
  const pair = compared && !opened ? pairs.find(({ note }) => note === compared) : undefined;
  const two = useMemo(() => pair && pairParts(detail, pair), [detail, pair]);
  const [pairWay, setPairWay] = usePairWay();
  const place = opened && places.find((one) => keyOf(one) === opened.place);
  const sets = place ? setsOf(place, detail.talk) : [];
  const set = sets[Math.min(opened?.set ?? 0, sets.length - 1)] ?? [];

  const row = detail.gates.find(({ gate }) => gate.stage === step)?.submission;
  const takes = row?.shown?.sheet.takes;
  const [listens, setListens] = useState(false);
  const [hears, setHears] = useState<string>();

  const shut = () => {
    setListens(false);
    setOpened(undefined);
    setCompared(undefined);
  };
  const { group } = clips;

  // What he takes, and what he took before.
  const writing = draft.writing?.at.step === step ? draft.writing : undefined;
  const all = place?.versions ?? [];
  const picked = writing?.at.use ? all.find(({ id }) => id === writing.at.idea)?.id : undefined;
  const taken = takenOf(all, said) ?? place?.taken;

  const of = pair
    ? `pair ${pair.note}`
    : place && opened
      ? `${opened.place} ${set[0]?.number ?? 0}`
      : undefined;
  const versions = set.flatMap(({ idea }): Part[] =>
    idea.seconds === undefined
      ? []
      : [
          {
            ...{ key: idea.id, path: idea.file, seconds: idea.seconds },
            sound: idea.sound !== false,
          },
        ],
  );
  const parts = two?.parts ?? versions;
  const sounding = set.find(({ idea }) => idea.id === (picked ?? taken) && idea.sound !== false);
  const together = useTogether({
    ...{ of, parts, source, rate: clips.rate },
    first: clips.heard
      ? (sounding?.idea.id ??
        parts.findLast(({ sound }) => pair && sound)?.key ??
        parts.find(({ sound }) => sound)?.key)
      : undefined,
  });

  const from = two?.from ?? place?.from ?? 0;
  /** Back to the film, on the second that he saw last. */
  const back = (frame?: number) => {
    const now = together.group.current().wanted / together.group.rate();
    group.go(frame ?? Math.round((from + now) * group.rate()));
    clips.wake();
    shut();
  };
  const latest = useRef({ back });
  latest.current = { back };
  const film = useMemo(
    () =>
      asFilm({
        ...{ clips: together.group, film: group, from },
        leave: (frame) => latest.current.back(frame),
      }),
    [together.group, group, from],
  );
  const plays = parts.length > 0;
  const stands: Stands | undefined =
    (place || pair) && plays
      ? {
          transport: film,
          ready: together.ready,
          loud: together.heard !== undefined,
          silent: !parts.some(({ sound }) => sound),
          onMute: () =>
            together.hear(
              together.heard === undefined ? parts.find(({ sound }) => sound)?.key : undefined,
            ),
        }
      : undefined;
  props.keys.current = stands?.transport;

  // The film is asked for by something else on the page: then it is the film again.
  const filmPlays = useStanding(group, (p) => p.playing);
  useEffect(() => {
    if (!filmPlays) return;
    setListens(false);
    setOpened(undefined);
    setCompared(undefined);
  }, [filmPlays]);

  /** Where the small ones stand as he presses, for the large ones to come out of. */
  const origin = (key: string) => {
    const small = document.querySelector<HTMLElement>(
      `.side [data-idea="${CSS.escape(key)}"] .idea-picture`,
    );
    const own = small?.getBoundingClientRect();
    const thread = small?.closest(".side-thread")?.getBoundingClientRect();
    if (own && thread && own.bottom > thread.top && own.top < thread.bottom) return own;
    return document.querySelector(".see-one[data-on]")?.getBoundingClientRect();
  };

  const open = (one: (typeof places)[number], at: number) => {
    if (group.current().playing) group.toggle();
    props.onOpen(one.answer);
    setListens(false);
    setCompared(undefined);
    setOpened({ place: keyOf(one), set: at });
  };
  const openPair = (note: string) => {
    if (group.current().playing) group.toggle();
    props.onOpen(undefined);
    setListens(false);
    setOpened(undefined);
    setCompared(note);
  };
  const openTakes = () => {
    if (group.current().playing) group.toggle();
    props.onOpen(undefined);
    setOpened(undefined);
    setCompared(undefined);
    setListens(true);
  };
  const openPlace = (one: (typeof places)[number], idea?: string) => {
    const sets = setsOf(one, detail.talk);
    // The newest wait for him; the one he took comes first only where nothing newer came since.
    const newest = said.findLastIndex(
      (some) =>
        some.kind === "answer" &&
        some.answer.ideas?.some(({ id }) => one.versions.some((own) => own.id === id)),
    );
    const wanted = idea ?? takenOf(one.versions, said.slice(newest + 1));
    const at = sets.findIndex((some) => some.some(({ idea }) => idea.id === wanted));
    open(one, at < 0 ? sets.length - 1 : at);
  };

  /** One press takes it into the field, another lets it go; the words that are there stay. */
  const pick = ({ idea }: Numbered) => {
    const at = { step, idea: idea.id };
    together.hear(clips.heard && idea.sound !== false ? idea.id : together.heard);
    update((d) => {
      const { writing, ...rest } = d;
      const own = writing && all.some(({ id }) => id === writing.at.idea);
      if (own && writing.at.use && writing.at.idea === idea.id) {
        return writing.text.trim() ? { ...rest, writing: { ...writing, at } } : rest;
      }
      const free = !writing || own || !says(writing) || isWhole(writing);
      const words = free ? writing : undefined;
      const kept = free ? rest : { ...rest, marks: [...(rest.marks ?? []), writing] };
      return {
        ...kept,
        writing: {
          ...{ key: words?.key ?? `mark-${crypto.randomUUID()}`, text: words?.text ?? "" },
          ...{ at: { ...at, use: true }, on: idea.title },
        },
      };
    });
    bar?.look();
  };

  // His first letter is about the one he took, or the one he hears.
  const about = set.find(({ idea }) => idea.id === (picked ?? together.heard)) ?? set[0];
  if (place && about) {
    pen.chosen.current = () => ({ at: { step, idea: about.idea.id }, on: about.idea.title });
  }
  // Between two rounds it is about the second that he sees of them.
  const own = pen.chosen.current;
  if (pair && plays) {
    pen.chosen.current = () => {
      together.group.pause();
      group.go(film.current().wanted);
      return own?.();
    };
  }

  const listening = takes && listens && !place && !pair ? takes : undefined;
  const choice = listening ? pickedTakes(draft, step, listening) : {};
  // Of the voices and songs it is about the one he hears, or the one he picked.
  const heard = listening?.find(({ id }) => id === (hears ?? Object.values(choice)[0]));
  if (heard) pen.chosen.current = () => ({ at: { step, take: heard.id }, on: heard.title });

  const press = useRef<(event: KeyboardEvent) => void>(() => {});
  press.current = (event) => {
    if (
      (!place && !pair && !listening) ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.repeat
    )
      return;
    const on = event.target as HTMLElement;
    const field = on instanceof HTMLTextAreaElement ? on : undefined;
    if (event.key === "Escape") {
      if (field || on.closest("[role=menu], .about, .player-help")) return;
      if (listening) shut();
      else back();
    } else {
      if (!place) return;
      // A digit among words is a digit.
      if ((field && field.value !== "") || on.closest("input:not([type=range]), select")) return;
      const one = sets.flat().find(({ number }) => String(number) === event.key);
      if (!one || !writes) return;
      const at = sets.findIndex((some) => some.includes(one));
      if (opened && at !== opened.set) setOpened({ ...opened, set: at });
      pick(one);
    }
    event.preventDefault();
    event.stopPropagation();
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => press.current(event);
    addEventListener("keydown", listen, true);
    return () => removeEventListener("keydown", listen, true);
  }, []);

  const { w = 16, h = 9 } = set[0]?.idea ?? {};
  const cards = set.map(({ number, idea }): Card => {
    const mine = picked === idea.id;
    return {
      key: idea.id,
      picked: mine,
      left: picked !== undefined && !mine,
      picture: (
        <>
          <button
            type="button"
            className="bare board-pick"
            aria-pressed={mine}
            aria-keyshortcuts={String(number)}
            aria-label={`${mine ? "Leave" : "Pick"} version ${number}, ${idea.title}`}
            disabled={!writes}
            // The keyboard stays the player's, so that Space plays what he took.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => pick({ number, idea })}
          >
            {idea.seconds === undefined ? (
              <Picture
                src={source.client.mediaUrl(source.film, idea.file, source.revision)}
                alt=""
              />
            ) : (
              <video
                ref={together.element(idea.id)}
                src={source.client.mediaUrl(source.film, idea.file, source.revision)}
                crossOrigin="anonymous"
                muted={together.heard !== idea.id}
                playsInline
                preload="auto"
                tabIndex={-1}
                onError={reload}
              />
            )}
          </button>
          {idea.seconds !== undefined && idea.sound !== false && (
            <Hear {...{ together }} of={idea.id} name={idea.title} />
          )}
        </>
      ),
      words: (
        <>
          <span className="board-number" aria-hidden="true">
            {number}
          </span>
          <b dir="auto" title={idea.title}>
            {idea.title}
          </b>
          {taken === idea.id ? (
            <span className="board-yours">
              <Icon name="done" />
              Yours
            </span>
          ) : (
            idea.suggested && <span className="board-would">Director’s pick</span>
          )}
        </>
      ),
    };
  });

  const newest = sets.at(-1)?.[0]?.idea;
  const chips = places.flatMap((one): Chip[] =>
    one.from === undefined
      ? []
      : [
          {
            ...{ key: keyOf(one), from: one.from, count: one.versions.length },
            label: `${one.versions.length} versions at ${second(one.from)}, open them`,
            on: place === one,
            onPress: () => (place === one ? back() : openPlace(one)),
          },
        ],
  );
  const door: Door = {
    now: new Set(place ? set.map(({ idea }) => idea.id) : []),
    open: (idea) => {
      const one = detail.places?.find(({ versions }) => versions.some(({ id }) => id === idea.id));
      if (one) openPlace(one, idea.id);
    },
    pairs: new Set(pairs.map(({ note }) => note)),
    pair: pair?.note,
    openPair,
    takes: takes && {
      label: nameTakes(groupsOf(takes)),
      on: listening !== undefined,
      open: openTakes,
    },
    shut: () => (listening ? shut() : back()),
  };
  const standing = useStanding(group, ({ wanted }) => {
    const one = placeAt(places, wanted / group.rate());
    return one ? keyOf(one) : "";
  });
  const here = place ?? places.find((one) => keyOf(one) === standing);
  const count = here?.versions.length ?? 0;
  /** One of them is there only while the film stands where it has something. */
  const tabs: Tab[] = [
    // Two rounds have their own place in the film: the versions of another are not offered there.
    ...(here && !pair
      ? [
          {
            label: count === 1 ? "1 version" : `${count} versions`,
            on: place !== undefined,
            onPress: () => (place ? back() : openPlace(here)),
          },
        ]
      : []),
    ...(pair && two ? [{ label: "Before and after", on: true, onPress: () => back() }] : []),
    ...(takes
      ? [
          {
            label: nameTakes(groupsOf(takes)),
            on: listening !== undefined,
            onPress: () => (listening ? shut() : openTakes()),
          },
        ]
      : []),
  ];
  if (listening) {
    return {
      ...{ on: true, stands: undefined, door, shut, others: undefined, chips },
      tabs,
      selected: heard && { name: `“${heard.title}”` },
      view: (
        <section className="compare" aria-label="Voices and songs">
          <Takes
            {...{ takes: listening, source }}
            media={row?.shown?.media ?? []}
            keys
            version={source.revision}
            taken={takenTakes(listening, row?.taken, said, row?.shown?.round ?? 1)}
            picked={choice}
            onPlay={() => {
              if (group.current().playing) group.toggle();
            }}
            onHear={({ id }) => setHears(id)}
            onPick={
              writes
                ? (take) => {
                    setHears(take.id);
                    update((d) => pickTake(d, step, take, listening));
                    bar?.look();
                  }
                : undefined
            }
          />
        </section>
      ),
      over: undefined,
    };
  }
  if (pair && two) {
    const { w, h } = mediaOf(detail, pair.after.path) ?? {};
    return {
      ...{ on: true, stands, door, shut, others: undefined, selected: undefined },
      tabs,
      view: (
        <section className="compare" aria-label="Before and after">
          <Board
            name="Before and after"
            waits={!together.seen}
            ratio={ratioFrom(w, h, item)}
            cards={pairCards({ pair, together, source, parts })}
            line={pairWay === "line" ? <Line /> : undefined}
            origin={() => document.querySelector(".see-one[data-on]")?.getBoundingClientRect()}
          />
        </section>
      ),
      over: <PairWays way={pairWay} onWay={setPairWay} />,
      chips,
    };
  }
  return {
    on: place !== undefined,
    tabs,
    view: place && opened && (
      <section
        className="compare"
        aria-label={
          place.from === undefined || place.to === undefined
            ? "Versions of it"
            : `Versions of ${second(place.from)} to ${second(place.to)}`
        }
      >
        <Board
          name="The versions"
          waits={!together.seen}
          ratio={ratioFrom(w, h, item)}
          cards={cards}
          origin={origin}
        />
      </section>
    ),
    over: place && opened && (
      <Sets sets={sets} at={opened.set} onSet={(at) => setOpened({ ...opened, set: at })} />
    ),
    stands,
    selected:
      place && about
        ? { name: `“${about.idea.title}”`, live: undefined, onWider: undefined }
        : undefined,
    others:
      place && newest && writes && bar
        ? {
            label: "Three others",
            tone: "plain",
            className: "key-others",
            title: "Your team makes three new ones for this place",
            onPress: () => {
              const own = writing && all.some(({ id }) => id === writing.at.idea);
              const words = own ? writing.text.trim() : "";
              bar.ask(
                { at: { step, idea: newest.id }, on: newest.title },
                `Three others, please.${words ? ` ${words}` : ""}`,
              );
            },
          }
        : undefined,
    chips,
    door,
    shut,
  };
}

const ratioFrom = (w: number | undefined, h: number | undefined, item: Item | undefined) =>
  w && h ? w / h : ratioOf(item);

/** Which three of many, or that they play as one. */
function Sets(props: {
  sets: readonly (readonly Numbered[])[];
  at: number;
  onSet(at: number): void;
}) {
  const { sets, at, onSet } = props;
  if (sets.length < 2) return <p className="stage-says">{COUNTS[sets[0]?.length ?? 0]}</p>;
  return (
    <fieldset className="stage-ways">
      <legend className="sr-only">Which versions</legend>
      {sets.map((set, i) => {
        const [first, last] = [set[0]?.number, set.at(-1)?.number];
        return (
          <button
            key={first}
            type="button"
            className="bare"
            aria-pressed={i === at}
            aria-label={`Versions ${first} to ${last}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSet(i)}
          >
            {first === last ? first : `${first} to ${last}`}
          </button>
        );
      })}
    </fieldset>
  );
}
