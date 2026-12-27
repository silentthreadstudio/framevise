/**
 * The table: moved with the hand, the wheel or the arrow keys, and seen from nearer or farther. What
 * lies on it never moves; only the way he looks at it does.
 */
import type { RoomHelper } from "@framevise/spec";
import {
  type CSSProperties,
  type PointerEvent as Press,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Button, Icon } from "../../../shared/ui/index.ts";
import { Card } from "./Card.tsx";
import { hold } from "./media.ts";
import { around, type Box, type Layout } from "./places.ts";
import { countOf, type Group, inGroup, type Thing, teamName } from "./things.ts";
import { type Eye, edgeOf, fit, held, into, READS, useEye, WHOLE, zoomed } from "./view.ts";

/** What the bar covers at the bottom. */
export const BAR = 96;
/** From here on the words under the pictures are too small to read, and the names of the groups grow. */
const FAR = 0.8;
/** How long a thing lies in front of him before it is not new any more. */
const SEEN_MS = 8_000;
const ARROW = 90;

export interface CanvasProps {
  things: readonly Thing[];
  layout: Layout;
  eye: Eye;
  source: Source;
  sample: string;
  fresh: ReadonlySet<string>;
  onSeen(id: string): void;
  onOpen(id: string): void;
  onAnswer?: ((id: string, mark: "again" | "leave") => void) | undefined;
  /** Something lies over all of it. */
  hidden: boolean;
  /** Told how large the window's part is, before anything is drawn in it. */
  room: RefObject<HTMLElement | null>;
}

