/**
 * Explore: the canvas with all that the team found, and the ways to choose from. Both are always
 * there and named at the top, and he alone goes from one to the other. On the canvas a topic has a
 * page, and "Everything" is one table. What he likes, refuses or writes on stays open to him until
 * he answers.
 */
import type { FindMark, RoomGate, Sheet } from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Draft, Update } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { useNumberKeys } from "../../../shared/review/number-keys.ts";
import { move, moved } from "../../../shared/ui/move.ts";
import { Onward, type StepViewProps, Told, useHeading } from "../Around.tsx";
import { onFinds, threadOf } from "../comments.ts";
import type { Files } from "../files.ts";
import { letterOf } from "../mix.ts";
import { widen } from "../page/area.ts";
import { SkipToAnswer } from "../page/Words.tsx";
import { StepBar } from "../parts/StepBar.tsx";
import { type Part, Strip } from "../parts/Strip.tsx";
import { Said } from "../Said.tsx";
import { CrewStage } from "../team/Crew.tsx";
import { atWork } from "../team/team.ts";
import type { BarState, Pen } from "../use-pen.ts";
import { LATER } from "../who.ts";
import { Everything } from "./Everything.tsx";
import { keep, readKept } from "./kept.ts";
import { Opened } from "./Opened.tsx";
import { faceOf, Mosaic, Thumb } from "./Parts.tsx";
import { Question } from "./Question.tsx";
import { ALL, comesTo, placeFor, placesOf, waits } from "./questions.ts";
import { type Spot, Two } from "./Two.tsx";
import { isThere, type Thing } from "./things.ts";
import { Ways } from "./Ways.tsx";

const COUNTS = ["", "the way", "the two ways", "the three ways"];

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
}

