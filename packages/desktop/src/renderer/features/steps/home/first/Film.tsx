/** The last of the first steps: the chat is opened in his folder and is told the idea. */
import { TEAM } from "../../team/team.ts";
import { EXAMPLE, HOSTS, readHost } from "../host.ts";
import { Snippet } from "../Snippet.tsx";
import type { StepProps } from "./FirstSteps.tsx";
import { Stand } from "./Stand.tsx";

export function Film({ setup, heading }: StepProps) {
  const { folder, opens, hosts } = setup.state;
  const kept = readHost();
  const host = folder.for.includes(kept) ? kept : (folder.for[0] ?? hosts[0] ?? kept);
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        What do you want to make?
      </h1>
      <ol className="start-two">
        <li>
          <h2>Open {HOSTS[host]} from your terminal</h2>
          <Snippet text={opens[host]} what={`the line that opens ${HOSTS[host]}`} />
        </li>
        <li>
          <h2>Tell it your idea, or try this one</h2>
          <Stand who={TEAM.map(({ id }) => id)} tone="rest" className="start-idea">
            <Snippet text={EXAMPLE} what="the example idea" words go />
          </Stand>
        </li>
      </ol>
      <p className="start-next">Your film opens on this page by itself.</p>
    </>
  );
}
