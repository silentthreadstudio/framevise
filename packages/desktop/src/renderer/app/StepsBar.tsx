/**
 * The top of a film of the six steps: a film strip. Each finished step is the picture he approved,
 * with a tick and its name, pressed to look back; the step now is larger, in the ring of its state,
 * with whose turn it is; the ones to come are their grey numbers. At the right end, all films.
 */
import type { RoomFilmResponse, RoomFilmSummary, StepId } from "@framevise/spec";
import { useEffect, useState } from "react";
import type { RoomClient } from "../shared/engine/index.ts";
import { Button, Icon } from "../shared/ui/index.ts";
import { type Face, faceOf } from "./faces.ts";
import { focusOf } from "./focus.ts";
import { type Lines, whoLines } from "./who.ts";
import { approvalName } from "./words.ts";

/** How often the minutes are counted again. */
const COUNT_MS = 20_000;

/** Where what is seen takes the whole page, the strip is small: the picture beside the name. */
const SMALL = new Set(["explore"]);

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
  const own = detail?.film === film.film ? detail : undefined;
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
      data-strip={SMALL.has(here) ? "small" : "big"}
      data-engine={online ? "online" : "looking"}
    >
      <ol className="steps-strip" aria-label={`Steps, ${done} of ${of} done`}>
        {steps.map(({ id, approved }, i) => {
          const current = id === now;
          const state = current ? (film.gate ? "now" : "theirs") : approved ? "given" : "later";
          const name = approvalName(id);
          const turn = state === "now" ? "Your turn" : state === "theirs" ? "At work" : undefined;
          const face = own && client && state !== "later" ? faceOf(own, id as StepId) : undefined;
          const inside = (
            <>
              <span className="step-face" aria-hidden="true">
                <span className="step-number">{i + 1}</span>
                {face && client && (
                  <Picture key={face.path} face={face} film={film.film} client={client} />
                )}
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

/** Where a clip's middle is of one colour, a fade or a pause, another moment of it stands. */
const MOMENTS = [0.5, 0.34, 0.66, 0.15];

/** A still or a frame of a clip, cut where it shows most; where it shows nothing, the number. */
function Picture({ face, film, client }: { face: Face; film: string; client: RoomClient }) {
  const [gone, setGone] = useState(false);
  const [at, setAt] = useState<string>();
  const [moment, setMoment] = useState(0);
  if (gone) return null;
  const src = client.mediaUrl(film, face.path, face.revision);
  /** Cuts what has arrived; false where there is nothing to see in it. */
  const cut = (seen: HTMLImageElement | HTMLVideoElement): boolean => {
    const frame = seen.parentElement;
    const ratio = frame?.clientHeight ? frame.clientWidth / frame.clientHeight : 2;
    const focus = focusOf(seen, ratio);
    if (focus) setAt(`${focus.x}% ${focus.y}%`);
    return focus !== undefined;
  };
  // Not shown before it is cut: it does not jump.
  const style = at === undefined ? { opacity: 0 } : { objectPosition: at };
  const seek = (video: HTMLVideoElement, which: number) => {
    const seconds = face.clip?.seconds ?? video.duration;
    if (Number.isFinite(seconds)) video.currentTime = seconds * (MOMENTS[which] ?? 0.5);
  };
  return face.clip ? (
    <video
      src={src}
      style={style}
      crossOrigin="anonymous"
      muted
      preload="auto"
      tabIndex={-1}
      onLoadedData={({ currentTarget }) => seek(currentTarget, 0)}
      onSeeked={({ currentTarget }) => {
        if (cut(currentTarget)) return;
        if (moment + 1 >= MOMENTS.length) return setGone(true);
        setMoment(moment + 1);
        seek(currentTarget, moment + 1);
      }}
      onError={() => setGone(true)}
    />
  ) : (
    <img
      src={src}
      style={style}
      crossOrigin="anonymous"
      alt=""
      draggable={false}
      onLoad={({ currentTarget }) => {
        if (!cut(currentTarget)) setGone(true);
      }}
      onError={() => setGone(true)}
    />
  );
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
