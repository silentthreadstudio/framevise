/** Who of the team works now, and on what: as the engine knows it, and nobody else. */
import type { RoomWork } from "@framevise/spec";
import { atWork, teamName } from "./explore/things.ts";

export function AtWork({ work }: { work: RoomWork | undefined }) {
  const helpers = atWork(work?.helpers);
  return (
    <section aria-labelledby="at-work-now">
      <h2 id="at-work-now" className="side-name">
        At work now
      </h2>
      <ul className="side-work" role="status">
        {helpers.map(({ agent, task, since }) => (
          <li key={`${agent} ${since}`}>
            <b>{teamName(agent)}</b>
            <span dir="auto">{task}</span>
          </li>
        ))}
        {helpers.length === 0 &&
          (work?.director === "working" ? (
            <li>
              <b>The Director</b>
            </li>
          ) : (
            <li data-nobody="">Nobody works on it now. Go on in the chat.</li>
          ))}
      </ul>
    </section>
  );
}
