/** The film's time under its sketches: where each moment begins, and what is heard there. */
import { type MomentNow, stamp } from "@framevise/spec";
import { useMemo } from "react";
import { Button, Icon } from "../../../shared/ui/index.ts";
import { fewer } from "../explore/media.ts";
import type { Clock } from "./clock.ts";
import { momentAt } from "./order.ts";
import { useSize } from "./use-size.ts";

/** Two starts nearer than this would lie on each other. */
const APART = 42;

export function Strip(props: {
  now: readonly MomentNow[];
  length: number;
  clock: Clock;
  /** The sound's own loudness from its first second to its last, and how long it is. */
  wave: { bars: readonly number[]; seconds: number } | undefined;
  /** Whether the sketches play with it. */
  heard: boolean;
  chosen: number | undefined;
  /** Those whose start he moved. */
  changed: ReadonlySet<number>;
  onGo(time: number): void;
}) {
  const { now, length, clock, wave, heard, chosen, changed, onGo } = props;
  const [{ w }, line] = useSize<HTMLDivElement>();
  const { at, playing } = clock;
  const share = (seconds: number) => `${(seconds / Math.max(length, 0.01)) * 100}%`;
  const shows = useMemo(() => {
    const x = (i: number) => ((now[i]?.at ?? 0) / Math.max(length, 0.01)) * w;
    const first = now.flatMap((one, i) =>
      one.moment?.big || i === chosen || changed.has(i) ? [i] : [],
    );
    const kept: number[] = [];
    for (const i of [...first, ...now.keys()]) {
      if (!kept.includes(i) && kept.every((k) => Math.abs(x(k) - x(i)) >= APART)) kept.push(i);
    }
    return new Set(kept);
  }, [now, length, w, chosen, changed]);

  const time = at ?? 0;
  const current = now[momentAt(now, time)];
  return (
    <div className="strip" data-playing={at === undefined ? undefined : ""}>
      <Button
        variant="light"
        className="strip-key"
        aria-label={playing ? "Stop" : `Play the sketches${heard ? " with their sound" : ""}`}
        title={playing ? "Stop" : "Play"}
        onClick={playing ? clock.pause : clock.play}
      >
        <Icon name={playing ? "pause" : "play"} />
      </Button>
      <div ref={line} className="strip-line">
        {now.map((one, i) => (
          <div
            key={`${one.of ?? "new"}-${one.at}`}
            className="strip-part"
            data-big={one.moment?.big ? "" : undefined}
            data-chosen={i === chosen ? "" : undefined}
            data-changed={changed.has(i) ? "" : undefined}
            style={{ left: share(one.at), width: share(one.seconds) }}
          >
            {shows.has(i) && <span>{stamp(one.at)}</span>}
            <Wave one={one} wave={wave} width={(one.seconds / Math.max(length, 0.01)) * w} />
          </div>
        ))}
        {at !== undefined && (
          <>
            <i className="strip-rest" style={{ left: share(time) }} />
            <i className="strip-head" style={{ left: share(time) }} />
          </>
        )}
        <input
          type="range"
          aria-label="Go to a second of the film"
          aria-valuetext={`${stamp(time)}, ${current?.title ?? ""}`}
          min={0}
          max={length}
          step={0.1}
          value={time}
          onChange={(event) => onGo(Number(event.target.value))}
          onKeyDown={(event) => {
            const by = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[event.key];
            if (by === undefined) return;
            event.preventDefault();
            onGo(Math.max(0, Math.min(length, time + by * (event.shiftKey ? 5 : 1))));
          }}
        />
      </div>
    </div>
  );
}

/** What is heard in one moment: its own part of the sound, also where he moved it. */
function Wave(props: {
  one: MomentNow;
  wave: { bars: readonly number[]; seconds: number } | undefined;
  width: number;
}) {
  const { one, wave, width } = props;
  const n = Math.max(1, Math.floor(width / 4));
  const path = useMemo(() => {
    if (!wave || !one.was) return undefined;
    const from = (one.was.at / wave.seconds) * wave.bars.length;
    const to = from + (one.seconds / wave.seconds) * wave.bars.length;
    const own = wave.bars.slice(Math.floor(from), Math.max(Math.floor(from) + 1, Math.floor(to)));
    if (own.length === 0) return undefined;
    return fewer(own, n)
      .map(
        (v, i) => `M${i * 4 + 2} ${18 - Math.max(0.5, v * 16.5)}V${18 + Math.max(0.5, v * 16.5)}`,
      )
      .join("");
  }, [wave, one, n]);
  return path ? (
    <svg viewBox={`0 0 ${n * 4} 36`} preserveAspectRatio="none" aria-hidden="true">
      <path d={path} />
    </svg>
  ) : (
    <i className="strip-plain" />
  );
}
