/**
 * Explore: a table that fills while the team looks, and in the end the two or three films it could
 * be. What he opens, likes or leaves is his; nothing on the table moves by itself.
 */
import type { FindMark, Note, RoomGate, Sheet } from "@framevise/spec";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Draft, Update } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { Button, Icon } from "../../../shared/ui/index.ts";
import { Onward, type StepViewProps, Told, ToTheTeam, useHeading } from "../Around.tsx";
import type { Files } from "../files.ts";
import { useLookedBack } from "../LookedBack.tsx";
import { askedFor, placeOf, question } from "../model.ts";
import { Quote, SkipToAnswer } from "../page/Words.tsx";
import { Said } from "../Said.tsx";
import { Say } from "../Say.tsx";
import type { Pen } from "../use-pen.ts";
import { YourNotes } from "../YourNotes.tsx";
import { BAR, Canvas } from "./Canvas.tsx";
import { cardId } from "./Card.tsx";
import { Directions } from "./Directions.tsx";
import { keep, readKept } from "./kept.ts";
import { Opened } from "./Opened.tsx";
import { around, layOut, layOutSome, type Places } from "./places.ts";
import { type Ranks, ranksOf, regionsOf } from "./regions.ts";
import { Asks, type Only, Side } from "./Side.tsx";
import { atWork, isThere, type Thing } from "./things.ts";
import { type Eye, fit, into, openEye, opening, still, type View, WHOLE } from "./view.ts";

/** Below this the list starts closed: the table needs the room. */
const NARROW = 1266;
/** How long he sees that his answer was taken. */
const TAKEN_MS = 450;

export interface ExploreProps extends StepViewProps {
  row: RoomGate | undefined;
  draft: Draft;
  update: Update;
  pen: Pen;
  things: readonly Thing[];
  /** Absent where a like would reach nobody. */
  onMark?: ((id: string, mark: FindMark) => void) | undefined;
  opened: string | undefined;
  onOpened(id: string | undefined): void;
  /** The round of films that he put aside to look at the table again. */
  aside: number | undefined;
  onAside(round: number | undefined): void;
}

