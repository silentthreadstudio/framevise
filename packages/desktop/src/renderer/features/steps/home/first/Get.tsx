/**
 * The third step: what a first film needs of other makers, side by side, and one button for all.
 * Each can be opened for who makes it, the command to copy and the button for it alone.
 */
import type { Tool, ToolId } from "@framevise/spec";
import { type RefObject, useRef, useState } from "react";
import type { Connection } from "../../../../shared/engine/index.ts";
import { Icon } from "../../../../shared/ui/index.ts";
import type { Member } from "../../team/team.ts";
import { getterOf } from "../../tools/all.ts";
import { comesFrom, FOR, says, tryNext } from "../../tools/model.ts";
import { DOUBLE_MS, Inside, Meter } from "../../tools/Tools.tsx";
import type { useTools } from "../../tools/use-tools.ts";
import { kitOf, lacking, optional, sumOf } from "./model.ts";
import { Stand, type Tone } from "./Stand.tsx";

const TONE: Record<Tool["state"], Tone> = {
  ready: "done",
  installing: "team",
  failed: "wrong",
  missing: "rest",
};

export function Get(props: {
  connection: Connection;
  tools: ReturnType<typeof useTools>;
  heading: RefObject<HTMLHeadingElement | null>;
  done: boolean;
}) {
  const { connection, tools, heading, done } = props;
  const { data = [], getting, installing, error, look } = tools;
  const [open, setOpen] = useState<ToolId>();
  const began = useRef(0);
  const getter = getterOf(connection);
  const kit = kitOf(data);
  const lacks = lacking(data);
  const going = getting.now !== undefined || installing !== undefined;
  const wrong = lacks.filter(({ id, state }) => state === "failed" || getting.refused[id]);
  const size = sumOf(lacks);
  const shown = kit.find(({ tool }) => tool.id === open)?.tool;
  const first = wrong[0];
  if (data.length === 0) {
    return (
      <>
        <h1 ref={heading} tabIndex={-1}>
          Get the tools
        </h1>
        {error ? (
          <>
            <p className="start-wrong" role="alert">
              framevise did not answer, so it is not known what is on your Mac.
            </p>
            <button type="button" className="bare home-key start-go" data-tone="go" onClick={look}>
              Try again
            </button>
          </>
        ) : (
          <p className="start-say" role="status">
            Looking at your Mac.
          </p>
        )}
      </>
    );
  }
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        {done && lacks.length === 0 ? "The tools are here" : "Get the tools"}
      </h1>
      {(!first || going) && (
        <p className="start-say">
          Free programs by other makers. Each comes straight from them, into framevise's own folder.
        </p>
      )}
      <ul className="start-kit">
        {kit.map(({ tool, who }) => (
          <Item
            key={tool.id}
            tool={tool}
            who={who}
            open={open === tool.id}
            waits={getting.now === tool.id || getting.next.includes(tool.id)}
            refused={getting.refused[tool.id] !== undefined && tool.state === "missing"}
            onToggle={() => setOpen(open === tool.id ? undefined : tool.id)}
          />
        ))}
      </ul>
      {shown && (
        <section className="start-inside" id="start-inside" aria-label={`About ${shown.name}`}>
          <Inside tool={shown} trouble={getting.refused[shown.id]} all />
        </section>
      )}
      {first && !going && (
        <p className="start-wrong" role="alert">
          <b>
            {wrong.length > 2 ? "They" : wrong.map(({ name }) => name).join(" and ")} did not
            install.
          </b>{" "}
          {tryNext({ ...first, why: getting.refused[first.id] ?? first.why ?? "" })}
        </p>
      )}
      {going ? (
        <button
          type="button"
          className="bare home-key start-go"
          // The same place that began it: a double press does not end it at once.
          onClick={() => Date.now() - began.current > DOUBLE_MS && getter.stop(installing?.id)}
        >
          Stop
        </button>
      ) : (
        lacks.length > 0 && (
          <button
            type="button"
            className="bare home-key start-go"
            data-tone="go"
            onClick={() => {
              setOpen(undefined);
              began.current = Date.now();
              void getter.start(lacks.map(({ id }) => id));
            }}
          >
            {first ? "Try again" : lacks.length === kit.length ? "Get all" : "Get the rest"}
            {size && <span>{size}</span>}
          </button>
        )
      )}
      <Optional tools={optional(data)} />
    </>
  );
}

function Item(props: {
  tool: Tool;
  who: Member;
  open: boolean;
  /** Its turn comes, or is just beginning. */
  waits: boolean;
  refused: boolean;
  onToggle(): void;
}) {
  const { tool, who, open, waits, refused, onToggle } = props;
  const tone = refused ? "wrong" : TONE[tool.state];
  return (
    <li data-tool={tool.id}>
      <Stand who={[who]} tone={tone}>
        <button
          type="button"
          className="bare"
          aria-expanded={open}
          aria-controls="start-inside"
          onClick={onToggle}
        >
          <b>
            {tool.name}
            <Icon name={open ? "up" : "down"} />
          </b>
          <span className="kit-for">{FOR[tool.id] ?? tool.does}</span>
          <span className="kit-state">
            {tone === "team" ? (
              <Meter tool={tool} />
            ) : tone === "done" ? (
              "Ready"
            ) : tone === "wrong" ? (
              "Did not install"
            ) : waits ? (
              "Comes next"
            ) : (
              (comesFrom(tool) ?? says(tool))
            )}
          </span>
        </button>
      </Stand>
    </li>
  );
}

/** What can wait, named so that nobody misses it later. */
function Optional({ tools }: { tools: readonly Tool[] }) {
  const later = tools.filter(({ state }) => state !== "ready").map(({ name }) => name);
  if (later.length === 0) return null;
  return (
    <p className="start-note">
      For later, when a film asks for it: {later.join(" and ")}, under Tools.
    </p>
  );
}
