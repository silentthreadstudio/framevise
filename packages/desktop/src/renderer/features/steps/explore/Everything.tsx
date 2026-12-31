/**
 * All that was found, on one table: a region for each question, moved and scaled as one, with the
 * list of them beside it. Nothing on it moves by itself.
 */
import type { FindMark } from "@framevise/spec";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Source } from "../../../shared/review/Files.tsx";
import type { StepViewProps } from "../Around.tsx";
import { atWork } from "../team/team.ts";
import { Canvas } from "./Canvas.tsx";
import { cardId } from "./Card.tsx";
import { keep, readKept } from "./kept.ts";
import { around, layOut, layOutSome, type Places } from "./places.ts";
import { type Ranks, ranksOf, regionsOf } from "./regions.ts";
import { type Only, Side } from "./Side.tsx";
import type { Thing } from "./things.ts";
import { type Eye, fit, into, openEye, opening, type View, WHOLE } from "./view.ts";

/** Below this the list starts closed: the strip names the questions too, and the finds need the room. */
const NARROW = 1500;

export function Everything(props: {
  detail: StepViewProps["detail"];
  working: boolean;
  things: readonly Thing[];
  /** What the films to choose from grew from: these stand first in their region. */
  grown: ReadonlySet<string>;
  fresh: ReadonlySet<string>;
  source: Source;
  sample: string;
  heading: React.RefObject<HTMLHeadingElement | null>;
  /** What he opened, which lies over the table while the table keeps its place under it. */
  opened?: ReactNode;
  above: ReactNode;
  /** Where the keys of the canvas stand. */
  keys: HTMLElement | null;
  onSeen(id: string): void;
  onOpen(id: string): void;
  onMark?: ((id: string, mark: FindMark) => void) | undefined;
  comments: ReadonlyMap<string, number>;
  onComment?: ((id: string) => void) | undefined;
}) {
  const { detail, working, things, grown, fresh, source, onMark } = props;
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
  const [opens, setOpens] = useState<ReadonlySet<string>>(() => new Set());
  /** How high all of his idea is, while it stands open. */
  const [read, setRead] = useState<number>();
  // Asked when he comes and when he opens a region: a like never moves the card under his hand.
  const [ranks, setRanks] = useState<Ranks>(() => ranksOf(things, grown));
  // Each region keeps the place it came to, from one visit to the next.
  const places = useRef<Places>(first?.places ?? {});
  const layout = useMemo(() => {
    if (shown) return layOutSome(shown === "like" ? "You like" : "You said no", some);
    const next = layOut(regions, { places: places.current, ranks, open: opens, read });
    places.current = next.places;
    return next;
  }, [shown, some, regions, ranks, opens, read]);
  useEffect(() => {
    if (!shown) keep(film, { places: layout.places });
  }, [film, shown, layout]);
  const size = () => {
    const { clientWidth: w = 1, clientHeight: h = 1 } = room.current ?? {};
    return [w, h] as const;
  };
  // As it lay when he came: nothing that arrives later moves the table under his eyes.
  const [came] = useState(() => around(layout.laid));
  useLayoutEffect(() => {
    const at = room.current;
    if (!at) return;
    const look = () => {
      setNarrow((at.parentElement?.clientWidth ?? innerWidth) < NARROW);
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
  const stand = (id: string | undefined) =>
    (
      (id && document.getElementById(cardId(id))?.querySelector<HTMLElement>(".card-open")) ||
      props.heading.current
    )?.focus({ preventScroll: true });

  return (
    <>
      {props.opened ?? (
        <Side
          {...{ detail, working, things, regions, fresh, shut }}
          heading={props.heading}
          above={props.above}
          likes={onMark !== undefined}
          only={shown}
          onShut={(to) => {
            setClosed(to);
            keep(film, { shut: to });
          }}
          onOnly={pickOut}
          onRegion={go}
        />
      )}
      <Canvas
        {...{ layout, eye, source, room, fresh }}
        onRegion={more}
        read={read}
        onRead={setRead}
        hidden={Boolean(props.opened)}
        keys={props.keys}
        sample={props.sample}
        comments={props.comments}
        onComment={props.onComment}
        onSeen={props.onSeen}
        onOpen={props.onOpen}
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
    </>
  );
}