export function Explore(props: ExploreProps) {
  const { gateId, step, title, detail, client, online, version, row, things, onMark } = props;
  const { aside, onAside, opened, onOpened, draft, update, pen } = props;
  const { film } = detail;
  const [first] = useState(() => readKept(film));
  const only = useRef<Only>(undefined);
  const [eye] = useState<Eye>(() =>
    openEye(first?.view, (view) => {
      // What he picks out is looked at for a moment. The table itself is where he left it.
      if (!only.current) keep(film, { view });
    }),
  );
  const [shown, setShown] = useState<Only>();
  const [closed, setClosed] = useState(first?.shut);
  const [narrow, setNarrow] = useState(false);
  const shut = closed ?? narrow;
  // Whoever comes to a table for the first time has it all before him: new is what comes then.
  const [seen, setSeen] = useState<ReadonlySet<string>>(
    () => new Set(first?.seen ?? things.map(({ id }) => id)),
  );
  useEffect(() => keep(film, { seen: [...seen] }), [film, seen]);
  const see = (id: string) => setSeen((all) => (all.has(id) ? all : new Set([...all, id])));
  const fresh = useMemo(
    () =>
      new Set(
        things.flatMap((one) => (one.found && !seen.has(one.id) && !one.gone ? [one.id] : [])),
      ),
    [things, seen],
  );

  const { gate, submission } = row ?? {};
  const shownNow = submission?.shown;
  const sheet: Sheet = shownNow?.sheet ?? { say: "" };
  const { answers = [] } = sheet;
  const working = detail.stage === step && row?.gate.status !== "pending";
  const helpers = useMemo(
    () => (working ? atWork(detail.work?.helpers) : []),
    [working, detail.work?.helpers],
  );
  const room = useRef<HTMLElement>(null);
  const some = useMemo(
    () => things.filter(({ mark, gone }) => shown && mark === shown && !gone),
    [things, shown],
  );
  const questions = detail.table?.questions;
  const regions = useMemo(
    () => regionsOf(things, questions, helpers),
    [things, questions, helpers],
  );
  const grown = useMemo(() => new Set(answers.flatMap(({ from }) => from ?? [])), [answers]);
  const [opens, setOpens] = useState<ReadonlySet<string>>(() => new Set());
  // Asked when he comes and when he opens a region: a like never moves the card under his hand.
  const [ranks, setRanks] = useState<Ranks>(() => ranksOf(things, grown));
  // Each region keeps the place it came to, from one visit to the next.
  const places = useRef<Places>(first?.places ?? {});
  const layout = useMemo(() => {
    if (shown) return layOutSome(shown === "like" ? "You like" : "You said no", some);
    const next = layOut(regions, { places: places.current, ranks, open: opens });
    places.current = next.places;
    return next;
  }, [shown, some, regions, ranks, opens]);
  useEffect(() => {
    if (!shown) keep(film, { places: layout.places });
  }, [film, shown, layout]);
  const size = () => {
    const { clientWidth: w = 1, clientHeight: h = 1 } = room.current ?? {};
    return [w, h - BAR] as const;
  };
  // As it lay when he came: nothing that arrives later moves the table under his eyes.
  const [came] = useState(() => around(layout.laid));
  useLayoutEffect(() => {
    const at = room.current;
    if (!at) return;
    const look = () => {
      setNarrow(innerWidth < NARROW);
      // Hidden under what he opened it has no size, and keeps its place.
      if (at.clientWidth === 0) return;
      eye.start(opening(came, at.clientWidth));
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(at);
    return () => watch.disconnect();
  }, [eye, came]);

  const last = useRef<View>(undefined);
  const pickOut = (next: Only) => {
    if (next && !shown) last.current = eye.now();
    only.current = next;
    flushSync(() => setShown(next));
    if (next) {
      const own = things.filter(({ mark, gone }) => mark === next && !gone);
      const { laid } = layOutSome("", own);
      eye.set(fit(around(laid), ...size()));
    } else if (last.current) eye.set(last.current);
  };
  // He took back the last of them: there is nothing left to pick out.
  const none = shown !== undefined && some.length === 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the last one goes
  useEffect(() => {
    if (none) pickOut(undefined);
  }, [none]);

  /** To a region, at the size he reads at. */
  const go = (key: string) => {
    if (shown) pickOut(undefined);
    const own = places.current[key];
    if (!own) return;
    const view = eye.now();
    eye.go(into({ ...view, z: Math.max(view.z, WHOLE) }, own, ...size()));
  };
  const more = (key: string) => {
    setRanks(ranksOf(things, grown));
    setOpens((all) => {
      const next = new Set(all);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  const decision = gate?.status === "decided" ? gate.decision : undefined;
  const pending = gate?.status === "pending";
  const asked = pending
    ? askedFor(detail, gateId)
    : decision?.verdict === "changes"
      ? decision
      : undefined;
  /** The films to choose from lie over the table, until he wants to look at it again. */
  const ready = answers.length > 0 && !working;
  const round = shownNow?.round;
  const films = ready && aside !== round;
  const lies = things.some(({ found, gone }) => found && !gone) || things.length > 1;

  const source: Source = { client, film, revision: version, report: () => {}, loads: new Map() };
  const thing = things.find(({ id }) => id === opened);
  const pick = pending ? draft.pick : decision?.pick;
  const picked = answers.find(({ id }) => id === pick);
  // He just starts to write: on what he has open, else on the film he picked.
  pen.chosen.current = () =>
    thing
      ? { at: { step, find: thing.id }, on: thing.title }
      : films && picked
        ? { at: { step, answer: picked.id }, on: picked.title }
        : undefined;

  const heading = useHeading(round);
  const looked = useLookedBack();
  /** Grows out of its place on the table, or goes back into it. */
  const over = (id: string, change: () => void, done?: () => void) => {
    const face = () =>
      room.current?.querySelector<HTMLElement>(`[data-thing="${CSS.escape(id)}"] .card`);
    if (still() || !document.startViewTransition) {
      flushSync(change);
      return done?.();
    }
    const before = face();
    if (before) before.style.viewTransitionName = "opened";
    const moved = document.startViewTransition(() => {
      if (before) before.style.viewTransitionName = "";
      flushSync(change);
      done?.();
      const after = face();
      if (after && !document.querySelector(".open-thing, .explore > .sight")) {
        after.style.viewTransitionName = "opened";
      }
    });
    void moved.finished.finally(() => {
      const last = face();
      if (last) last.style.viewTransitionName = "";
    });
  };
  const open = (id: string) => {
    see(id);
    over(id, () => onOpened(id));
  };
  const stand = (id: string | undefined) =>
    (
      (id && document.getElementById(cardId(id))?.querySelector<HTMLElement>(".card-open")) ||
      heading.current
    )?.focus({ preventScroll: true });
  const said = thing?.mark;
  const back = useRef(() => {});
  back.current = () => {
    if (!opened) return;
    over(
      opened,
      () => onOpened(undefined),
      // One that he left lies there no more.
      () => stand(said === "leave" ? undefined : opened),
    );
  };
  const [goBack] = useState(() => () => back.current());
  // A yes or a no is all that was wanted of it: he sees it taken, and is on the table again.
  const before = useRef({ id: opened, said });
  useEffect(() => {
    const last = before.current;
    before.current = { id: opened, said };
    if (!opened || last.id !== opened || last.said === said || !said) return;
    const timer = setTimeout(goBack, TAKEN_MS);
    return () => clearTimeout(timer);
  }, [opened, said, goBack]);

  const above = (
    <>
      <SkipToAnswer />
      <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
    </>
  );
  const mine = detail.notes.filter(
    ({ where, to }) => where.at?.step === step && to !== "team" && !where.at.mark,
  );
  const place = ({ where: { at } }: Note) =>
    at?.find ? things.find(({ id }) => id === at.find)?.title : at && placeOf(at, sheet, []);
  const files: Files = { files: submission?.files ?? [], media: shownNow?.media ?? [] };
  return (
    <main className="step-page two explore" data-shut={shut && !films && !thing ? "" : undefined}>
      {thing ? (
        <Opened
          {...{ thing, source, above }}
          same={things.filter((one) => one.kind === thing.kind && isThere(one))}
          parent={things.find(({ id }) => id === thing.from)}
          sample={title}
          onOpen={(id) => {
            see(id);
            onOpened(id);
          }}
          onBack={goBack}
          onAnswer={
            onMark &&
            ((mark) => {
              onMark(thing.id, mark);
              goBack();
            })
          }
        />
      ) : films ? (
        <>
          <div className="pane">
            {above}
            {decision && !looked && (
              <Said decision={decision} picked={picked?.title} notes={mine} place={place}>
                <Onward {...props} sheet={sheet} verdict={decision.verdict} />
              </Said>
            )}
            {asked?.note && (
              <Quote head="You asked">
                <p dir="auto">{asked.note}</p>
              </Quote>
            )}
            {looked ?? (
              <>
                <h1 ref={heading} tabIndex={-1} dir="auto">
                  {question(step, sheet)}
                </h1>
                <p className="side-how">
                  {answers.length > 2 ? "Three" : answers.length > 1 ? "Two" : "One"} way
                  {answers.length > 1 ? "s" : ""} to tell it.
                  {answers.some(({ from }) => from?.length) &&
                    " Above each one you see what it grew from."}
                </p>
                <Say key={round} text={sheet.say} />
                {sheet.weak && (
                  <p className="weak" dir="auto">
                    <strong>The Director is not sure:</strong> {sheet.weak}
                  </p>
                )}
              </>
            )}
            {lies && (
              <>
                <Button className="side-back" onClick={() => onAside(round)}>
                  <Icon name="left" />
                  Back to the table
                </Button>
                <Asks
                  regions={regions}
                  all="Everything we found"
                  onRegion={(key) => {
                    onAside(round);
                    requestAnimationFrame(() => go(key));
                  }}
                />
              </>
            )}
            <YourNotes />
          </div>
          <Directions
            {...{ answers, things, files }}
            source={{ ...source, revision: `${version}.${round ?? 0}` }}
            sample={title}
            format={formatOf(detail)}
            picked={pick}
            onPick={pending ? (id) => update((d) => ({ ...d, pick: id })) : undefined}
            onOpen={open}
          />
        </>
      ) : (
        <Side
          {...{ detail, working, things, regions, fresh, shut, heading, above }}
          likes={onMark !== undefined}
          only={shown}
          onShut={(to) => {
            setClosed(to);
            keep(film, { shut: to });
          }}
          onOnly={pickOut}
          onRegion={go}
          back={ready ? () => onAside(undefined) : undefined}
        >
          {asked?.note && (
            <Quote head="You asked">
              <p dir="auto">{asked.note}</p>
            </Quote>
          )}
          <ToTheTeam notes={detail.notes} step={step} />
          <YourNotes />
        </Side>
      )}
      <Canvas
        {...{ layout, eye, source, room, fresh }}
        onRegion={more}
        hidden={films || thing !== undefined}
        sample={title}
        onSeen={see}
        onOpen={open}
        onSay={onMark && ((id, says) => onMark(id, says ?? "none"))}
        onAnswer={
          onMark &&
          ((id, mark) => {
            onMark(id, mark);
            // The key he pressed goes away with it.
            stand(mark === "leave" ? undefined : id);
          })
        }
      />
    </main>
  );
}

/** The shape he said yes to in Intent. */
const formatOf = ({ gates }: ExploreProps["detail"]) =>
  gates.find(({ gate }) => gate.stage === "intent")?.submission?.shown?.sheet.format;
