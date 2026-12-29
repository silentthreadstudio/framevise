/**
 * The top line of a film of the six steps: the steps as words, each finished one with a tick and
 * pressed to look back at it, then quietly the film's name, which is the way to all films, and whose
 * turn it is. It lies on the ground of the page under it.
 */
import type { RoomFilmResponse, RoomFilmSummary } from "@framevise/spec";
import { useEffect, useState } from "react";
import { Button, Icon } from "../shared/ui/index.ts";
import { type Lines, whoLines } from "./who.ts";
import { approvalName } from "./words.ts";

/** How often the minutes are counted again. */
const COUNT_MS = 20_000;

export function StepsBar(props: {
  film: RoomFilmSummary;
  /** The film itself, once it is there: who is at work. */
  detail: RoomFilmResponse | undefined;
  /** The step on screen. */
  here: string;
  online: boolean;
  /** How many other films wait for him. */
  waiting: number;
  onFilms(): void;
  onOpen(gateId: string): void;
}) {
  const { film, detail, here, online, waiting, onFilms, onOpen } = props;
  const { now, steps, done, of } = film.approvals;
  /** What the small number on the films icon counts, in words. */
  const others =
    waiting > 0
      ? `${waiting} ${waiting === 1 ? "other film waits" : "other films wait"} for you`
      : "";
  return (
    <header
      className="bar"
      data-part="bar"
      data-steps=""
      data-engine={online ? "online" : "looking"}
    >
      <ol className="steps-line" aria-label={`Steps, ${done} of ${of} done`}>
        {steps.map(({ id, approved }) => {
          const current = id === now;
          const state = current ? (film.gate ? "now" : "theirs") : approved ? "given" : "later";
          const name = approvalName(id);
          const inside = (
            <>
              {approved && !current && <Icon name="done" />}
              <span className="step-name">{name}</span>
              <span className="sr-only">
                {
                  {
                    now: ", waits for you",
                    theirs: ", with the team",
                    given: ", done",
                    later: ", comes later",
                  }[state]
                }
              </span>
            </>
          );
          const open = current || approved;
          return (
            <li key={id} data-state={state} data-here={id === here ? "" : undefined}>
              {open ? (
                <button
                  type="button"
                  className="bare"
                  title={name}
                  aria-current={id === here ? "page" : undefined}
                  onClick={id === here ? undefined : () => onOpen(`${film.film}.${id}`)}
                >
                  {inside}
                </button>
              ) : (
                <span title={name}>{inside}</span>
              )}
            </li>
          );
        })}
      </ol>
      <Button
        variant="quiet"
        className="film-name"
        title={`${film.title}: all films${others ? `. ${others}` : ""}`}
        onClick={onFilms}
      >
        <span className="film-name-icon">
          <Icon name="films" />
          {waiting > 0 && (
            <span className="count" aria-hidden="true">
              {waiting}
            </span>
          )}
        </span>
        <span className="film-name-words" dir="auto">
          {film.title}
        </span>
        <span className="sr-only">, all films{others && `, ${others}`}</span>
      </Button>
      <WhoWorks film={film} detail={detail} online={online} />
    </header>
  );
}

function WhoWorks(props: {
  film: RoomFilmSummary;
  detail: RoomFilmResponse | undefined;
  online: boolean;
}) {
  const { film, detail, online } = props;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), COUNT_MS);
    return () => clearInterval(timer);
  }, []);
  const said: Lines = online
    ? whoLines(film, detail, now)
    : { state: "unknown", bold: "Connecting", line: "framevise answers in a moment" };
  const { state, bold, line, time } = said;
  return (
    <div className="who" data-state={state} role="status" title={`${bold}. ${line}${time ?? ""}`}>
      <span className="who-dot" aria-hidden="true" />
      <strong>{bold}</strong>
      <span className="who-line">
        <span dir="auto">{line}</span>
        {time && <span aria-hidden="true">{time}</span>}
      </span>
    </div>
  );
}
