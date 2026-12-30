/**
 * All films, each with its own picture and its state in a word and a colour: first and large the one
 * that waits for him, then the others, and last how a new one is started.
 */
import { type RefObject, useState } from "react";
import type { Connection } from "../../../shared/engine/index.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { Telling } from "../../../shared/ui/Telling.tsx";
import { Figure, memberFor } from "./Crew.tsx";
import { type Face, useFaces } from "./face.ts";
import { HOSTS, NEXT, readHost } from "./host.ts";
import { found, type Listed, says, waitsFor } from "./listed.ts";
import { Snippet } from "./Snippet.tsx";

/** With more films than this there is a field to find one. */
const SEEN_AT_ONCE = 8;

export function Films(props: {
  connection: Connection;
  films: readonly Listed[];
  heading: RefObject<HTMLHeadingElement | null>;
  onOpen(gateId: string): void;
}) {
  const { connection, films, heading, onOpen } = props;
  const [query, setQuery] = useState("");
  const faces = useFaces(connection, films);
  const searched = films.length > SEEN_AT_ONCE;
  const words = searched ? query.trim() : "";
  const shown = words ? found(films, words) : films;
  const [first] = shown;
  /** What waits, or what is being made, stands first and large. Finished films stand side by side. */
  const lead = first && ["waiting", "making", "team"].includes(first.state) ? first : undefined;
  return (
    <main className="home-page">
      <header className="home-head">
        <h1 ref={heading} tabIndex={-1}>
          Your films
        </h1>
        {searched && (
          <label className="home-find">
            <span className="sr-only">Find a film</span>
            <input
              type="text"
              value={query}
              placeholder="Find a film"
              autoComplete="off"
              spellCheck={false}
              onChange={({ target }) => setQuery(target.value)}
              onKeyDown={(event) => event.key === "Escape" && setQuery("")}
            />
          </label>
        )}
        <p className="sr-only" role="status">
          {words && `${shown.length} ${shown.length === 1 ? "film" : "films"} found`}
        </p>
      </header>
      {shown.length === 0 && <p className="home-none">No film by that name.</p>}
      <ul className="films-grid">
        {shown.map((one) => (
          <li key={one.key} data-lead={one === lead ? "" : undefined}>
            <Card one={one} face={faces.get(one.key)} lead={one === lead} onOpen={onOpen} />
          </li>
        ))}
        {!words && (
          <li>
            <Next />
          </li>
        )}
      </ul>
    </main>
  );
}

function Card(props: {
  one: Listed;
  face: Face | undefined;
  lead: boolean;
  onOpen(gateId: string): void;
}) {
  const { one, face, lead, onOpen } = props;
  const { gateId, state } = one;
  const inside = (
    <>
      <Picture key={face?.src} one={one} face={face} />
      <span className="film-words">
        {lead && <Stands one={one} />}
        <b dir="auto">{one.title}</b>
        {lead ? (
          <span className="film-more">{waitsFor(one, face?.choices)}</span>
        ) : (
          <Stands one={one} />
        )}
        {one.why && <span className="film-more">{one.why}</span>}
        {state === "stopped" && (
          <span className="film-more">Nobody works on it now. Write “go on” in the chat.</span>
        )}
        {lead && (
          <span className="home-key film-open" data-tone={state === "waiting" ? "go" : undefined}>
            Open
          </span>
        )}
      </span>
    </>
  );
  const shape = {
    className: "film",
    "data-state": state,
    // Its words stand beside a tall picture, and under a wide one.
    "data-tall": face && face.ratio < 1 ? "" : undefined,
  };
  return gateId ? (
    <button type="button" {...shape} className="bare film" onClick={() => onOpen(gateId)}>
      {inside}
    </button>
  ) : (
    <div {...shape}>{inside}</div>
  );
}

/** Its state: a colour, a sign and a word. */
function Stands({ one }: { one: Listed }) {
  return (
    <span className="film-state">
      {one.state === "done" && <Icon name="done" />}
      {(one.state === "making" || one.state === "team") && <i className="at-work" />}
      {says(one)}
    </span>
  );
}

/** Its picture; while there is none, who works on it, or the first letter of its name. */
function Picture({ one, face }: { one: Listed; face: Face | undefined }) {
  const [none, setNone] = useState(false);
  const works = one.state === "making" || one.state === "team";
  return (
    <span className="film-picture">
      {face?.src && !none ? (
        <Telling src={face.src} clip={face.clip ? {} : undefined} onNothing={() => setNone(true)} />
      ) : (
        // Not before it is known that there is none.
        (face || !one.film) &&
        (works ? (
          <Figure who={memberFor(one.film?.who?.agent, one.film?.stage ?? null)} works />
        ) : (
          <span className="film-letter" aria-hidden="true">
            {one.state === "gone" ? <Icon name="warn" /> : [...one.title][0]?.toUpperCase()}
          </span>
        ))
      )}
    </span>
  );
}

/** A new film starts in the chat; this is what he takes there. */
function Next() {
  return (
    <div className="film film-next">
      <div className="film-picture">
        <Snippet text={NEXT.trim()} what="the beginning of the line" words />
      </div>
      <div className="film-words">
        <b>A new film</b>
        <span className="film-state">Paste it in {HOSTS[readHost()]}, add your idea</span>
      </div>
    </div>
  );
}
