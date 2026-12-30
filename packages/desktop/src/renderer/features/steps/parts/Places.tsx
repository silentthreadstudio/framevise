/**
 * One comment in several places of the film: each a small picture with its second. While he writes
 * he adds and takes away; in the talk a press plays the place.
 */
import type { Box, RoomFilmResponse } from "@framevise/spec";
import { type CSSProperties, useEffect, useRef } from "react";
import type { Player } from "../../../shared/player/transport.ts";
import { usePaint } from "../../../shared/player/use-transport.ts";
import { type Mark, placesOf } from "../../../shared/review/draft.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { moment, second } from "../../../shared/words.ts";
import { fileFor, Still, shownFor } from "../Thumb.tsx";
import type { BarState } from "../use-pen.ts";

/** Over the field: the places so far, and the way to one more. */
export function Places(props: {
  bar: BarState;
  writing: Mark;
  detail: RoomFilmResponse;
  url(path: string): string;
}) {
  const { bar, writing, detail, url } = props;
  const file = fileFor(writing, shownFor(detail, writing), detail.table);
  const places = placesOf(writing);
  const many = places.length > 1;
  // Nothing of it is there before he has said something of a place.
  if (places.length === 0 || !file?.seconds) return null;
  if (!many && !writing.text.trim() && !writing.region) return null;
  return (
    <div className="places">
      {many && (
        <ul aria-label="The places of this comment">
          {places.map(({ time, region }, i) => (
            <li key={`${time} ${region?.x} ${region?.y}`}>
              <button
                type="button"
                className="bare place-see"
                title="Go there"
                aria-label={`Go to ${second(time)}`}
                onClick={() => bar.goTo(time)}
              >
                <Small file={file} time={time} region={region} url={url} />
                {second(time)}
              </button>
              <button
                type="button"
                className="bare place-drop"
                aria-label={`Take ${second(time)} away`}
                title="Take it away"
                onClick={() => bar.dropPlace(i)}
              >
                <Icon name="no" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="bare bar-act place-add"
        aria-pressed={bar.adding}
        onClick={() => bar.addPlaces(!bar.adding)}
      >
        <Icon name="plus" />
        {many ? "One more place" : "Add a place"}
      </button>
      {bar.adding && (
        <p>Go to another moment. Press the picture there, or drag over a part of it.</p>
      )}
    </div>
  );
}

/** What he marked of the picture, small; all of it where he marked nothing. */
function Small(props: {
  file: { path: string; seconds?: number | undefined };
  time: number;
  region: Box | undefined;
  url(path: string): string;
}) {
  const { region, ...rest } = props;
  const part = region && `xywh(${region.x}px ${region.y}px ${region.w}px ${region.h}px)`;
  return (
    <span
      className="place-small"
      style={part ? ({ "--part": part } as unknown as CSSProperties) : undefined}
    >
      <Still {...rest} />
    </span>
  );
}

/** On the picture, while he adds: what to do, and the same with one key. */
export function Adding(props: {
  group: Player & { rate(): number };
  onAdd(): void;
  onDone(): void;
}) {
  const { group, onAdd, onDone } = props;
  const says = useRef<HTMLSpanElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  usePaint(group, ({ wanted }) => {
    if (says.current) says.current.textContent = moment(wanted / group.rate(), 1);
  });
  const done = useRef(onDone);
  done.current = onDone;
  // The arrow keys go to the next moment from here, and Return takes it.
  useEffect(() => {
    add.current?.focus({ preventScroll: true });
    const press = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      done.current();
    };
    addEventListener("keydown", press, true);
    return () => removeEventListener("keydown", press, true);
  }, []);
  return (
    <section className="adding" aria-label="Add a place">
      <button ref={add} type="button" className="bare adding-add" onClick={onAdd}>
        Add <span ref={says} />
      </button>
      <button type="button" className="bare adding-done" onClick={onDone}>
        Done
      </button>
    </section>
  );
}

/** In the talk: every place of what he wrote, each to be played. */
export function PlacesSaid(props: {
  on: Pick<Mark, "at" | "time" | "region" | "also">;
  pictures: readonly (string | undefined)[];
  detail: RoomFilmResponse;
  url(path: string): string;
  onPlay: ((time: number) => void) | undefined;
}) {
  const { on, pictures, detail, url, onPlay } = props;
  const file = fileFor(on, shownFor(detail, on), detail.table);
  return (
    <ul className="places-said" aria-label="The places of this comment">
      {placesOf(on).map(({ time, region }, i) => {
        const made = pictures[i];
        return (
          <li key={`${time} ${region?.x} ${region?.y}`}>
            <button
              type="button"
              className="bare place-see"
              title="Play around it"
              aria-label={`Play around ${second(time)}`}
              disabled={!onPlay}
              onClick={() => onPlay?.(time)}
            >
              {made ? (
                <Small file={{ path: made }} time={0} region={undefined} url={url} />
              ) : (
                file && <Small file={file} time={time} region={region} url={url} />
              )}
              {second(time)}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
