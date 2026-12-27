/** The films the engine knows: where each one is, what waits on the owner and what is running. */
import type { Job, RoomFilmSummary } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import {
  type Connection,
  NO_ANSWER,
  useConnection,
  useResource,
} from "../../shared/engine/index.ts";
import { Notice } from "../../shared/ui/index.ts";
import { stepName } from "../../shared/words.ts";

export function Films({
  connection,
  onOpen,
}: {
  connection: Connection;
  onOpen: (gateId: string) => void;
}) {
  const state = useConnection(connection);
  /** How often the owner asked again: each time the list is read afresh. */
  const [tries, setTries] = useState(0);
  const { data, error } = useResource(
    connection,
    `films#${tries}`,
    (client) => client.films(),
    () => true,
  );
  const heading = useRef<HTMLHeadingElement>(null);
  // Coming back from a gate takes away what had focus.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const trying = tries > 0 && !data && !error;
  const offered = state.status === "online" && (error === NO_ANSWER || trying);
  // The button leaves once the list is here.
  useEffect(() => {
    if (offered || (document.activeElement && document.activeElement !== document.body)) return;
    heading.current?.focus({ preventScroll: true });
  }, [offered]);
  return (
    <main className="films">
      <h1 ref={heading} tabIndex={-1}>
        Films
      </h1>
      {state.status === "offline" && (
        <Notice tone="bad">
          The engine is not running. Any framevise command starts it, and this page connects by
          itself.
        </Notice>
      )}
      {error && (
        <Notice tone="bad">
          Could not list the films: {error}.
          {tries > 0 && ` Tried again ${tries === 1 ? "1 time" : `${tries} times`}.`}
        </Notice>
      )}
      {offered && (
        <button
          type="button"
          className="again"
          aria-disabled={trying || undefined}
          onClick={trying ? undefined : () => setTries((n) => n + 1)}
        >
          Try again
        </button>
      )}
      {data ? (
        <FilmList films={data} onOpen={onOpen} />
      ) : (
        state.status !== "offline" && !error && <p className="muted">Loading the films.</p>
      )}
    </main>
  );
}

/** Films waiting on the owner come first. */
export function FilmList({
  films,
  onOpen,
}: {
  films: readonly RoomFilmSummary[];
  onOpen: (gateId: string) => void;
}) {
  if (films.length === 0) {
    return (
      <div className="no-films">
        <p className="muted">No films yet</p>
        <h2>Write your idea in the chat</h2>
        <p>
          One sentence is enough: “A short video about why ice floats.” Your film appears here by
          itself, and you say yes to each step.
        </p>
      </div>
    );
  }
  const sorted = families(films);
  const waiting = films.filter((film) => film.gate).length;
  return (
    <>
      <p className={waiting > 0 ? "waiting yours" : "waiting"}>
        {waiting > 0 ? `${waiting} waiting on you` : "Nothing waits on you"}
      </p>
      <ul className="film-list">
        {sorted.map((film) =>
          film.steps ? (
            <StepsRow key={film.film} film={film} of={versionOf(film, films)} onOpen={onOpen} />
          ) : (
            <li key={film.film} className={film.gate ? "film-row yours" : "film-row"}>
              <div className="film-name">
                <h2>{film.film}</h2>
                <p className="muted">
                  {film.stage ? `Stage: ${film.stage}` : "Every stage is done"}
                  {film.mode === "lab" && " · lab"}
                </p>
              </div>
              <p className="film-job">{film.job && describeJob(film.job)}</p>
              {film.gate ? (
                <button type="button" onClick={() => film.gate && onOpen(film.gate.gate_id)}>
                  Review {film.gate.stage}
                  <span className="sr-only"> of {film.film}</span>
                </button>
              ) : (
                <p className="muted">Nothing waits on you</p>
              )}
            </li>
          ),
        )}
      </ul>
    </>
  );
}

/** The films `film` is a later version of, the first one first. */
function before(film: RoomFilmSummary, films: readonly RoomFilmSummary[]): RoomFilmSummary[] {
  const found: RoomFilmSummary[] = [];
  let at: RoomFilmSummary | undefined = film;
  while (at?.after) {
    const { after }: RoomFilmSummary = at;
    at = films.find((one) => one.film === after);
    // Two films that name each other are no order.
    if (at === film || (at && found.includes(at))) return [];
    if (!at) break;
    found.unshift(at);
  }
  return found;
}

/** Which version of which film it is; none for a first one, or when the film before is not here. */
function versionOf(film: RoomFilmSummary, films: readonly RoomFilmSummary[]) {
  const earlier = before(film, films);
  const [first] = earlier;
  return first && `Version ${earlier.length + 1} of ${first.title}`;
}

/** Waiting films first, by name, and every version right after the one it was made from. */
function families(films: readonly RoomFilmSummary[]): RoomFilmSummary[] {
  const groups = new Map<string, { film: RoomFilmSummary; version: number }[]>();
  for (const film of films) {
    const earlier = before(film, films);
    const name = (earlier[0] ?? film).film;
    groups.set(name, [...(groups.get(name) ?? []), { film, version: earlier.length }]);
  }
  return [...groups]
    .map(([name, group]) => ({ name, group, waits: group.some(({ film }) => film.gate) }))
    .sort((a, b) => Number(b.waits) - Number(a.waits) || a.name.localeCompare(b.name))
    .flatMap(({ group }) =>
      group
        .sort((a, b) => a.version - b.version || a.film.film.localeCompare(b.film.film))
        .map(({ film }) => film),
    );
}

/** A new film, by its name and its step. It can be opened while nothing waits, to look back. */
function StepsRow({
  film,
  of,
  onOpen,
}: {
  film: RoomFilmSummary;
  /** "Version 2 of ...", when it is one. */
  of: string | undefined;
  onOpen: (gateId: string) => void;
}) {
  const { gate, stage, job } = film;
  // A new version is called by its number until it has a name that the first one does not have.
  const named = !of || (film.title !== film.film && !of.endsWith(` of ${film.title}`));
  const title = named ? film.title : of;
  const step = stepName(gate?.stage ?? stage ?? "cut");
  return (
    <li className={gate ? "film-row yours" : "film-row"}>
      <div className="film-name">
        <h2 dir="auto">{title}</h2>
        <p className="muted">
          {of && named && `${of} · `}
          {stage ? step : "Finished"}
        </p>
      </div>
      <p className="film-job">{job && "The Director's makers are working"}</p>
      <button
        type="button"
        onClick={() => onOpen(gate?.gate_id ?? `${film.film}.${stage ?? "cut"}`)}
      >
        {gate ? `Go to ${step}` : "Open"}
        <span className="sr-only"> of {title}</span>
      </button>
    </li>
  );
}

function describeJob({ kind, status, progress, reason }: Job): string {
  const done = progress === undefined ? "" : ` · ${Math.round(progress * 100)}%`;
  return `Job ${status}: ${kind}${done}${reason ? ` (${reason})` : ""}`;
}
