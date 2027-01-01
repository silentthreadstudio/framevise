/**
 * The top of a film of the six steps: a film strip. Each finished step is the picture he approved,
 * with a tick and its name, pressed to look back; the step now is larger, in the ring of its state,
 * with whose turn it is; the ones to come are their grey numbers. At the right end, all films.
 */
import type { RoomFilmResponse, RoomFilmSummary, StepId } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import { Figure } from "../features/steps/team/Figure.tsx";
import { SHOWN } from "../features/steps/team/team.ts";
import { growingOf, readyWords } from "../features/steps/watch/grow.ts";
import { type Lines, whoLines, whoOf } from "../features/steps/who.ts";
import type { RoomClient } from "../shared/engine/index.ts";
import { Button, Icon } from "../shared/ui/index.ts";
import { useMatch } from "../shared/ui/match.ts";
import { Telling } from "../shared/ui/Telling.tsx";
import { type Face, facesOf } from "./faces.ts";
import { approvalName } from "./words.ts";

/** How often the minutes are counted again. */
const COUNT_MS = 20_000;

/** Too low or too narrow for the strip: the picture stands beside the name. */
const LITTLE = "(max-height: 619px), (max-width: 759px)";

export function StepsBar(props: {
  film: RoomFilmSummary;
  /** The film itself, once it is there: its pictures, and who is at work. */
  detail: RoomFilmResponse | undefined;
  client?: RoomClient | undefined;
  /** The step on screen. */
  here: string;
  online: boolean;
  /** How many other films wait for him. */
  waiting: number;
  onFilms(): void;
  onOpen(gateId: string): void;
}) {
  const { film, detail, client, here, online, waiting, onFilms, onOpen } = props;
  const { now, steps, done, of } = film.approvals;
  const little = useMatch(LITTLE);
  const own = detail?.film === film.film ? detail : undefined;
  const who = online ? whoOf(film, own?.work) : undefined;
  const crew = who?.workers.slice(0, SHOWN) ?? [];
  /** The team has the step, and it is sure that nobody works on it. */
  const rests = who?.state === "unheard";
  /** The film is being made, and plays meanwhile: how many of its scenes are ready. */
  const growing = own && growingOf(own);
  /** It is at work also on what he wrote about a step that still waits for his yes. */
  const his = film.gate && who?.state !== "working" && !growing;
  /** What the number on "All films" counts, in words. */
  const others =
    waiting > 0
      ? `${waiting} ${waiting === 1 ? "other film waits" : "other films wait"} for you`
      : "";
  return (
    <header
      className="bar"
      data-part="bar"
      data-steps=""
      data-strip={little ? "small" : "big"}
      data-engine={online ? "online" : "looking"}
    >
      <ol className="steps-strip" aria-label={`Steps, ${done} of ${of} done`}>
        {steps.map(({ id, approved }, i) => {
          const current = id === now;
          const state = current ? (his ? "now" : "theirs") : approved ? "given" : "later";
          const name = approvalName(id);
          const turn =
            state === "now"
              ? "Your turn"
              : state !== "theirs"
                ? undefined
                : rests
                  ? "Stopped"
                  : growing
                    ? readyWords(growing)
                    : "At work";
          const faces = own && client && state !== "later" ? facesOf(own, id as StepId) : [];
          const inside = (
            <>
              <span className="step-face" aria-hidden="true">
                {(state !== "theirs" || faces.length > 0 || crew.length === 0) && (
                  <span className="step-number">{i + 1}</span>
                )}
                {client && (
                  <Picture
                    key={film.film}
                    {...{ faces, client, film: film.film, made: state === "theirs" }}
                  />
                )}
                {state === "theirs" && crew.length > 0 && (
                  <span className="step-crew" data-alone={faces.length > 0 ? undefined : ""}>
                    {crew.slice(0, faces.length > 0 ? 1 : SHOWN).map(({ key, who }, n) => (
                      <Figure key={key} who={who} works at={n} />
                    ))}
                  </span>
                )}
                {id === here && <i className="step-ring" />}
                {approved && !current && (
                  <span className="step-tick">
                    <Icon name="done" />
                  </span>
                )}
              </span>
              <span className="step-words">
                <span className="step-name">{name}</span>
                {turn && (
                  <em className="step-turn" aria-hidden="true">
                    {turn}
                  </em>
                )}
              </span>
              <span className="sr-only">
                {
                  {
                    now: ", waits for you",
                    theirs: growing ? `, with the team, ${readyWords(growing)}` : ", with the team",
                    given: ", done",
                    later: ", comes later",
                  }[state]
                }
              </span>
            </>
          );
          const open = current || approved;
          return (
            <li
              key={id}
              data-state={state}
              data-here={id === here ? "" : undefined}
              data-rests={current && rests ? "" : undefined}
            >
              {open ? (
                <button
                  type="button"
                  className="bare"
                  title={name}
                  data-gate={`${film.film}.${id}`}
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
        All films
        {waiting > 0 && (
          <span className="count" aria-hidden="true">
            {waiting}
          </span>
        )}
        <span className="sr-only">{others && `, ${others}`}</span>
      </Button>
      <WhoWorks film={film} detail={detail} online={online} />
    </header>
  );
}

/** So long the one before stays under the one that comes. */
const COMES_MS = 400;
/** The team saves many in a row while it makes a step: the strip does not follow each of them. */
const STAYS_MS = 10_000;

const nameOf = ({ path, revision }: Face) => `${path} ${revision}`;

/**
 * The first of them that shows something, cut where it shows most; where none does, the number. The
 * one before stays until the next can be seen, and where there is none to see for a while.
 */
function Picture(props: {
  faces: readonly Face[];
  film: string;
  client: RoomClient;
  /** The team is at it. */
  made: boolean;
}) {
  const { faces, film, client, made } = props;
  const [none, setNone] = useState<ReadonlySet<string>>(new Set());
  const want = faces.find((one) => !none.has(nameOf(one)));
  const name = want && nameOf(want);
  const [now, setNow] = useState<Face>();
  const [next, setNext] = useState(want);
  /** It fades in: nothing else comes before it is there. */
  const [fades, setFades] = useState<Element>();
  const since = useRef(Number.NEGATIVE_INFINITY);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `name` says which one `want` is
  useEffect(() => {
    if (!want || fades || (now && nameOf(now) === name)) return;
    const wait = now && made ? since.current + STAYS_MS - performance.now() : 0;
    const timer = setTimeout(() => setNext(want), Math.max(0, wait));
    return () => clearTimeout(timer);
  }, [name, now, fades, made]);
  useEffect(() => {
    if (!fades || !next) return;
    let gone = false;
    const timer = setTimeout(async () => {
      // In a window that nobody sees no frame is drawn: the clock goes on and the fade stands still.
      await Promise.allSettled(fades.getAnimations().map(({ finished }) => finished));
      if (gone) return;
      since.current = performance.now();
      setNow(next);
      setFades(undefined);
    }, COMES_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [fades, next]);

  const both = [now, next].filter((one) => one !== undefined);
  return both
    .filter((one, i) => i === both.length - 1 || nameOf(one) !== nameOf(both[i + 1] ?? one))
    .map((one) => (
      <Telling
        key={nameOf(one)}
        src={client.mediaUrl(film, one.path, one.revision)}
        clip={one.clip}
        onNothing={() => {
          if (one !== next) return;
          setNone((all) => new Set(all).add(nameOf(one)));
          setNext(now);
        }}
        onThere={(seen) => {
          if (one === next && one !== now) setFades(seen);
        }}
      />
    ));
}

/** Who works or waits, said to the screen reader; the strip and the box show it. */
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
    <div className="who sr-only" data-state={state} role="status">
      <strong>{bold}</strong>
      <span className="who-line">
        <span dir="auto">{line}</span>
        {time && <span aria-hidden="true">{time}</span>}
      </span>
    </div>
  );
}
