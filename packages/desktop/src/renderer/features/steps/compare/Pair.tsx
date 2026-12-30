/** One place of the film in two rounds: beside each other, or one over the other with a line. */
import type { RoomFilmResponse, RoomPair, ShownMedia } from "@framevise/spec";
import { type ReactNode, useRef, useState } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Icon } from "../../../shared/ui/index.ts";
import { reload } from "../../../shared/ui/loads.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import type { Card } from "./Board.tsx";
import { windowOf } from "./sets.ts";
import type { Part, Together } from "./use-together.ts";

export type PairWay = "side" | "line";

const KEPT = "framevise.pair";

/** How he looked at two rounds last is how he sees the next two. */
export function usePairWay(): [PairWay, (way: PairWay) => void] {
  const [way, setWay] = useState<PairWay>(() =>
    globalThis.localStorage?.getItem(KEPT) === "line" ? "line" : "side",
  );
  return [
    way,
    (next) => {
      setWay(next);
      localStorage.setItem(KEPT, next);
    },
  ];
}

/** What was shown under a path, in whichever round. */
export const mediaOf = (detail: RoomFilmResponse, path: string): ShownMedia | undefined =>
  detail.gates
    .flatMap(({ submission, earlier = [] }) => [...earlier, ...(submission ? [submission] : [])])
    .flatMap(({ shown }) => shown?.media ?? [])
    .find((one) => one.path === path);

/** The same seconds of both; none of them where they are pictures. */
export function pairParts(
  detail: RoomFilmResponse,
  pair: RoomPair,
): { parts: Part[]; from: number } {
  const [before, after] = [mediaOf(detail, pair.before.path), mediaOf(detail, pair.after.path)];
  if (before?.seconds === undefined || after?.seconds === undefined) return { parts: [], from: 0 };
  const at = windowOf(pair) ?? {
    before: 0,
    after: 0,
    lasts: Math.max(before.seconds, after.seconds),
  };
  const part = (key: "before" | "after", of: ShownMedia, seconds: number): Part => ({
    ...{ key, path: of.path, seconds, sound: of.sound !== false },
    ...{ from: at[key], lasts: at.lasts },
  });
  return {
    parts: [part("before", before, before.seconds), part("after", after, after.seconds)],
    from: at.after,
  };
}

export function pairCards(of: {
  pair: RoomPair;
  parts: readonly Part[];
  together: Together;
  source: Source;
}): Card[] {
  const { pair, parts, together, source } = of;
  return (["before", "after"] as const).map((key): Card => {
    const { path, round } = pair[key];
    const part = parts.find((one) => one.key === key);
    const name = key === "before" ? "Before" : "After";
    const src = source.client.mediaUrl(source.film, path, `${source.revision}.${round}`);
    return {
      key,
      picture: (
        <>
          {part ? (
            <video
              ref={together.element(key)}
              src={src}
              crossOrigin="anonymous"
              muted={together.heard !== key}
              playsInline
              preload="auto"
              tabIndex={-1}
              aria-label={`${name}, round ${round}`}
              onError={reload}
            />
          ) : (
            <Picture src={src} alt={`${name}, round ${round}`} />
          )}
          {part?.sound && <Hear {...{ together }} of={key} name={name.toLowerCase()} />}
        </>
      ),
      words: (
        <b>
          {name}
          <small>Round {round}</small>
        </b>
      ),
    };
  });
}

/** Of several that play together one is heard. */
export function Hear(props: { together: Together; of: string; name: string }) {
  const { together, of, name } = props;
  const loud = together.heard === of;
  return (
    <button
      type="button"
      className="bare board-sound"
      aria-pressed={loud}
      aria-label={loud ? `Stop the sound of ${name}` : `Hear ${name}`}
      title={loud ? "Sound off" : "Hear this one"}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => together.hear(loud ? undefined : of)}
    >
      <Icon name={loud ? "sound" : "muted"} />
    </button>
  );
}

const STEP = 2;

/** The line between the two: he takes it anywhere on the picture, or moves it with the arrow keys. */
export function Line(): ReactNode {
  const line = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(50);
  const put = (next: number) => {
    const now = Math.min(100, Math.max(0, next));
    line.current?.closest<HTMLElement>(".board")?.style.setProperty("--split", `${now}%`);
    setAt(now);
  };
  const to = (clientX: number) => {
    const box = line.current?.getBoundingClientRect();
    if (box?.width) put(((clientX - box.left) / box.width) * 100);
  };
  return (
    <div
      ref={line}
      className="board-line"
      role="slider"
      tabIndex={0}
      aria-label="The line between before and after. The arrow keys move it."
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(at)}
      aria-valuetext={`${Math.round(at)} percent before, ${Math.round(100 - at)} percent after`}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        to(event.clientX);
      }}
      onPointerMove={(event) => {
        if (event.buttons & 1) to(event.clientX);
      }}
      onKeyDown={(event) => {
        const by = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
        const end = { Home: 0, End: 100 }[event.key];
        if (by === undefined && end === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        put(end ?? at + (by ?? 0) * (event.shiftKey ? 5 : 1));
      }}
    >
      <span>
        <i aria-hidden="true" />
      </span>
    </div>
  );
}

export function PairWays(props: { way: PairWay; onWay(way: PairWay): void }) {
  return (
    <fieldset className="stage-ways">
      <legend className="sr-only">How you see them</legend>
      {(
        [
          ["side", "Side by side"],
          ["line", "With a line"],
        ] as const
      ).map(([one, label]) => (
        <button
          key={one}
          type="button"
          className="bare"
          aria-pressed={props.way === one}
          title={one === "line" ? "One over the other, with a line that you move" : undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => props.onWay(one)}
        >
          {label}
        </button>
      ))}
    </fieldset>
  );
}
