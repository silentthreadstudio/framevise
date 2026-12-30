/**
 * The one line of time under what plays: play, the second, a rail with where he is and his notes on
 * their seconds, and how long it is.
 */
import type { ReactNode } from "react";
import { useRef } from "react";
import { usePaint, useStanding } from "../../../shared/player/use-transport.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { clock } from "../../../shared/words.ts";
import type { Clips } from "../use-clips.tsx";
import { usePlayingStrip } from "./use-playing.ts";

export function TimeLine(props: {
  clips: Clips;
  /** What Play starts. */
  name: string;
  /** What else lies on the rail, at its seconds. */
  children?: ReactNode;
}) {
  const { clips, name, children } = props;
  const { group, rate, ready } = clips;
  const playing = useStanding(group, (p) => p.playing);
  usePlayingStrip(playing);
  const all = useStanding(group, (p) => p.frames);
  const now = useRef<HTMLSpanElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const range = useRef<HTMLInputElement>(null);
  usePaint(group, ({ shown, wanted, frames }) => {
    const out = now.current;
    const input = range.current;
    if (!out || !input) return;
    const second = frames > 0 ? wanted / rate : 0;
    out.dataset.frame = shown === undefined ? "" : String(shown);
    out.textContent = clock(second);
    rail.current?.style.setProperty("--at", `${frames > 1 ? (wanted / (frames - 1)) * 100 : 0}%`);
    input.max = String(Math.max(0, frames - 1));
    input.value = String(wanted);
    input.setAttribute("aria-valuetext", `${clock(second)} of ${clock(frames / rate)}`);
  });
  const length = all / rate;
  /** Each note on its second, and beside the one before where the two would lie on each other. */
  let last = "";
  const pins = clips.pins
    .toSorted((a, b) => (a.from ?? 0) - (b.from ?? 0))
    .map((pin) => {
      const at = `${Math.min(100, ((pin.from ?? 0) / length) * 100)}%`;
      last = last ? `max(${at}, ${last} + 32px)` : at;
      return { ...pin, left: last };
    });
  return (
    <section className="timeline-strip" aria-label="Player">
      <button
        type="button"
        className="bare time-play"
        title={playing ? "Stop (Space)" : `Play (Space)`}
        aria-label={playing ? "Stop" : `Play ${name}`}
        disabled={!ready}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => group.toggle()}
      >
        <Icon name={playing ? "pause" : "play"} />
      </button>
      <span ref={now} className="track-now" />
      <div ref={rail} className="time-rail">
        <span className="time-line">
          <span className="time-past" />
        </span>
        <span className="time-head" />
        <input
          ref={range}
          type="range"
          className="time-range"
          aria-label="Where in the film"
          min={0}
          defaultValue={0}
          disabled={!ready}
          onChange={(event) => {
            group.pause();
            group.go(Number(event.target.value));
          }}
        />
        {length > 0 &&
          pins.map(({ note, number, from = 0, left }) => (
            <button
              key={note.id}
              type="button"
              className="bare time-note"
              data-now={clips.selected === note.id ? "" : undefined}
              // `max` takes a sum without `calc` of its own.
              style={{ left }}
              aria-label={`Comment ${number} at ${clock(from)}: ${note.text}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => clips.onPin({ note, number, from })}
            >
              {number}
              <span className="time-words" aria-hidden="true" dir="auto">
                <b>
                  {number}, at {clock(from)}
                </b>
                {note.text}
              </span>
            </button>
          ))}
        {children}
      </div>
      <span className="time-end" aria-hidden="true">
        {all > 0 ? clock(length) : ""}
      </span>
    </section>
  );
}
