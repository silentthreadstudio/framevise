/**
 * The page of a step that is being made, with the film itself in the hands of the team: who works,
 * the last picture or clip of each, and what a viewer did not understand. Nothing on it can be
 * pressed: it is not finished, and he judges it when it is.
 */
import type { RoomFilmResponse, RoomWork } from "@framevise/spec";
import { type CSSProperties, useContext } from "react";
import { RoomContext } from "../parts/room.ts";
import { crewOf, saidOf as crewSaid, sinceOf } from "./Crew.tsx";
import { Figure } from "./Figure.tsx";
import { nameOf, type Place, saidOf } from "./hands.ts";
import { TimeLeft } from "./TimeLeft.tsx";
import { useNow } from "./time.ts";
import { useHands } from "./use-hands.ts";

/** What stands beside a page on which the film is seen to grow. */
export const STILL_MADE = "Still being made. You choose when it is ready.";
export const isGrowing = (work: RoomWork | undefined) => (work?.pictures?.length ?? 0) > 0;

/** Wider or higher than this, a picture is seen whole in a frame of this shape. */
const SHAPES = [0.45, 2.4] as const;
const ratioOf = ({ picture }: Place) =>
  picture ? Math.min(SHAPES[1], Math.max(SHAPES[0], picture.w / picture.h)) : 0;

export function TeamStage({ detail }: { detail: RoomFilmResponse }) {
  const now = useNow();
  const room = useContext(RoomContext);
  const crew = crewOf(detail, now);
  const { hands, stage } = useHands(
    detail,
    crew,
    now,
    (path, at) => room?.client.mediaUrl(detail.film, path, at) ?? "",
  );
  const { places, more } = hands;
  // The words of whoever stands there are those of now; only the places wait for their turn.
  const words = new Map(crew.all.map((one) => [one.key, one]));
  const shot = places.filter(({ picture }) => picture);
  const sum = shot.reduce((all, one) => all + ratioOf(one), 0);
  const layout = {
    "--sum": sum || 1,
    "--lone": places.length - shot.length,
    "--gaps": places.length - 1,
  } as CSSProperties;
  const last = places.findLastIndex(({ works }) => works);
  return (
    <div ref={stage} className="crew-stage" data-told="" data-still={crew.still ? "" : undefined}>
      <p className="sr-only">
        {[crewSaid(detail, crew.still, crew.shown).replace(/\.?$/, "."), ...saidOf(hands)].join(
          " ",
        )}
      </p>
      <ul
        data-n={places.length}
        data-hands={shot.length > 0 ? "" : undefined}
        style={layout}
        aria-hidden="true"
      >
        {places.map((place, i) => {
          const { key, who, works, says, picture } = place;
          const { name = place.name, task, since } = (works && words.get(key)) || place;
          return (
            <li
              key={key}
              data-key={key}
              data-works={works ? "" : undefined}
              style={picture && ({ "--ratio": ratioOf(place) } as CSSProperties)}
            >
              {who && (
                <span className="crew-seat" data-who={who}>
                  {says && (
                    <span className="crew-says" dir="auto">
                      {says}
                    </span>
                  )}
                  <Figure who={who} works={works} large at={i} told />
                </span>
              )}
              {picture && <span className="crew-shot" data-shot={nameOf(picture)} />}
              {name && (
                <span className="crew-words">
                  <b>{name}</b>
                  <span className="crew-task" dir="auto">
                    {says ? place.task : task}
                  </span>
                  {works && !says && since && <small>{sinceOf(since, now)}</small>}
                  {more > 0 && i === last && <small>and {more} more</small>}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <TimeLeft detail={detail} />
    </div>
  );
}
