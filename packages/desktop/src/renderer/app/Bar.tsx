/**
 * The bar in the window's title: the way to all films with how many wait, the film's title and what
 * it waits for, its approvals, and one line about the agent.
 */
import type { RoomApprovals, RoomFilmSummary } from "@framevise/spec";
import { Button, Icon } from "../shared/ui/index.ts";
import {
  type AgentLine,
  agentLine,
  approvalName,
  filmLine,
  filmsLine,
  type Status,
  workLine,
} from "./words.ts";

export function Bar({
  status,
  films,
  gateId,
  onFilms,
  onOpen,
}: {
  status: Status;
  films: readonly RoomFilmSummary[] | undefined;
  /** The gate on screen, or null on the films. */
  gateId: string | null;
  onFilms: () => void;
  onOpen: (gateId: string) => void;
}) {
  // With no engine there is no film to speak of: the screen under the bar says why.
  const gone = status === "offline" || status === "silent";
  const slug = gone || gateId === null ? undefined : gateId.split(".")[0];
  const film = films?.find((f) => f.film === slug);
  const onScreen = slug === undefined ? (films ?? []) : film ? [film] : [];
  /** Said once, under the film's name, and not on the right too. */
  const work = film && status === "online" ? workLine(film) : undefined;
  const waiting = films?.filter((f) => f.gate).length ?? 0;
  const title = slug === undefined ? "Films" : (film?.title ?? slug);
  const line = gone
    ? "Not connected"
    : slug === undefined
      ? filmsLine(films)
      : film
        ? filmLine(film)
        : "";

  return (
    <header className="bar" data-part="bar" data-engine={status}>
      {slug !== undefined && (
        <Button variant="quiet" className="films-button" title="All films" onClick={onFilms}>
          <span className="sr-only">All films</span>
          <Icon name="films" />
          {/* Its space is kept with nothing in it, so that the bar never moves for it. */}
          <span className="count" aria-hidden="true" data-none={waiting === 0 || undefined}>
            {waiting > 99 ? "99+" : waiting || ""}
          </span>
          {waiting > 0 && <span className="sr-only">, {waiting} waiting for you</span>}
        </Button>
      )}
      <div className="bar-title">
        {/* A right-to-left title is cut at its own end. */}
        <p dir="auto" title={title}>
          {title}
        </p>
        <p data-work={work && !work.away ? "" : undefined} title={work?.words} role="status">
          {work && !work.away && <span className="dot" aria-hidden="true" />}
          {line}
        </p>
      </div>
      <div className="bar-middle">
        {film && (
          <Approvals
            approvals={film.approvals}
            waits={film.gate !== null}
            here={gateId?.slice(film.film.length + 1)}
            // A film of the six steps is gone through here, back and forth.
            onStep={film.steps ? (step) => onOpen(`${film.film}.${step}`) : undefined}
          />
        )}
      </div>
      <Agent line={work ? undefined : agentLine(status, onScreen)} />
    </header>
  );
}

/**
 * The approvals as one list, with the current one marked: yellow when it waits for the owner, the
 * agent's blue while the agent has it. With `onStep` those that are there to be seen are pressed.
 */
function Approvals({
  approvals: { done, of, now, steps },
  waits,
  here,
  onStep,
}: {
  approvals: RoomApprovals;
  waits: boolean;
  /** The one on screen. */
  here: string | undefined;
  onStep: ((step: string) => void) | undefined;
}) {
  if (of === 0) return null;
  const at = steps.findIndex((step) => step.id === now);
  return (
    <>
      <ol className="approvals" aria-label={`Approvals, ${done} of ${of} given`}>
        {steps.map((step) => {
          const current = step.id === now;
          const name = approvalName(step.id);
          const words = (
            <>
              <span className="approval-name">{name}</span>
              <span className="sr-only">
                {current
                  ? waits
                    ? ", waiting for you"
                    : ", with your agent"
                  : step.approved
                    ? ", approved"
                    : ", not approved"}
              </span>
            </>
          );
          return (
            <li
              key={step.id}
              className={current ? (waits ? "now" : "theirs") : step.approved ? "given" : undefined}
              aria-current={current ? "step" : undefined}
              data-here={onStep && step.id === here ? "" : undefined}
            >
              {onStep && step.id !== here && (current || step.approved) ? (
                <button type="button" title={name} onClick={() => onStep(step.id)}>
                  {words}
                </button>
              ) : (
                words
              )}
            </li>
          );
        })}
      </ol>
      <p className="approvals-count" aria-hidden="true">
        {at < 0 ? done : at + 1} of {of}
      </p>
    </>
  );
}

/** Its changes of words are announced; the percent counting up is not. */
function Agent({ line }: { line: AgentLine | undefined }) {
  return (
    <div className="agent" data-tone={line?.tone}>
      {line && <span className="dot" aria-hidden="true" />}
      <span className="agent-words" role="status">
        {line?.words}
      </span>
      {line?.percent && <span className="percent">{line.percent}</span>}
    </div>
  );
}
