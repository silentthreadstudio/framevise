/**
 * The bar in the window's title: the way to all films with how many wait, the film's title and what
 * it waits for, its approvals, and one line about the agent.
 */
import type { RoomApprovals, RoomFilmSummary } from "@framevise/spec";
import type { ConnectionState } from "../shared/engine/index.ts";
import { Button, Icon } from "../shared/ui/index.ts";
import { type AgentLine, agentLine, approvalName, filmLine, filmsLine } from "./words.ts";

export function Bar({
  status,
  films,
  gateId,
  onFilms,
}: {
  status: ConnectionState["status"];
  films: readonly RoomFilmSummary[] | undefined;
  /** The gate on screen, or null on the films. */
  gateId: string | null;
  onFilms: () => void;
}) {
  // With no engine there is no film to speak of: the screen under the bar says why.
  const slug = status === "offline" || gateId === null ? undefined : gateId.split(".")[0];
  const film = films?.find((f) => f.film === slug);
  const onScreen = slug === undefined ? (films ?? []) : film ? [film] : [];
  const waiting = films?.filter((f) => f.gate).length ?? 0;
  const title = slug === undefined ? "Films" : (film?.title ?? slug);
  const line =
    status === "offline"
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
          {waiting > 0 && (
            <>
              <span className="count" aria-hidden="true">
                {waiting}
              </span>
              <span className="sr-only">, {waiting} waiting for you</span>
            </>
          )}
        </Button>
      )}
      <div className="bar-title">
        <p title={title}>{title}</p>
        <p>{line}</p>
      </div>
      <div className="bar-middle">{film && <Approvals approvals={film.approvals} />}</div>
      <Agent line={agentLine(status, onScreen)} />
    </header>
  );
}

/** The approvals as one list, with the current one marked. They are read, not pressed. */
function Approvals({ approvals: { done, of, now, steps } }: { approvals: RoomApprovals }) {
  if (of === 0) return null;
  const at = steps.findIndex((step) => step.id === now);
  return (
    <>
      <ol className="approvals" aria-label={`Approvals, ${done} of ${of} given`}>
        {steps.map((step) => {
          const current = step.id === now;
          return (
            <li
              key={step.id}
              className={current ? "now" : step.approved ? "given" : undefined}
              aria-current={current ? "step" : undefined}
            >
              <span>{approvalName(step.id)}</span>
              <span className="sr-only">{step.approved ? ", approved" : ", not approved"}</span>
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
