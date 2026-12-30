/**
 * Who is at work on a film: one line each where the work itself has the page, and large in its place
 * where there is nothing of it to see yet. Said to the screen reader in one sentence.
 */
import type { RoomFilmResponse } from "@framevise/spec";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GO_ON, minutes, NOBODY, spanOf, whoIn } from "../who.ts";
import { Figure } from "./Figure.tsx";
import { does, onStep, SHOWN, type Worker, working } from "./team.ts";

/** How often the minutes are counted again. */
const COUNT_MS = 20_000;

export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), COUNT_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Those to draw; where nobody is known to work, the Director at rest and what is known instead. */
export function crewOf(detail: RoomFilmResponse, now: number) {
  const { state, since, workers = [] } = whoIn(detail) ?? {};
  if (workers.length > 0) {
    const shown = workers.slice(0, SHOWN);
    return { still: false, all: workers, shown, more: workers.length - shown.length };
  }
  const nobody = state === "unheard" || minutes(since, now) >= 5;
  const rests: Worker = {
    ...{ key: "director", who: "director" },
    ...(nobody
      ? { name: NOBODY, task: `${GO_ON}.` }
      : { name: "The team has it", task: does(detail.stage) }),
  };
  return { still: true, all: [rests], shown: [rests], more: 0 };
}

export const saidOf = (detail: RoomFilmResponse, still: boolean, shown: readonly Worker[]) =>
  still ? `${shown[0]?.name}. ${shown[0]?.task}` : `${working(shown)} ${onStep(detail.stage)}`;

/** One line for each, in the box. */
export function CrewLines({ detail }: { detail: RoomFilmResponse }) {
  const now = useNow();
  const { still, shown, more } = crewOf(detail, now);
  return (
    <>
      <p className="sr-only">{saidOf(detail, still, shown)}</p>
      <ul
        className="crew-lines"
        aria-hidden="true"
        data-still={still ? "" : undefined}
        data-many={shown.length > 1 ? "" : undefined}
      >
        {shown.map(({ key, who, name, task, since }, i) => {
          const time = shown.length === 1 && !still && spanOf(since, now);
          return (
            <li key={key}>
              <Figure who={who} works={!still} at={i} />
              <span>
                <strong>
                  {name}
                  {time && <em> {time}</em>}
                  {more > 0 && i === shown.length - 1 && <em> and {more} more</em>}
                </strong>
                <small dir="auto">{task}</small>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

const MOVE = { duration: 520, easing: "cubic-bezier(0.45, 0, 0.2, 1)" };

/**
 * Whoever is there already goes over to his new place and size, whoever comes does so once there is
 * room, and whoever goes fades where he stood.
 */
function useRoom(keys: string) {
  const list = useRef<HTMLUListElement>(null);
  const were = useRef(new Map<string, { one: HTMLElement; at: DOMRect; size: number }>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: when somebody comes or goes
  useLayoutEffect(() => {
    const items = [...(list.current?.children ?? [])] as HTMLElement[];
    const had = were.current;
    were.current = new Map(
      items.map((one) => {
        const size = one.querySelector("svg")?.getBoundingClientRect().width ?? 1;
        return [one.dataset.key ?? "", { one, at: one.getBoundingClientRect(), size }];
      }),
    );
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || had.size === 0) return;
    const stay = [...were.current.keys()].some((key) => had.has(key));
    for (const [key, { one, at, size }] of were.current) {
      const was = had.get(key);
      if (!was) {
        const from = { opacity: 0, transform: "translateY(14px)" };
        const comes = {
          ...MOVE,
          duration: 420,
          delay: stay ? 260 : 60,
          fill: "backwards",
        } as const;
        one.animate([from, { opacity: 1, transform: "none" }], comes);
        continue;
      }
      const x = was.at.x + was.at.width / 2 - at.x - at.width / 2;
      const from = `translate(${x}px, ${was.at.y - at.y}px) scale(${was.size / size})`;
      one.animate([{ transform: from }, { transform: "none" }], MOVE);
    }
    const stage = list.current?.parentElement;
    const ground = stage?.getBoundingClientRect();
    for (const [key, { one, at, size }] of had) {
      if (were.current.has(key) || !stage || !ground) continue;
      const gone = one.cloneNode(true) as HTMLElement;
      gone.className = "crew-gone";
      gone.setAttribute("aria-hidden", "true");
      gone.style.cssText = `--size:${size}px;left:${at.x - ground.x}px;top:${at.y - ground.y}px;width:${at.width}px`;
      stage.append(gone);
      const goes = gone.animate([{ opacity: 1 }, { opacity: 0 }], { ...MOVE, duration: 220 });
      goes.finished.catch(() => {}).finally(() => gone.remove());
    }
  }, [keys]);
  return list;
}

/** Large, in the place of what they make. */
export function CrewStage({ detail }: { detail: RoomFilmResponse }) {
  const now = useNow();
  const { still, shown, more } = crewOf(detail, now);
  const list = useRoom(shown.map(({ key }) => key).join());
  return (
    <div className="crew-stage" data-still={still ? "" : undefined}>
      <p className="sr-only">{saidOf(detail, still, shown)}</p>
      <ul ref={list} data-n={shown.length} aria-hidden="true">
        {shown.map(({ key, who, name, task, since }, i) => (
          <li key={key} data-key={key}>
            <Figure who={who} works={!still} large at={i} />
            <b>{name}</b>
            <span className="crew-task" dir="auto">
              {task}
            </span>
            {!still && since && <small>{sinceOf(since, now)}</small>}
            {more > 0 && i === shown.length - 1 && <small>and {more} more</small>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function sinceOf(since: string, now: number): string {
  const n = minutes(since, now);
  if (n === 0) return "Just started";
  return spanOf(since, now)?.replace(/^f/, "F") ?? (n === 1 ? "For a minute" : `For ${n} minutes`);
}
