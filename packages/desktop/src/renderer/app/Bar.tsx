/**
 * The bar under the window's strip: the way to all films with how many wait, the film's title and what
 * it waits for, its approvals, and one line about the agent. A film of the six steps has a line of
 * its own (StepsBar.tsx).
 */
import type { RoomApprovals, RoomFilmResponse, RoomFilmSummary } from "@framevise/spec";
import { isHis } from "../features/steps/home/listed.ts";
import { Top } from "../features/steps/home/Top.tsx";
import type { RoomClient } from "../shared/engine/index.ts";
import { Button, Icon } from "../shared/ui/index.ts";
import { StepsBar } from "./StepsBar.tsx";
import { type AgentLine, agentLine, approvalName, filmLine, type Status } from "./words.ts";

export function Bar({
  status,
  films,
  gateId,
  detail,
  client,
  onFilms,
  onOpen,
  missing,
  first,
}: {
  status: Status;
  films: readonly RoomFilmSummary[] | undefined;
  /** The gate on screen, or null on the films. */
  gateId: string | null;
  /** The film on screen in full, where it goes the six steps. */
  detail?: RoomFilmResponse | undefined;
  /** Where its pictures are loaded from. */
  client?: RoomClient | undefined;
  onFilms: () => void;
  onOpen: (gateId: string) => void;
  /** How many tools that every film needs are missing, once that is known. */
  missing?: number | undefined;
  /** There is no film yet, and the first steps are on screen. */
  first?: boolean | undefined;
}) {
  if (gateId === null || gateId === "tools") {
    return (
      <Top
        {...{
          said: agentLine(status, [])?.words,
          status,
          films,
          gateId,
          first,
          missing,
          onFilms,
          onOpen,
        }}
      />
    );
  }
  // With no engine there is no film to speak of: the screen under the bar says why.
  const gone = status === "offline" || status === "silent" || status === "starting";
  const slug = gone || gateId === null ? undefined : gateId.split(".")[0];
  const film = films?.find((f) => f.film === slug);
  const onScreen = film ? [film] : [];
  const waiting = films?.filter(isHis).length ?? 0;
  if (film?.steps && gateId) {
    return (
      <StepsBar
        film={film}
        detail={detail}
        client={client}
        here={gateId.slice(film.film.length + 1)}
        online={status === "online"}
        waiting={waiting - (isHis(film) ? 1 : 0)}
        onFilms={onFilms}
        onOpen={onOpen}
      />
    );
  }
  const title = film?.title ?? slug;
  const line = gone ? "Not connected" : film ? filmLine(film) : "";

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
        <p role="status">{line}</p>
      </div>
      <div className="bar-middle">
        {film && <Approvals approvals={film.approvals} waits={film.gate !== null} />}
      </div>
      <Agent line={agentLine(status, onScreen)} />
    </header>
  );
}

/**
 * The approvals as one list, with the current one marked: yellow when it waits for the owner, the
 * agent's blue while the agent has it.
 */
function Approvals({
  approvals: { done, of, now, steps },
  waits,
}: {
  approvals: RoomApprovals;
  waits: boolean;
}) {
  if (of === 0) return null;
  const at = steps.findIndex((step) => step.id === now);
  return (
    <>
      <ol className="approvals" aria-label={`Approvals, ${done} of ${of} given`}>
        {steps.map((step) => {
          const current = step.id === now;
          const name = approvalName(step.id);
          return (
            <li
              key={step.id}
              className={current ? (waits ? "now" : "theirs") : step.approved ? "given" : undefined}
              aria-current={current ? "step" : undefined}
            >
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
