/**
 * The top line of a film of the six steps: its name, which is the way to all films, the steps, each
 * finished one with a small picture of what he chose, and who works now.
 */
import type { RoomFilmResponse, RoomFilmSummary, StepId } from "@framevise/spec";
import { useEffect, useState } from "react";
import { chosenIn, lateIn } from "../features/steps/index.ts";
import { Button, Icon } from "../shared/ui/index.ts";
import { type Lines, whoLines } from "./who.ts";
import { approvalName } from "./words.ts";

/** How often the minutes are counted again. */
const COUNT_MS = 20_000;

export function StepsBar(props: {
  film: RoomFilmSummary;
  /** The film itself, once it is there: what he chose, and who is at work. */
  detail: RoomFilmResponse | undefined;
  /** The step on screen. */
  here: string;
  online: boolean;
  /** How many other films wait for him. */
  waiting: number;
  url(path: string, round: number): string | undefined;
  onFilms(): void;
  onOpen(gateId: string): void;
}) {
  const { film, detail, here, online, waiting, url, onFilms, onOpen } = props;
  const { now, steps, done, of } = film.approvals;
  return (
    <header
      className="bar"
      data-part="bar"
      data-steps=""
      data-engine={online ? "online" : "looking"}
    >
      <Button
        variant="quiet"
        className="film-name"
        title={`${film.title}: all films`}
        onClick={onFilms}
      >
        <span className="film-name-icon">
          <Icon name="films" />
          {waiting > 0 && <span className="count" aria-hidden="true" />}
        </span>
        <span className="film-name-words" dir="auto">
          {film.title}
        </span>
        <span className="sr-only">
          , all films{waiting > 0 && `, ${waiting} ${waiting === 1 ? "waits" : "wait"} for you`}
        </span>
      </Button>
      <ol className="steps-line" aria-label={`Steps, ${done} of ${of} done`}>
        {steps.map(({ id, approved }, i) => {
          const current = id === now;
          const state = current ? (film.gate ? "now" : "theirs") : approved ? "given" : "later";
          const name = approvalName(id);
          const inside = (
            <>
              <span className="step-thumb" aria-hidden="true">
                {approved ? (
                  <Small of={detail && chosenIn(detail, id as StepId)} url={url} />
                ) : (
                  i + 1
                )}
              </span>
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
      <WhoWorks film={film} detail={detail} online={online} />
    </header>
  );
}

/** A picture of what he chose; a tick where there is none to show. */
function Small(props: {
  of: ReturnType<typeof chosenIn>;
  url(path: string, round: number): string | undefined;
}) {
  const { of } = props;
  const [failed, setFailed] = useState<string>();
  const src = of && props.url(of.path, of.round);
  if (!src || failed === src) return <Icon name="done" />;
  return of.media.seconds === undefined ? (
    <img src={src} crossOrigin="anonymous" alt="" onError={() => setFailed(src)} />
  ) : (
    <video
      src={`${src}#t=${lateIn(of.media.seconds)}`}
      crossOrigin="anonymous"
      muted
      preload="metadata"
      tabIndex={-1}
      onError={() => setFailed(src)}
    />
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
