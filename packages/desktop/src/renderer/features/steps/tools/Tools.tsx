/**
 * What films need and framevise does not bring: one list, each with how it stands and three ways to
 * get it. It runs an install only on his press, and shows what runs while it does.
 */
import type { Tool, ToolId } from "@framevise/spec";
import { type RefObject, useEffect, useRef, useState } from "react";
import { type Connection, type RoomClient, useConnection } from "../../../shared/engine/index.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { Snippet } from "../home/Snippet.tsx";
import { getterOf } from "./all.ts";
import {
  FOR,
  lies,
  partDoes,
  partName,
  partState,
  says,
  siteOf,
  sizeOf,
  toneOf,
  tryNext,
  wanted,
} from "./model.ts";
import { Own } from "./Own.tsx";
import { useTools } from "./use-tools.ts";

/** The button that installs becomes the one that stops: a double press does not do both. */
export const DOUBLE_MS = 600;

export function Tools({ connection }: { connection: Connection; onOpen(to: null): void }) {
  const state = useConnection(connection);
  const client = state.status === "looking" ? undefined : state.client;
  const { data, error, reload, look, installing, getting } = useTools(connection);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  /** The rows he opened or closed himself; the first that is wanted is open from the start. */
  const [opened, setOpened] = useState<Partial<Record<ToolId, boolean>>>({});
  const [trouble, setTrouble] = useState<{ id: ToolId; why: string }>();
  const [busy, setBusy] = useState(false);
  /** The first look decides: a row does not close under him when its tool is ready. */
  const start = useRef<ToolId>(undefined);
  if (data && start.current === undefined) start.current = data.find(wanted)?.id;
  const isOpen = (id: ToolId) => opened[id] ?? id === start.current;

  /** How the one that was being installed ended, for who does not see the list. */
  const [ended, setEnded] = useState("");
  const was = useRef<ToolId>(undefined);
  useEffect(() => {
    if (installing) {
      if (was.current !== installing.id) setEnded(`${installing.name}: installing.`);
      was.current = installing.id;
      return;
    }
    const tool = data?.find(({ id }) => id === was.current);
    if (!tool) return;
    was.current = undefined;
    setEnded(`${tool.name}: ${says(tool)}.`);
  }, [data, installing]);

  const act = async (id: ToolId, work: (client: RoomClient) => Promise<Tool>) => {
    if (!client || busy) return;
    setBusy(true);
    setTrouble(undefined);
    try {
      await work(client);
    } catch (e) {
      setTrouble({ id, why: e instanceof Error ? e.message : String(e) });
    }
    setBusy(false);
    reload();
  };

  return (
    <div className="step home" data-home="tools">
      <main className="home-page">
        <h1 ref={heading as RefObject<HTMLHeadingElement>} tabIndex={-1}>
          Tools
        </h1>
        <p className="tools-say">
          Free programs made by other people. framevise brings none of them itself: it works with
          them, and you decide what to install.
        </p>
        <p className="sr-only" role="status">
          {ended}
        </p>
        {data ? (
          <ul className="tools-list">
            {data.map((tool) => (
              <Row
                key={tool.id}
                tool={tool}
                open={isOpen(tool.id)}
                other={installing && installing.id !== tool.id ? installing.name : undefined}
                busy={busy || !client}
                trouble={trouble?.id === tool.id ? trouble.why : undefined}
                onToggle={(open) => setOpened((all) => ({ ...all, [tool.id]: open }))}
                onInstall={() => act(tool.id, (engine) => engine.install(tool.id))}
                // One of several for one press: the others are not begun either.
                onStop={() =>
                  getting.now === tool.id
                    ? getterOf(connection).stop()
                    : act(tool.id, (engine) => engine.stop(tool.id))
                }
              />
            ))}
          </ul>
        ) : error ? (
          <div className="tools-none" role="alert">
            <p>framevise did not answer, so it is not known what is on your Mac.</p>
            <button type="button" className="bare home-key" data-tone="go" onClick={look}>
              Try again
            </button>
          </div>
        ) : (
          <p className="tools-none" role="status">
            Looking at your computer.
          </p>
        )}
        <Own />
      </main>
    </div>
  );
}

interface RowProps {
  tool: Tool;
  open: boolean;
  /** Another one that is being installed: one at a time. */
  other: string | undefined;
  busy: boolean;
  /** Why the last press did nothing. */
  trouble: string | undefined;
  onToggle(open: boolean): void;
  onInstall(): void;
  onStop(): unknown;
}

