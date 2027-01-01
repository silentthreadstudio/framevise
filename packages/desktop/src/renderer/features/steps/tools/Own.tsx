/**
 * What the first steps did, for later: the command and where framevise is, each a row like a tool.
 * They are done here again when one of them is gone, after an app was moved for instance. Under them
 * stands the switch for new versions.
 */
import { type ReactNode, useContext, useState } from "react";
import type { SetupHost, SetupWay } from "../../../../preload/bridge.ts";
import { Icon, Switch } from "../../../shared/ui/index.ts";
import { placeOf } from "../home/first/model.ts";
import { useSetup } from "../home/first/use-setup.ts";
import { HOSTS, readHost } from "../home/host.ts";
import { Snippet } from "../home/Snippet.tsx";
import { UpdateContext } from "../home/update/use-update.ts";

const NAMES: Record<SetupWay, string> = {
  folder: "Films folder",
  project: "Your project",
  user: "All your projects",
};

export function Own() {
  const { state, busy, ask } = useSetup(({ command }) => command?.state === "line");
  if (!state) return null;
  const { command, way, hosts, opens, failed } = state;
  const place = placeOf(state, way, readHost());
  const his = way === "user" ? undefined : way;
  const other = (Object.keys(HOSTS) as SetupHost[]).filter(
    (host) => hosts.includes(host) && !place.for.includes(host),
  );
  const kept = readHost();
  const next = other.includes(kept) ? kept : other[0];
  const made = place.for.length > 0;
  const names = place.for.map((host) => HOSTS[host]);
  return (
    <section className="tools-own" aria-labelledby="tools-own">
      <h2 id="tools-own">framevise on this Mac</h2>
      <ul className="tools-list">
        {command && (
          <Line
            id="command"
            name="Command"
            says={command.state === "line" ? "Your terminal does not find it yet" : command.at}
            tone={command.state === "ready" ? "done" : "yours"}
            state={command.state === "ready" ? "Ready" : "Not ready"}
            open={command.state === "line" || command.state === "taken"}
            press={
              command.state === "missing" || command.state === "taken"
                ? {
                    says: busy === "link" ? "Adding it" : "Add it",
                    run: () => ask({ act: "link" }),
                  }
                : undefined
            }
          >
            {command.line && (
              <>
                <h3>Paste this into your terminal once</h3>
                <Snippet text={command.line} what="the line for your terminal" />
              </>
            )}
            {(command.state === "taken" || failed?.act === "link") && (
              <p className="tool-note" role="alert">
                {failed?.why ?? `Something else lies at ${command.at}. Move it away first.`}
              </p>
            )}
            <p className="tool-note">
              Claude Code and OpenCode call framevise by it. To remove it, delete {command.at} and
              its short name fv beside it.
            </p>
          </Line>
        )}
        <Line
          id="folder"
          name={NAMES[way]}
          says={
            made ? `${his ? `${place.at}, for` : "For"} ${names.join(" and ")}` : (place.at ?? "")
          }
          tone={made ? "done" : "idle"}
          state={made ? "Ready" : "Not set up"}
          open={failed !== undefined && failed.act !== "link"}
          press={
            made
              ? his && { says: "Show in Finder", run: () => ask({ act: "show", way: his }) }
              : next && {
                  says: busy === "prepare" ? "Setting it up" : "Use it",
                  run: () => ask({ act: "prepare", way, host: next }),
                }
          }
        >
          {failed && failed.act !== "link" && (
            <p className="tool-note" role="alert">
              {failed.why}
            </p>
          )}
          {made && (
            <div className="tool-opens">
              <h3>Open the Director, from your terminal</h3>
              <Snippet text={opens} what="the command that opens the Director" />
            </div>
          )}
          <div className="tool-more">
            {made && next && (
              <button
                type="button"
                className="bare home-key"
                onClick={() => ask({ act: "prepare", way, host: next, too: true })}
              >
                Set it up for {HOSTS[next]} too
              </button>
            )}
            {his && (
              <button
                type="button"
                className="bare home-key"
                onClick={() => ask({ act: "choose", way: his })}
              >
                Choose another {his}
              </button>
            )}
          </div>
          <p className="tool-note">
            {hosts.length === 0
              ? "Neither Claude Code nor OpenCode is on this Mac yet."
              : his
                ? "The films in it stay where they are when you choose another one."
                : "To undo it, run framevise uninstall --scope user in your terminal."}
          </p>
        </Line>
        <Versions />
      </ul>
    </section>
  );
}

/** Whether the app asks for new versions; none where it does not bring them itself. */
function Versions() {
  const { state, ask } = useContext(UpdateContext);
  if (!state) return null;
  const { has, looks, left = [] } = state;
  const name = "Look for new versions";
  return (
    <li className="tool" data-own="versions" data-tone={looks ? "done" : "idle"}>
      <div className="tool-head">
        <h3>{name}</h3>
        <p className="tool-for">
          You have {has}. The app asks GitHub once a day, and says nothing about you.
        </p>
        <p className="tool-state">{looks ? "On" : "Off"}</p>
        <Switch name={name} on={looks} onSwitch={(on) => void ask(on ? "on" : "off")} />
      </div>
      {left.length > 0 && (
        <p className="tool-note" role="alert">
          The agents and skills in {left.join(" and ")} are not those of {has} yet. To see why, run
          framevise update there in your terminal.
        </p>
      )}
    </li>
  );
}

function Line(props: {
  id: string;
  name: string;
  says: string;
  tone: "done" | "yours" | "idle";
  state: string;
  /** Something in it is for him to read or do. */
  open: boolean;
  press: { says: string; run(): void } | undefined;
  children: ReactNode;
}) {
  const { id, name, says, tone, state, press, children } = props;
  const [mine, setMine] = useState<boolean>();
  const open = mine ?? props.open;
  return (
    <li className="tool" data-own={id} data-tone={tone} data-open={open ? "" : undefined}>
      <div className="tool-head">
        <h3>
          <button
            type="button"
            className="bare tool-name"
            aria-expanded={open}
            aria-controls={`own-${id}`}
            onClick={() => setMine(!open)}
          >
            {name}
            <Icon name={open ? "up" : "down"} />
          </button>
        </h3>
        <p className="tool-for">{says}</p>
        <p className="tool-state">
          {tone === "done" && <Icon name="done" />}
          {state}
        </p>
        {press && (
          <button
            type="button"
            className="bare home-key"
            data-tone={tone === "yours" ? "go" : undefined}
            onClick={press.run}
          >
            {press.says}
          </button>
        )}
      </div>
      <div id={`own-${id}`} className="tool-own" hidden={!open}>
        {open && children}
      </div>
    </li>
  );
}
