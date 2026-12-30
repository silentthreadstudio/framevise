/**
 * Where he stands with no film open: the first screen while there is none, else all his films. When
 * the first film appears under the first screen, it is opened by itself.
 */
import { useEffect, useRef, useState } from "react";
import {
  type Connection,
  NO_ANSWER,
  useConnection,
  useResource,
} from "../../../shared/engine/index.ts";
import { Films } from "./Films.tsx";
import { FirstSteps } from "./first/FirstSteps.tsx";
import { hadFilm, keepHadFilm, listed } from "./listed.ts";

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
  /** The first screen came up: a film that arrives now is the one he has just asked for. */
  const [began, setBegan] = useState(false);
  const none = data !== undefined && data.films.length === 0 && !data.unopened;
  useEffect(() => {
    if (none) setBegan(true);
  }, [none]);
  const some = (data?.films.length ?? 0) > 0;
  useEffect(() => {
    if (some) keepHadFilm();
  }, [some]);
  const trying = tries > 0 && !data && !error;
  const offered = state.status === "online" && (error === NO_ANSWER || trying);
  // Coming back from a film takes away what had focus, and so does the list when it is here.
  const here = data !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another heading stands with the list
  useEffect(() => {
    if (offered || (document.activeElement && document.activeElement !== document.body)) return;
    heading.current?.focus({ preventScroll: true });
  }, [offered, here]);

  /** The film that began while the first screen was up. */
  const fresh = began && data ? listed(data.films)[0]?.gateId : undefined;
  useEffect(() => {
    if (fresh) onOpen(fresh);
  }, [fresh, onOpen]);

  if (data && (none || fresh)) {
    return (
      <div className="step home" data-home="first">
        <FirstSteps connection={connection} heading={heading} again={hadFilm()} />
      </div>
    );
  }
  if (data) {
    return (
      <div className="step home" data-home="films">
        <Films
          connection={connection}
          films={listed(data.films, data.unopened)}
          heading={heading}
          onOpen={onOpen}
        />
      </div>
    );
  }
  return (
    <div className="step home" data-home="waiting">
      <main className="home-wait">
        <h1 ref={heading} tabIndex={-1} className="sr-only">
          Films
        </h1>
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
            className="bare home-key again"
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
