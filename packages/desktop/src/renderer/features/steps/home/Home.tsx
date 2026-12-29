/**
 * Where he stands with no film open: the first screen while there is none, else all his films. When
 * the first one appears under the first screen, that screen opens it, never while he types.
 */
import { useEffect, useRef, useState } from "react";
import {
  type Connection,
  NO_ANSWER,
  useConnection,
  useResource,
} from "../../../shared/engine/index.ts";
import { Films } from "./Films.tsx";
import { First } from "./First.tsx";
import { listed } from "./listed.ts";

export function Home({
  connection,
  onOpen,
}: {
  connection: Connection;
  onOpen: (gateId: string | null) => void;
}) {
  const state = useConnection(connection);
  /** How often he asked again: each time the list is read afresh. */
  const [tries, setTries] = useState(0);
  const { data, error } = useResource(
    connection,
    `films#${tries}`,
    (client) => client.list(),
    () => true,
  );
  const heading = useRef<HTMLHeadingElement>(null);
  // Coming back from a film takes away what had focus.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  /** The first screen came up: it stays until he opens something, whatever arrives. */
  const [began, setBegan] = useState(false);
  const none = data !== undefined && data.films.length === 0 && !data.unopened;
  useEffect(() => {
    if (none) setBegan(true);
  }, [none]);
  const trying = tries > 0 && !data && !error;
  const offered = state.status === "online" && (error === NO_ANSWER || trying);
  // The button leaves once the list is here.
  useEffect(() => {
    if (offered || (document.activeElement && document.activeElement !== document.body)) return;
    heading.current?.focus({ preventScroll: true });
  }, [offered]);

  const title = (
    <h1 ref={heading} tabIndex={-1} className="sr-only">
      Films
    </h1>
  );
  if (data && (none || began)) {
    return (
      <div className="step home" data-form="page" data-home="first">
        {title}
        <First first={listed(data.films)[0]} onOpen={onOpen} />
      </div>
    );
  }
  if (data) {
    return (
      <div className="step home" data-form="page" data-home="films">
        {title}
        <Films connection={connection} films={listed(data.films, data.unopened)} onOpen={onOpen} />
      </div>
    );
  }
  return (
    <div className="step home" data-home="waiting">
      <main className="home-wait">
        {title}
        {error ? (
          <p role="alert">
            Could not list the films: {error}.
            {tries > 0 && ` Tried again ${tries === 1 ? "1 time" : `${tries} times`}.`}
          </p>
        ) : (
          <p role="status">Looking for your films.</p>
        )}
        {offered && (
          <button
            type="button"
            className="bare home-again again"
            aria-disabled={trying || undefined}
            onClick={trying ? undefined : () => setTries((n) => n + 1)}
          >
            Try again
          </button>
        )}
      </main>
    </div>
  );
}
