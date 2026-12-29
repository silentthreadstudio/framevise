/**
 * Explore: what the team looks for, one question to a page, and "Everything" on one table. In the end
 * the two or three films it could be. The page, the strip and the one bar, as in every step. What he
 * opens, likes or leaves is his; nothing moves by itself.
 */
import type { FindMark, Note, RoomGate, Sheet } from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Draft, Update } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { useNumberKeys } from "../../../shared/review/number-keys.ts";
import { FullName, Icon } from "../../../shared/ui/index.ts";
import { Onward, type StepViewProps, Told, ToTheTeam, useHeading } from "../Around.tsx";
import { type Files, fileOf } from "../files.ts";
import { useLookedBack } from "../LookedBack.tsx";
import { letterOf } from "../mix.ts";
import { askedFor, placeOf } from "../model.ts";
import { widen } from "../page/area.ts";
import { Quote, SkipToAnswer } from "../page/Words.tsx";
import type { Action } from "../parts/Menu.tsx";
import { StepBar } from "../parts/StepBar.tsx";
import { type Part, Strip } from "../parts/Strip.tsx";
import { Said } from "../Said.tsx";
import type { BarState, Pen } from "../use-pen.ts";
import { Everything } from "./Everything.tsx";
import { keep, readKept } from "./kept.ts";
import { Opened } from "./Opened.tsx";
import { faceOf, Mosaic, Thumb } from "./Parts.tsx";
import { Question } from "./Question.tsx";
import { ALL, type Asked, LOOSE, placesOf } from "./questions.ts";
import { atWork, isThere, type Thing } from "./things.ts";
import { still } from "./view.ts";
import { Ways } from "./Ways.tsx";

/** How long he sees that his answer was taken. */
const TAKEN_MS = 450;
/** Keys of the two places of the strip that are no question. */
const [FILMS, FINDS] = ["films", "finds"];

export interface ExploreProps extends StepViewProps {
  row: RoomGate | undefined;
  draft: Draft;
  update: Update;
  pen: Pen;
  bar: BarState | undefined;
  /** He looks back at it: where to go on. */
  back: { to: StepViewProps["step"]; go(): void } | undefined;
  things: readonly Thing[];
  /** Absent where a like would reach nobody. */
  onMark?: ((id: string, mark: FindMark) => void) | undefined;
  opened: string | undefined;
  onOpened(id: string | undefined): void;
  /** The round of films that he put aside to look at what was found again. */
  aside: number | undefined;
  onAside(round: number | undefined): void;
}