function Row(props: RowProps) {
  const { tool, open, other, onToggle } = props;
  const tone = toneOf(tool);
  const size = tool.state === "ready" ? undefined : sizeOf(tool);
  const inside = `tool-${tool.id}`;
  return (
    <li className="tool" data-tool={tool.id} data-tone={tone} data-open={open ? "" : undefined}>
      <div className="tool-head">
        <h2>
          <button
            type="button"
            className="bare tool-name"
            aria-expanded={open}
            aria-controls={inside}
            onClick={() => onToggle(!open)}
          >
            {tool.name}
            <Icon name={open ? "up" : "down"} />
          </button>
        </h2>
        <p className="tool-for">
          {FOR[tool.id] ?? tool.does}
          {size && <span className="tool-size">, {size}</span>}
        </p>
        <p className="tool-state">
          {tone === "done" && <Icon name="done" />}
          {tone === "team" && <i className="at-work" />}
          {says(tool)}
        </p>
        <Press {...props} />
      </div>
      {other && open && tool.install && (
        <p className="tool-note">{other} is being installed. One at a time.</p>
      )}
      <div id={inside} hidden={!open}>
        {open && <Inside {...props} />}
      </div>
    </li>
  );
}

/** The one button of a row. One press installs, and opens the row: he sees what runs, and can stop it. */
function Press({ tool, open, other, busy, onToggle, onInstall, onStop }: RowProps) {
  const at = useRef(0);
  if (tool.state === "ready") return null;
  const tone = wanted(tool) || tool.state === "failed" ? "go" : undefined;
  if (tool.state === "installing") {
    return (
      <button
        type="button"
        className="bare home-key"
        aria-label={`Stop installing ${tool.name}`}
        aria-disabled={busy || undefined}
        onClick={() => performance.now() - at.current > DOUBLE_MS && onStop()}
      >
        Stop
      </button>
    );
  }
  if (!tool.install) {
    // There is only something to read.
    return open ? null : (
      <button
        type="button"
        className="bare home-key"
        data-tone={tone}
        aria-label={`Show how to get ${tool.name}`}
        onClick={() => onToggle(true)}
      >
        Show
      </button>
    );
  }
  return (
    <button
      type="button"
      className="bare home-key"
      data-tone={tone}
      aria-label={`${tool.state === "failed" ? "Try again to install" : "Install"} ${tool.name}`}
      aria-disabled={busy || other !== undefined || undefined}
      aria-describedby={open ? `tool-${tool.id}-runs` : undefined}
      onClick={() => {
        // Open, the row says what stands in the way.
        onToggle(true);
        if (busy || other) return;
        at.current = performance.now();
        onInstall();
      }}
    >
      {tool.state === "failed" ? "Try again" : "Install"}
    </button>
  );
}

/** How far it is: a line that fills while its files come, and its last words after that. */
export function Meter({ tool }: { tool: Tool }) {
  const { progress } = tool;
  const part = progress && progress.of > 0 ? Math.min(1, progress.bytes / progress.of) : undefined;
  // Fetched whole, it is still unpacked and tried.
  const fetching = part !== undefined && part < 1;
  return (
    <span className="meter">
      <span>{fetching ? `${Math.floor(part * 100)}%` : "Setting it up"}</span>
      <progress max={1} aria-label={tool.name} {...(fetching ? { value: part } : {})} />
    </span>
  );
}

