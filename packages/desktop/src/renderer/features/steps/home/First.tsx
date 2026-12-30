/**
 * The first time, with no film yet: three steps to the first one, and the team that will make it.
 * Nothing is written here, a film starts in the chat; it opens on this page as soon as it is there.
 */
import { STEP_IDS, STEP_NAMES } from "@framevise/spec";
import { type RefObject, useState } from "react";
import { EXAMPLE, HOSTS, type Host, installLine, keepHost, readHost } from "./host.ts";
import { Snippet } from "./Snippet.tsx";
import { Team } from "./Team.tsx";

/** "Intent, Explore, ... and Film". */
const NAMES = STEP_IDS.map((id) => STEP_NAMES[id]);
const SIX = `${NAMES.slice(0, -1).join(", ")} and ${NAMES.at(-1)}`;

export function First({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  const [host, setHost] = useState(readHost);
  const take = (to: Host) => {
    keepHost(to);
    setHost(to);
  };
  return (
    <main className="home-page first">
      <div className="first-words">
        <h1 ref={heading} tabIndex={-1}>
          What do you want to make?
        </h1>
        <ol className="first-steps">
          <li>
            <div className="first-head">
              <h2>In a folder for your films, run this once</h2>
              <fieldset className="first-hosts">
                <legend className="sr-only">The chat you use</legend>
                {(Object.keys(HOSTS) as Host[]).map((one) => (
                  <button
                    key={one}
                    type="button"
                    className="bare"
                    aria-pressed={one === host}
                    onClick={() => take(one)}
                  >
                    {HOSTS[one]}
                  </button>
                ))}
              </fieldset>
            </div>
            <Snippet text={installLine(host)} what="the command" />
          </li>
          <li>
            <h2>Open {HOSTS[host]} in that folder and tell it your idea</h2>
            <Snippet text={EXAMPLE} what="the example idea" words />
          </li>
          <li>
            <h2>Look and decide here</h2>
            <p>
              Your film opens on this page by itself. It is made in six steps, and each one waits
              for your yes: {SIX}.
            </p>
          </li>
        </ol>
      </div>
      <Team />
    </main>
  );
}