export function Explore(props: ExploreProps) {
  const { gateId, step, title, detail, client, online, version, row, things, onMark } = props;
  const { aside, onAside, opened, onOpened, draft, update, pen, bar, back } = props;
  const { film } = detail;
  const [first] = useState(() => readKept(film));
  // Whoever comes to a table for the first time has it all before him: new is what comes then.
  const [seen, setSeen] = useState<ReadonlySet<string>>(
    () => new Set(first?.seen ?? things.map(({ id }) => id)),
  );
  useEffect(() => keep(film, { seen: [...seen] }), [film, seen]);
  const see = (...ids: string[]) =>
    setSeen((all) => (ids.every((id) => all.has(id)) ? all : new Set([...all, ...ids])));
  const fresh = useMemo(
    () =>
      new Set(
        things.flatMap((one) => (one.found && !seen.has(one.id) && !one.gone ? [one.id] : [])),
      ),
    [things, seen],
  );

  const { gate, submission } = row ?? {};
  const shown = submission?.shown;
  const sheet: Sheet = shown?.sheet ?? { say: "" };
  const { answers = [] } = sheet;
  const round = shown?.round;
  const working = detail.stage === step && gate?.status !== "pending";
  const helpers = useMemo(
    () => (working ? atWork(detail.work?.helpers) : []),
    [working, detail.work?.helpers],
  );
  const decision = gate?.status === "decided" ? gate.decision : undefined;
  const pending = gate?.status === "pending";
  const asked = pending
    ? askedFor(detail, gateId)
    : decision?.verdict === "changes"
      ? decision
      : undefined;
  /** The films to choose from stand first, until he wants to look at what was found again. */
  const ready = answers.length > 0 && !working;
  const films = ready && aside !== round;

  const places = useMemo(
    () => placesOf(things, detail.table?.questions),
    [things, detail.table?.questions],
  );
  const [kept, setKept] = useState(first?.place);
  const known = kept === ALL || places.some(({ key }) => key === kept);
  const place = known
    ? (kept as string)
    : ((places.find((one) => one.found) ?? places[0])?.key ?? ALL);
  // The page he came to stays his, whatever arrives.
  useEffect(() => {
    if (!known && places.length > 0) setKept(place);
  }, [known, places.length, place]);
  const goTo = (key: string) => {
    // What he has looked at is new no more once he leaves it.
    see(...(places.find((one) => one.key === place)?.finds.map(({ id }) => id) ?? []));
    setKept(key);
    keep(film, { place: key });
  };
  const at = places.findIndex(({ key }) => key === place);
  const question: Asked | undefined = places[at];
  const [picks, setPicks] = useState<Record<string, string>>({});
  const selected =
    question?.finds.find(({ id }) => id === picks[question.key]) ??
    question?.finds.find(({ mark }) => mark !== "no") ??
    question?.finds[0];

  const grown = useMemo(() => new Set(answers.flatMap(({ from }) => from ?? [])), [answers]);
  const thing = things.find(({ id }) => id === opened);
  const pick = pending ? draft.pick : decision?.pick;
  const [looked, setLooked] = useState<string>();
  const wayAt = Math.max(
    0,
    answers.findIndex(({ id }) => id === (looked ?? pick)),
  );
  const way = films ? answers[wayAt] : undefined;
  const choose = (id: string) => {
    setLooked(id);
    if (pending) update((d) => ({ ...d, pick: id }));
  };
  const stage = useRef<HTMLDivElement>(null);
  useNumberKeys(stage, films ? answers.map(({ id }) => id) : [], pending ? choose : undefined);

  const about = thing ?? (films || place === ALL ? undefined : selected);
  // He just starts to write: on what he has open or picked out, else on the film that is large.
  pen.chosen.current = () =>
    about
      ? { at: { step, find: about.id }, on: about.title }
      : way
        ? { at: { step, answer: way.id }, on: way.title }
        : undefined;

  const source: Source = { client, film, revision: version, report: () => {}, loads: new Map() };
  const heading = useHeading(round);
  const lookedBack = useLookedBack();
  const main = useRef<HTMLDivElement>(null);
  const face = (id: string, part: string) =>
    main.current?.querySelector<HTMLElement>(`[data-thing="${CSS.escape(id)}"] ${part}`);
  /** Grows out of its place, or goes back into it. */
  const over = (id: string, change: () => void, done?: () => void) => {
    const own = () => face(id, ":is(.card, .tile-face)");
    if (still() || !document.startViewTransition) {
      flushSync(change);
      return done?.();
    }
    const before = own();
    if (before) before.style.viewTransitionName = "opened";
    const moved = document.startViewTransition(() => {
      if (before) before.style.viewTransitionName = "";
      flushSync(change);
      done?.();
      const after = own();
      if (after && !document.querySelector(".open-thing, .explore > .sight")) {
        after.style.viewTransitionName = "opened";
      }
    });
    void moved.finished.finally(() => {
      const last = own();
      if (last) last.style.viewTransitionName = "";
    });
  };
  const open = (id: string) => {
    see(id);
    if (question?.finds.some((one) => one.id === id)) {
      setPicks((all) => ({ ...all, [question.key]: id }));
    }
    over(id, () => onOpened(id));
  };
  const said = thing?.mark;
  const goBack = useRef(() => {});
  goBack.current = () => {
    if (!opened) return;
    over(
      opened,
      () => onOpened(undefined),
      // One that he left lies there no more.
      () =>
        (
          (said !== "leave" && face(opened, ":is(.card-open, .tile-open)")) ||
          heading.current
        )?.focus({ preventScroll: true }),
    );
  };
  const [leave] = useState(() => () => goBack.current());
  // A yes or a no is all that was wanted of it: he sees it taken, and is where he was.
  const before = useRef({ id: opened, said });
  useEffect(() => {
    const last = before.current;
    before.current = { id: opened, said };
    if (!opened || last.id !== opened || last.said === said || !said) return;
    const timer = setTimeout(leave, TAKEN_MS);
    return () => clearTimeout(timer);
  }, [opened, said, leave]);

  const above = (
    <>
      <SkipToAnswer />
      <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
    </>
  );
  const words = (
    <>
      {asked?.note && (
        <Quote head="You asked">
          <p dir="auto">{asked.note}</p>
        </Quote>
      )}
      <ToTheTeam notes={detail.notes} step={step} />
    </>
  );
  const files: Files = { files: submission?.files ?? [], media: shown?.media ?? [] };
  const mine = detail.notes.filter(
    ({ where, to }) => where.at?.step === step && to !== "team" && !where.at.mark,
  );
  const placeOfNote = ({ where: { at } }: Note) =>
    at?.find ? things.find(({ id }) => id === at.find)?.title : at && placeOf(at, sheet, []);

  const openThing = thing && (
    <Opened
      {...{ thing, source, above }}
      same={things.filter((one) => one.kind === thing.kind && isThere(one))}
      parent={things.find(({ id }) => id === thing.from)}
      sample={title}
      onOpen={(id) => {
        see(id);
        onOpened(id);
      }}
      onBack={leave}
      to={place === ALL ? "Back to the table" : "Back to the question"}
      onAnswer={
        onMark &&
        ((mark) => {
          onMark(thing.id, mark);
          leave();
        })
      }
    />
  );

  let page: React.ReactNode;
  // Over the table of everything it lies on the table, which keeps its place under it.
  if (thing && place !== ALL) {
    page = <main className="step-page two explore">{openThing}</main>;
  } else if (way && !thing) {
    page = (
      <Ways
        {...{ answers, things, files, heading }}
        at={wayAt}
        source={{ ...source, revision: `${version}.${round ?? 0}` }}
        sample={title}
        say={sheet.say}
        weak={sheet.weak}
        onOpen={open}
        above={above}
        looked={lookedBack || undefined}
        answered={
          <>
            {decision && !lookedBack && (
              <Said
                decision={decision}
                picked={answers.find(({ id }) => id === pick)?.title}
                notes={mine}
                place={placeOfNote}
              >
                <Onward {...props} sheet={sheet} verdict={decision.verdict} />
              </Said>
            )}
            {asked?.note && (
              <Quote head="You asked">
                <p dir="auto">{asked.note}</p>
              </Quote>
            )}
          </>
        }
      />
    );
  } else if (place !== ALL && question && !thing) {
    page = (
      <Question
        asked={question}
        at={at + 1}
        of={places.filter(({ key }) => key !== LOOSE).length}
        {...{ things, source, working, helpers, fresh, heading, onMark }}
        sample={title}
        away={detail.work?.away === true}
        selected={selected?.id}
        onSelect={(id) => {
          see(id);
          setPicks((all) => ({ ...all, [question.key]: id }));
        }}
        onOpen={open}
        above={
          <>
            {above}
            {lookedBack}
          </>
        }
      >
        {words}
      </Question>
    );
  } else {
    page = (
      <main className="step-page two explore">
        <Everything
          {...{ detail, working, things, grown, fresh, source, heading, onMark }}
          sample={title}
          opened={openThing}
          above={above}
          onSeen={see}
          onOpen={open}
          back={ready ? () => onAside(undefined) : undefined}
        >
          {words}
        </Everything>
      </main>
    );
  }

  const findsThere = things.filter((one) => one.kind !== "yours" && isThere(one));
  const parts: Part[] = way
    ? [
        ...answers.map((one, i): Part => {
          const has = one.file !== undefined && files.media.some(({ path }) => path === one.file);
          const n = one.from?.length ?? 0;
          const sub = [
            pick === one.id ? "Your pick" : "",
            n === 0 ? "" : n === 1 ? "From 1 find" : `From ${n} finds`,
          ]
            .filter(Boolean)
            .join(", ");
          const video = has && fileOf(files, one.file as string).kind === "video";
          const src = has
            ? client.mediaUrl(film, one.file as string, `${version}.${round}`)
            : undefined;
          return {
            key: one.id,
            label: `${letterOf(i)}, ${one.title}. ${sub}`,
            name: `${letterOf(i)}, ${one.title}`,
            sub,
            ...(video
              ? {
                  node: (
                    <video src={`${src}#t=1`} crossOrigin="anonymous" muted preload="metadata" />
                  ),
                }
              : src
                ? { src }
                : {
                    node: (
                      <span className="strip-blank">
                        <b>{letterOf(i)}</b>
                      </span>
                    ),
                  }),
          };
        }),
        {
          key: FINDS as string,
          label: "What we found",
          name: "What we found",
          sub: `${findsThere.length} finds`,
          place: "",
          node: <Mosaic things={findsThere} source={source} />,
        },
      ]
    : [
        {
          key: ALL,
          label: `Everything. ${findsThere.length} found`,
          name: "Everything",
          sub: `${findsThere.length} found`,
          node: <Mosaic things={things.filter(isThere)} source={source} />,
        },
        ...places.map((one): Part => {
          const count = one.liked
            ? `${one.liked} liked`
            : one.found
              ? `${one.found} found`
              : working
                ? "Looking"
                : "Nothing";
          const theirs = helpers.filter(({ question }) => question === one.question).length;
          const sub = theirs ? (one.found ? `At work, ${count}` : "At work") : count;
          return {
            key: one.key,
            label: `${one.question} ${sub}`,
            name: one.question,
            sub,
            ...(theirs ? { tone: "agent" as const } : {}),
            node: <Thumb thing={faceOf(one.finds)} source={source} />,
          };
        }),
        ...(ready
          ? [
              {
                key: FILMS as string,
                label: "The films to choose from",
                name: "The films",
                sub: `${answers.length} to choose`,
                node: (
                  <span className="strip-blank">
                    <Icon name="film" />
                  </span>
                ),
              },
            ]
          : []),
      ];

  const like = (one: Thing, says: "like" | "no", id: string, label: string): Action => ({
    id,
    icon: says === "like" ? "heart" : "no",
    label,
    pressed: one.mark === says,
    className: `bar-${says}`,
    onPress: () => onMark?.(one.id, one.mark === says ? "none" : says),
  });
  const actions: Action[] = [];
  if (about && onMark && about.found && about.failed) {
    if (about.mark !== "again") {
      actions.push(
        {
          id: "again",
          icon: "reload",
          label: "Try again",
          onPress: () => onMark(about.id, "again"),
        },
        { id: "leave", icon: "no", label: "Leave it", onPress: () => onMark(about.id, "leave") },
      );
    }
  } else if (about && onMark && about.found) {
    actions.push(
      like(about, "like", "like", about.mark === "like" ? "Take back the like" : "Like"),
      like(about, "no", "no", about.mark === "no" ? "Take back the no" : "Not this"),
    );
  }
  if (about && !thing) {
    actions.push({
      id: "open",
      icon: "large",
      label: "Open it",
      className: "bar-open",
      onPress: () => open(about.id),
    });
  }

  const writing = draft.writing;
  const wide = writing?.text.trim() && !writing.at.find && !writing.at.answer;
  const selectedName = wide
    ? "All of Explore"
    : (about?.title ?? way?.title ?? (place === ALL ? "Everything" : "This question"));

  return (
    <>
      <FullName />
      <div ref={main} className="explore-page" data-place={thing ? "opened" : way ? "ways" : place}>
        <div ref={stage} className="explore-stage">
          {page}
        </div>
      </div>
      <div className="step-dock explore-dock">
        <Strip
          label={way ? "The films it could be" : "What the team looks for"}
          ratio={16 / 9}
          chosen={way ? way.id : place}
          parts={parts}
          onChoose={(key) => {
            if (opened) onOpened(undefined);
            if (key === FILMS) return onAside(undefined);
            if (key === FINDS) return onAside(round);
            if (way) return choose(key);
            goTo(key);
          }}
        />
        <StepBar
          bar={back ? undefined : bar}
          {...{ detail, back, online }}
          selected={{
            name: selectedName,
            ...(way && !about && !wide && way.file && files.media.some((m) => m.path === way.file)
              ? { src: client.mediaUrl(film, way.file, `${version}.${round}`) }
              : {}),
            ...(about && !wide
              ? {
                  picture: (
                    <span className="bar-thing">
                      <Thumb thing={about} source={source} />
                    </span>
                  ),
                }
              : {}),
            onWider: writing?.at.find || writing?.at.answer ? () => widen(update, step) : undefined,
          }}
          actions={actions}
          asks={
            about
              ? "Write a note about this find"
              : way
                ? "Write a note about it"
                : "Write what the team should look for"
          }
          {...(way && pending
            ? {
                pick: way.id,
                ...(answers.length > 1 ? { yes: `Yes, ${letterOf(wayAt)}` } : {}),
              }
            : {})}
          onward={
            ready && !films
              ? { label: "Choose the film", tone: "light", onPress: () => onAside(undefined) }
              : undefined
          }
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
}