/** Who makes it, the command to copy and what happened last. */
export function Inside(props: Pick<RowProps, "tool" | "trouble"> & { all?: boolean }) {
  const { tool, trouble, all } = props;
  const { state, output, parts } = tool;
  const failed = state === "failed" || trouble !== undefined;
  const why = trouble ?? tool.why;
  const remove = lies(tool);
  return (
    <div className="tool-inside" data-parts={parts ? "" : undefined}>
      <div className="tool-get">
        {failed ? (
          <div className="tool-wrong" role="alert">
            <p>
              <Icon name="warn" />
              {why}
            </p>
            <p>{tryNext(trouble ? { ...tool, output: [], why: trouble } : tool)}</p>
          </div>
        ) : (
          // Of the libraries each says its own.
          why && (!parts || output) && state !== "installing" && <p className="tool-note">{why}</p>
        )}
        {state === "installing" && (
          <>
            {tool.progress && <Meter tool={tool} />}
            <h3>What it does now</h3>
            <Output lines={output ?? []} name={tool.name} />
          </>
        )}
        {state === "ready" && (
          <p className="tool-there">
            {tool.version ? `Version ${tool.version} is on your Mac.` : "It is on your Mac."}
          </p>
        )}
        {failed && output && <Output lines={output} name={tool.name} short />}
        {(state === "missing" || state === "failed") && (
          <>
            {tool.command && (
              <>
                <h3>
                  {tool.install && !all
                    ? "Or copy this into your terminal"
                    : "Copy this into your terminal"}
                </h3>
                <Snippet text={tool.command} what={`the command for ${tool.name}`} />
              </>
            )}
            <p className="tool-note" id={`tool-${tool.id}-runs`}>
              {tool.blocked ??
                (all && tool.install
                  ? "You do not need it: the button below gets this one for you."
                  : tool.install
                    ? tool.install.runs === tool.command
                      ? "The button runs exactly this command."
                      : `The button runs: ${tool.install.runs}`
                    : "framevise has no button for this one here.")}
            </p>
          </>
        )}
      </div>
      <div className="tool-from">
        {parts ? (
          <>
            <h3>What is in it</h3>
            <Libraries tool={tool} />
          </>
        ) : (
          <>
            <h3>{state === "ready" ? "Its makers" : "Or get it from its makers"}</h3>
            <a className="tool-site" href={tool.site} target="_blank" rel="noreferrer">
              {siteOf(tool.site)}
              <Icon name="out" />
              <span className="sr-only">, opens in your browser</span>
            </a>
            <p className="tool-note">Free. Licence: {tool.licence}.</p>
          </>
        )}
        {state !== "ready" && [tool.size, tool.where].some(Boolean) && (
          <p className="tool-note">{[tool.size, tool.where].filter(Boolean).join(" ")}</p>
        )}
        {remove && (
          <p className="tool-note">
            To remove it, delete <span className="tool-to">{remove}</span>
          </p>
        )}
      </div>
    </div>
  );
}

/** Each library with its own state, licence and website. */
function Libraries({ tool }: { tool: Tool }) {
  // Not his turn while the row itself says that they can wait.
  const lacks = toneOf(tool) === "idle" ? "idle" : "yours";
  return (
    <ul className="tool-parts">
      {tool.parts?.map((part) => {
        const state = partState(part, tool);
        const name = partName(part);
        return (
          <li key={part.name}>
            <b>{name}</b>
            <span className="part-does">
              {[partDoes(part), part.licence].filter(Boolean).join(", ")}
            </span>
            <span className="part-state" data-tone={state === "ready" ? "done" : lacks}>
              {state === "ready" ? (
                <>
                  <Icon name="done" />
                  Ready
                </>
              ) : state === "other" ? (
                `Version ${part.found ?? "unknown"}, needs ${part.version}`
              ) : (
                state === "missing" && "Missing"
              )}
            </span>
            <a
              href={part.site}
              target="_blank"
              rel="noreferrer"
              aria-label={`${name}, its website`}
            >
              <Icon name="out" />
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** What the install writes, the newest line in view. */
function Output(props: { lines: readonly string[]; name: string; short?: boolean }) {
  const { lines, name, short } = props;
  const box = useRef<HTMLPreElement>(null);
  /** He scrolled up to read: it is not moved under him. */
  const held = useRef(false);
  /** Where it stood: only a move up from there is his, for another width moves the end away too. */
  const stood = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new line
  useEffect(() => {
    const at = box.current;
    if (!at) return;
    // Another width breaks the lines anew: the newest, which tells what went wrong, stays in view.
    const follow = new ResizeObserver(() => {
      if (!held.current) at.scrollTop = at.scrollHeight;
      stood.current = at.scrollTop;
    });
    follow.observe(at);
    return () => follow.disconnect();
  }, [lines]);
  return (
    <pre
      ref={box}
      // Its end is told; each line of it would be too much to hear.
      role="log"
      aria-live="off"
      className="tool-output"
      data-short={short ? "" : undefined}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard reaches it
      tabIndex={0}
      aria-label={`What installing ${name} writes`}
      onScroll={({ currentTarget: at }) => {
        if (at.scrollHeight - at.scrollTop - at.clientHeight <= 8) held.current = false;
        else if (at.scrollTop < stood.current) held.current = true;
        stood.current = at.scrollTop;
      }}
    >
      {lines.length ? lines.join("\n") : "Starting."}
    </pre>
  );
}