export function Explore(props: ExploreProps) {
  const { step, title, detail, client, online, version, row, things, onMark } = props;
  const { opened, onOpened, draft, update, pen, bar, back } = props;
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

  const [spot, setSpot] = useState<Spot>(() =>
    comesTo(first, { ways: answers.length, round, pending, back: back !== undefined }),
  );
  // He is here with these ways, so he comes back to where he leaves.
  const ready = pending && answers.length > 0;
  useEffect(() => {
    if (ready) keep(film, { ways: round });
  }, [film, ready, round]);

  const places = useMemo(
    () => placesOf(things, detail.table?.questions),
    [things, detail.table?.questions],
  );
  const [kept, setKept] = useState(first?.place);
  const known = kept === ALL || places.some(({ key }) => key === kept);
  const place = placeFor(places, kept);
  // The page he came to stays his, whatever arrives.
  useEffect(() => {
    if (!known && places.length > 0) setKept(place);
  }, [known, places.length, place]);
  const question = places.find(({ key }) => key === place);
  /** What he has looked at is new no more once he leaves it. */
  const left = () => {
    if (spot === "canvas") see(...(question?.finds.map(({ id }) => id) ?? []));
  };
  const goTo = (key: string) => {
    left();
    setKept(key);
    keep(film, { place: key });
  };
  const goSpot = (next: Spot) => {
    const change = () => {
      left();
      onOpened(undefined);
      setSpot(next);
      keep(film, { at: next });
    };
    if (next === spot) change();
    else move("spot", change, { way: next === "ways" ? 1 : -1 });
  };

  const grown = useMemo(() => new Set(answers.flatMap(({ from }) => from ?? [])), [answers]);
  const thing = things.find(({ id }) => id === opened);
  const pick = pending ? draft.pick : decision?.pick;
  const [looked, setLooked] = useState<string>();
  // Until he looks at one himself, the one the Director suggests is the one in front.
  const front = looked ?? pick ?? answers.find(({ suggested }) => suggested)?.id;
  const wayAt = Math.max(
    0,
    answers.findIndex(({ id }) => id === front),
  );
  const way = spot === "ways" ? answers[wayAt] : undefined;
  const several = answers.length > 1;
  const choose = (id: string) => {
    setLooked(id);
    if (pending) update((d) => ({ ...d, pick: id }));
  };
  const stage = useRef<HTMLDivElement>(null);
  useNumberKeys(
    stage,
    way && !thing && several ? answers.map(({ id }) => id) : [],
    pending ? choose : undefined,
  );

  /** The question on screen that waits for his words. */
  const reply =
    spot === "canvas" && question && place !== ALL && waits(question)
      ? { at: { step }, on: question.question }
      : undefined;
  // He just starts to write: on what he has open, else on the way he looks at.
  pen.chosen.current = () =>
    thing
      ? { at: { step, find: thing.id }, on: thing.title }
      : way
        ? { at: { step, answer: way.id }, on: way.title }
        : reply;
  const comments = useMemo(
    () => onFinds(threadOf({ detail, step, draft, flying: bar?.flying })),
    [detail, step, draft, bar?.flying],
  );
  const { write } = pen;
  /** Opens the panel on that find, and brings what he wrote on it into sight. */
  const comment =
    write &&
    ((id: string) => {
      const one = things.find((thing) => thing.id === id);
      if (!one) return;
      flushSync(() => write({ at: { step, find: id }, on: one.title }));
      moved(() => {
        const own = document.querySelectorAll(`.side li[data-find="${CSS.escape(id)}"]`);
        [...own].at(-1)?.scrollIntoView({ block: "nearest" });
      });
    });

  const source: Source = { client, film, revision: version, report: () => {}, loads: new Map() };
  const heading = useHeading(round);
  const main = useRef<HTMLDivElement>(null);
  /** The foot, where a clip that is large has its line of time. */
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const [keys, setKeys] = useState<HTMLElement | null>(null);
  const face = (id: string, part: string) =>
    main.current?.querySelector<HTMLElement>(`[data-thing="${CSS.escape(id)}"] ${part}`);
  /** Grows out of its place, or goes back into it. */
  const over = (id: string, change: () => void, way: 1 | -1) => {
    const place = () => face(id, ":is(.card, .tile-face)");
    const large = () =>
      main.current?.querySelector(".explore > .sight :is(img, video)") ??
      main.current?.querySelector(".explore > .sight, .open-thing");
    move("thing", change, {
      way,
      from: () => (way > 0 ? place() : large()),
      to: () => (way > 0 ? large() : place()),
    });
  };
  /** Where the page was scrolled to, so that he comes back to the same place. */
  const scrolled = useRef(0);
  const room = () => main.current?.querySelector<HTMLElement>(".spot");
  const open = (id: string) => {
    see(id);
    scrolled.current = room()?.scrollTop ?? 0;
    over(id, () => onOpened(id), 1);
  };
  const goBack = useRef(() => {});
  goBack.current = () => {
    if (!opened) return;
    over(opened, () => onOpened(undefined), -1);
    moved(() => {
      room()?.scrollTo(0, scrolled.current);
      const from =
        face(opened, ":is(.card-open, .tile-open)") ??
        main.current?.querySelector<HTMLElement>(`button[data-thing="${CSS.escape(opened)}"]`);
      (from ?? heading.current)?.focus({ preventScroll: true });
    });
  };
  const [leave] = useState(() => () => goBack.current());

  const above = (
    <>
      <SkipToAnswer />
      <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
    </>
  );
  const files: Files = { files: submission?.files ?? [], media: shown?.media ?? [] };
  const mark = (id: string) =>
    onMark && ((says: "like" | "no" | undefined) => onMark(id, says ?? "none"));
  const inside = way?.from?.flatMap((id) => things.find((one) => one.id === id && !one.gone) ?? []);
  const openThing = thing && (
    <Opened
      {...{ thing, source, above, pen, foot }}
      notes={detail.notes}
      comments={comments.get(thing.id) ?? 0}
      // From a way he goes through what is inside it, in its order.
      same={inside ?? things.filter((one) => one.kind === thing.kind && isThere(one))}
      parent={things.find(({ id }) => id === thing.from)}
      sample={title}
      onOpen={(id) => {
        see(id);
        onOpened(id);
      }}
      onBack={leave}
      to={way ? (several ? "Back to the ways" : "Back to the way") : "Back to the canvas"}
      onSay={thing.found && !thing.failed ? mark(thing.id) : undefined}
      onComment={comment && (() => comment(thing.id))}
      onAnswer={
        onMark &&
        ((mark) => {
          onMark(thing.id, mark);
          leave();
        })
      }
    />
  );

  const findsThere = things.filter((one) => one.kind !== "yours" && isThere(one));
  const writing = draft.writing;
  const table = !way && place === ALL;
  let page: React.ReactNode;
  // Over the table of everything it lies on the table, which keeps its place under it.
  if (thing && !table) {
    page = <main className="step-page two explore">{openThing}</main>;
  } else if (way) {
    page = (
      <Ways
        key={round}
        {...{ answers, things, files, heading, pen, update, foot, above, pick }}
        at={wayAt}
        round={round ?? 1}
        onChoose={choose}
        source={{ ...source, revision: `${version}.${round ?? 0}` }}
        notes={detail.notes.filter(({ where }) => where.at?.step === step)}
        sample={title}
        say={sheet.say}
        weak={sheet.weak}
        onOpen={open}
        answered={
          back ? (
            <p className="part-looked">
              You look back at Explore. Nothing changes here.
              {pick && !several && " You chose this way."}
            </p>
          ) : (
            decision && (
              <Said decision={decision} picked={answers.find(({ id }) => id === pick)?.title}>
                <Onward {...props} sheet={sheet} verdict={decision.verdict} />
              </Said>
            )
          )
        }
      />
    );
  } else if (question && !table) {
    page = (
      <Question
        asked={question}
        {...{ detail, things, source, working, helpers, fresh, heading, comments, above, onMark }}
        sample={title}
        away={detail.work?.away === true}
        who={detail.who}
        selected={writing?.at.find}
        onOpen={open}
        onComment={comment}
        onReply={write && reply && !back ? () => write(reply) : undefined}
      />
    );
  } else if (places.length === 0 && findsThere.length === 0) {
    // Before the first find there is no canvas: only that somebody is at it.
    page = (
      <main className="spot">
        {above}
        <header className="topic topic-first">
          <h1 ref={heading} tabIndex={-1} className="topic-title">
            The team looks for ideas
          </h1>
          <p className="topic-answer" role="status">
            {detail.work?.away
              ? LATER
              : "Nothing for you to do yet. What it finds arrives here by itself."}
          </p>
        </header>
        <div className="spot-crew">
          <CrewStage detail={detail} />
        </div>
      </main>
    );
  } else {
    page = (
      <main className="step-page two explore">
        <Everything
          {...{ detail, working, things, grown, fresh, source, heading, comments, onMark }}
          sample={title}
          opened={openThing}
          keys={keys}
          above={above}
          onSeen={see}
          onOpen={open}
          onComment={comment}
        />
      </main>
    );
  }

  const topics: Part[] =
    way || places.length === 0
      ? []
      : [
          {
            key: ALL,
            label: `Everything. ${findsThere.length} found`,
            name: "Everything",
            node: <Mosaic things={things.filter(isThere)} source={source} />,
          },
          ...places.map((one): Part => {
            const theirs = helpers.some(({ question }) => question === one.question);
            const news = one.finds.filter(({ id }) => fresh.has(id)).length;
            const his = waits(one);
            const looks = working && !one.found && !one.answer && !his;
            const sub = [
              his ? "For you" : theirs ? "At work" : looks ? "Looking" : "",
              news && one.key !== place ? `${news} new` : "",
            ]
              .filter(Boolean)
              .join(", ");
            const held = one.found ? `${one.found} found` : one.answer ? "Answered" : "";
            return {
              key: one.key,
              label: [one.question, held, sub].filter(Boolean).join(" "),
              name: one.question,
              sub,
              ...(his
                ? { tone: "yours" as const }
                : theirs || looks
                  ? { tone: "agent" as const }
                  : {}),
              ...(one.finds.length > 0
                ? { node: <Thumb thing={faceOf(one.finds)} source={source} /> }
                : { node: <span className="strip-none" /> }),
            };
          }),
        ];
  /** A clip that is large has its line of time in the foot, and the topics give way to it. */
  const plays = thing && !thing.failed && thing.files.some(({ kind }) => kind === "video");

  const wide = writing?.text.trim() && !writing.at.find && !writing.at.answer;
  const named = wide
    ? "all of Explore"
    : thing
      ? `“${thing.title}”`
      : way
        ? several
          ? `way ${letterOf(wayAt)}`
          : "this way"
        : reply
          ? "the question"
          : "the canvas";
  return (
    <>
      <Two
        at={spot}
        finds={findsThere.length}
        fresh={fresh.size}
        ways={answers.length}
        yours={ready}
        old={working && answers.length > 0}
        likes={things.filter((one) => one.mark === "like" && !one.gone).length}
        keys={setKeys}
        onGo={goSpot}
      />
      <div ref={main} className="explore-page" data-place={thing ? "opened" : way ? "ways" : place}>
        <div ref={stage} className="explore-stage">
          {page}
        </div>
      </div>
      <div className="step-dock explore-dock">
        <div ref={setFoot} className="dock-slot" />
        {topics.length > 0 && !plays && (
          <Strip
            label="What the team looked for"
            ratio={16 / 9}
            chosen={place}
            parts={topics}
            onChoose={(key) => {
              if (opened) onOpened(undefined);
              goTo(key);
            }}
          />
        )}
        <StepBar
          bar={back ? undefined : bar}
          {...{ detail, back, online }}
          selected={{
            name: named,
            onWider: writing?.at.find || writing?.at.answer ? () => widen(update, step) : undefined,
          }}
          actions={[]}
          asks={reply && !thing ? "Write your answer" : "Ask, or say what to change"}
          {...(way && pending
            ? { pick: way.id, ...(several ? { yes: `Yes, ${letterOf(wayAt)}` } : {}) }
            : {})}
          onward={
            ready && !way
              ? {
                  label: `See ${COUNTS[answers.length] ?? "the ways"}`,
                  tone: "go",
                  className: "key-ways",
                  onPress: () => goSpot("ways"),
                }
              : undefined
          }
          see={({ answer }) => {
            if (answer === undefined) return;
            goSpot("ways");
            choose(answer);
          }}
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
}