export function Canvas(props: CanvasProps) {
  const { things, layout, eye, source, sample, fresh, onSeen, onOpen, onAnswer, room, hidden } =
    props;
  const world = useRef<HTMLDivElement>(null);
  const all = useMemo(() => around([...layout.at.values(), ...layout.slots]), [layout]);
  const live = useRef({ all, eye });
  live.current = { all, eye };
  const far = useEye(eye, ({ z }) => (z < READS ? 2 : z < FAR ? 1 : 0));

  useLayoutEffect(() => {
    const at = world.current;
    if (!at) return;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const put = () => {
      const { x, y, z } = eye.now();
      at.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
      at.style.setProperty("--z", String(z));
      room.current?.style.setProperty("--grid", `${26 * (z / WHOLE)}px`);
      room.current?.style.setProperty("--shift", `${x}px ${y}px`);
      // As one picture while it moves, and sharp again when it rests.
      at.style.willChange = "transform";
      hold(true);
      clearTimeout(rest);
      rest = setTimeout(() => {
        hold(false);
        at.style.willChange = "auto";
      }, 160);
    };
    put();
    const over = eye.hear(put);
    return () => {
      over();
      clearTimeout(rest);
      hold(false);
    };
  }, [eye, room]);

  const move = useRef(
    (_: (view: ReturnType<Eye["now"]>, w: number, h: number) => ReturnType<Eye["now"]>) => {},
  );
  move.current = (by) => {
    const { clientWidth: w = 0, clientHeight: h = 0 } = room.current ?? {};
    eye.set(held(by(eye.now(), w, h), live.current.all, w, h));
  };

  useEffect(() => {
    const at = room.current;
    if (!at) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const { left, top } = at.getBoundingClientRect();
      const line = event.deltaMode === 1 ? 16 : 1;
      // Two fingers that close or open come as a wheel with this key held.
      if (event.ctrlKey || event.metaKey) {
        const by = Math.exp(Math.max(-30, Math.min(30, -event.deltaY * line)) * 0.01);
        move.current((v) => zoomed(v, by, event.clientX - left, event.clientY - top));
      } else {
        const [dx, dy] =
          event.shiftKey && !event.deltaX ? [event.deltaY, 0] : [event.deltaX, event.deltaY];
        move.current((v) => ({ ...v, x: v.x - dx * line, y: v.y - dy * line }));
      }
    };
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const on = event.target as HTMLElement;
      if (on.closest("textarea, input, select") || at.hidden || at.closest("[inert]")) return;
      const way = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[
        event.key
      ];
      const by = { "+": 1.25, "=": 1.25, "-": 0.8 }[event.key];
      if (way)
        move.current((v) => ({
          ...v,
          x: v.x + (way[0] ?? 0) * ARROW,
          y: v.y + (way[1] ?? 0) * ARROW,
        }));
      else if (by) move.current((v, w, h) => zoomed(v, by, w / 2, (h - BAR) / 2));
      else return;
      event.preventDefault();
    };
    at.addEventListener("wheel", wheel, { passive: false });
    addEventListener("keydown", key);
    return () => {
      at.removeEventListener("wheel", wheel);
      removeEventListener("keydown", key);
    };
  }, [room]);

  // What has lain in front of him for a while is not new any more.
  const watched = useRef(onSeen);
  watched.current = onSeen;
  const names = [...fresh].sort().join(" ");
  useEffect(() => {
    if (!names) return;
    const timers = new Map<Element, ReturnType<typeof setTimeout>>();
    const watch = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          clearTimeout(timers.get(target));
          if (!isIntersecting) continue;
          const look = () => {
            if (document.visibilityState !== "visible")
              timers.set(target, setTimeout(look, SEEN_MS));
            else watched.current((target as HTMLElement).dataset.thing ?? "");
          };
          timers.set(target, setTimeout(look, SEEN_MS));
        }
      },
      { threshold: 0.6 },
    );
    for (const id of names.split(" ")) {
      const card = world.current?.querySelector(`[data-thing="${id}"]`);
      if (card) watch.observe(card);
    }
    return () => {
      watch.disconnect();
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [names]);

  const hand = useRef<{ x: number; y: number; moved: boolean }>(undefined);
  const down = (event: Press) => {
    if (event.button > 1) return;
    hand.current = { x: event.clientX, y: event.clientY, moved: false };
  };
  const drag = (event: Press<HTMLElement>) => {
    const at = hand.current;
    if (!at || event.buttons === 0) return;
    const [dx, dy] = [event.clientX - at.x, event.clientY - at.y];
    if (!at.moved && Math.hypot(dx, dy) < 5) return;
    if (!at.moved) event.currentTarget.setPointerCapture(event.pointerId);
    hand.current = { x: event.clientX, y: event.clientY, moved: true };
    event.currentTarget.dataset.held = "";
    move.current((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };
  const up = (event: Press<HTMLElement>) => {
    delete event.currentTarget.dataset.held;
  };

  /** The keyboard came to a thing out of sight: the table moves, and the page never scrolls. */
  const show = (id: string | undefined) => {
    const at = room.current;
    const box = id === undefined ? undefined : layout.at.get(id);
    if (!at || !box) return;
    at.scrollTo(0, 0);
    const to = into(eye.now(), { ...box, h: box.h + 40 }, at.clientWidth, at.clientHeight - BAR);
    const { x, y } = eye.now();
    if (to.x !== x || to.y !== y) eye.go(to);
  };

  /** A group that goes on in another place is counted once. */
  const isFirst = (group: Group, i: number) =>
    layout.labels.findIndex((one) => one.group === group) === i;
  const count = (group: Group) => countOf(inGroup(things, group));
  return (
    <section
      ref={room}
      className="table"
      hidden={hidden}
      aria-label="The table. Arrow keys move it, plus and minus bring it nearer and farther."
      onPointerDown={down}
      onPointerMove={drag}
      onPointerUp={up}
      onPointerCancel={up}
      onClickCapture={(event) => {
        // The end of a move is no press on what lies under the hand.
        if (hand.current?.moved) {
          event.preventDefault();
          event.stopPropagation();
        }
        hand.current = undefined;
      }}
      onFocus={(event) => {
        if (!event.target.matches(":focus-visible")) return;
        show((event.target as HTMLElement).closest<HTMLElement>("[data-thing]")?.dataset.thing);
      }}
    >
      <div ref={world} className="world" data-far={["", "names", "none"][far] || undefined}>
        <svg className="grows" width="1" height="1" aria-hidden="true">
          {layout.lines.map(({ from, to, d }) => (
            <path key={`${from} ${to}`} d={d} pathLength={1} />
          ))}
        </svg>
        {layout.labels.map(({ group, name, x, y }, i) => (
          <h2 key={`${x} ${y}`} className="group-name" style={{ left: x, top: y }}>
            <span>
              {name}
              {group !== "yours" && isFirst(group, i) && count(group) > 0 && (
                <span className="muted"> {count(group)}</span>
              )}
            </span>
          </h2>
        ))}
        {layout.slots.map((slot) => (
          <Working key={slot.key} helper={slot.helper} box={slot} />
        ))}
        {things.map((thing) => {
          const box = layout.at.get(thing.id);
          if (!box || thing.gone || thing.mark === "leave") return null;
          return (
            <Card
              key={thing.id}
              {...{ thing, box, source, sample }}
              isNew={fresh.has(thing.id)}
              onOpen={() => onOpen(thing.id)}
              onAnswer={onAnswer && thing.found ? (mark) => onAnswer(thing.id, mark) : undefined}
            />
          );
        })}
      </div>
      <Edges {...{ eye, room, fresh }} at={layout.at} />
      <Zoom eye={eye} move={move} all={all} room={room} />
    </section>
  );
}

/** The place of what somebody is at work on: it is there only as long as that is so. */
function Working({ helper, box }: { helper: RoomHelper; box: Box }) {
  return (
    <div
      className="working"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      data-low={box.h < 100 ? "" : undefined}
    >
      <p>
        {teamName(helper.agent)}
        {helper.task && <span dir="auto">{helper.task}</span>}
      </p>
    </div>
  );
}

const EDGES = ["left", "right", "up", "down"] as const;

/** What came while he looked elsewhere: at that edge how many, and a press goes there. */
function Edges(props: {
  eye: Eye;
  at: Layout["at"];
  fresh: ReadonlySet<string>;
  room: RefObject<HTMLElement | null>;
}) {
  const { eye, at, fresh, room } = props;
  const boxes = [...fresh].flatMap((id) => at.get(id) ?? []);
  const beyond = (view: ReturnType<Eye["now"]>) => {
    const { clientWidth: w = 0, clientHeight: h = 0 } = room.current ?? {};
    return EDGES.map((edge) => boxes.filter((box) => edgeOf(box, view, w, h - BAR) === edge));
  };
  // How many, and how far along the edge: beside the first of them.
  const signs = useEye(eye, (view) => {
    const { clientWidth: w = 0, clientHeight: h = 0 } = room.current ?? {};
    return beyond(view)
      .map((there, i) => {
        const [one] = there;
        if (!one) return "0 0";
        const [from, size, all] =
          i < 2 ? [view.y + one.y * view.z, one.h, h - BAR] : [view.x + one.x * view.z, one.w, w];
        const middle = from + (size * view.z) / 2;
        return `${there.length} ${Math.round(Math.min(Math.max(middle, 48), all - 48) / 4) * 4}`;
      })
      .join(",");
  });
  return signs.split(",").map((sign, i) => {
    const [n, along] = sign.split(" ");
    const edge = EDGES[i];
    if (n === "0" || !edge) return null;
    return (
      <Button
        key={edge}
        className="table-edge"
        data-edge={edge}
        style={{ "--along": `${along}px` } as CSSProperties}
        aria-label={`${n} new, out of sight. Go there`}
        onClick={() => {
          const there = beyond(eye.now())[i];
          const { clientWidth: w = 0, clientHeight: h = 0 } = room.current ?? {};
          if (there?.length) eye.go(fit(around(there), w, h - BAR, Math.max(eye.now().z, 1)));
        }}
      >
        {n} new
        <Icon name={edge} />
      </Button>
    );
  });
}

function Zoom(props: {
  eye: Eye;
  move: RefObject<
    (by: (view: ReturnType<Eye["now"]>, w: number, h: number) => ReturnType<Eye["now"]>) => void
  >;
  all: Box;
  room: RefObject<HTMLElement | null>;
}) {
  const { eye, move, all, room } = props;
  const now = useEye(eye, ({ z }) => Math.round((z / WHOLE) * 100));
  const by = (n: number) => () => move.current((v, w, h) => zoomed(v, n, w / 2, (h - BAR) / 2));
  return (
    <nav className="zoom" aria-label="How near">
      <Button aria-label="Farther" onClick={by(0.8)}>
        <Icon name="minus" />
      </Button>
      <Button
        aria-label={`${now} percent. Show all of the table`}
        title="Show all"
        onClick={() => {
          const at = room.current;
          if (at) eye.go(fit(all, at.clientWidth, at.clientHeight - BAR));
        }}
      >
        {now}%
      </Button>
      <Button aria-label="Nearer" onClick={by(1.25)}>
        <Icon name="plus" />
      </Button>
    </nav>
  );
}
