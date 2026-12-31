/** The last of the first steps: the Director is opened from his terminal and is told the idea. */

import type { SetupWay } from "../../../../../preload/bridge.ts";
import { TEAM } from "../../team/team.ts";
import { EXAMPLE, HOSTS } from "../host.ts";
import { Snippet } from "../Snippet.tsx";
import type { StepProps } from "./FirstSteps.tsx";
import { placeOf } from "./model.ts";
import { Stand } from "./Stand.tsx";

const OPEN: Record<SetupWay, string> = {
  folder: "Type this in your terminal",
  project: "Type this in your terminal",
  user: "Type this in your terminal, in any folder",
};

export function Film({ setup, heading }: StepProps) {
  const { opens, way } = setup.state;
  const ready = placeOf(setup.state, way).for;
  const his = ready.filter((one) => one === setup.state.with);
  const hosts = (his.length > 0 ? his : ready).map((one) => HOSTS[one]);
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        What do you want to make?
      </h1>
      <ol className="start-two">
        <li>
          <h2>{OPEN[way]}</h2>
          <Snippet text={opens} what="the command that opens the Director" />
          <p className="start-opens">
            It opens {hosts.length > 1 ? `${hosts.join(" or ")}, and asks once which` : hosts[0]}.
          </p>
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
