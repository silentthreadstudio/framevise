/**
 * What films need and framevise does not ship: what each is for, and three ways to get it. It runs
 * an install only on his press, and says beforehand what it runs.
 */
import type { Tool, ToolId } from "@framevise/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type Connection,
  type RoomClient,
  useConnection,
  useResource,
} from "../../../shared/engine/index.ts";
import { FullName, Icon } from "../../../shared/ui/index.ts";
import { Bar, type Main } from "../parts/Bar.tsx";
import { TOOLS_GROUND } from "../parts/ground.ts";
import { Page } from "../parts/Page.tsx";
import { type Part, Strip } from "../parts/Strip.tsx";
import { cutInTwo, firstOf, hostOf, ICONS, NEED, says, shownTools } from "./model.ts";

/** How often the output of an install is read. */
const POLL_MS = 700;

export function Tools({ connection, onOpen }: { connection: Connection; onOpen(to: null): void }) {
  const state = useConnection(connection);
  const client = state.status === "looking" ? undefined : state.client;
  /** The next reading looks at the computer again, and does not answer from what it knows. */
  const again = useRef(false);
  const { data, error, reload } = useResource(
    connection,
    "tools",
    (engine) => {
      const fresh = again.current;
      again.current = false;
      return engine.tools(fresh);
    },
    () => false,
  );
  const look = useCallback(() => {
    again.current = true;
    reload();
  }, [reload]);
  // He installs in his terminal and comes back: it is looked at again, with nothing to press.
  useEffect(() => {
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [look]);
  const [chosen, setChosen] = useState<ToolId>();
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState("");
  const [trouble, setTrouble] = useState("");
  const [busy, setBusy] = useState(false);
  /** Those he saw being installed here: their end is said, and what was written is kept. */
  const [ran, setRan] = useState<ReadonlySet<ToolId>>(new Set());
  const [written, setWritten] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const all = shownTools(data ?? []);
  const words = query.trim().toLowerCase();
  const matches = words
    ? all.filter((tool) => `${tool.name} ${tool.does}`.toLowerCase().includes(words))
    : all;
  /** What he is on: it stays his until he takes another, and begins where something is wrong. */
  const tool = matches.find(({ id }) => id === chosen) ?? firstOf(matches.length ? matches : all);
  useEffect(() => {
    if (!chosen && tool) setChosen(tool.id);
  }, [chosen, tool]);

  const installing = all.find((one) => one.state === "installing");
  const installingId = installing?.id;
  useEffect(() => {
    if (!installingId) return;
    setRan((all) => (all.has(installingId) ? all : new Set([...all, installingId])));
    const timer = setInterval(reload, POLL_MS);
    return () => clearInterval(timer);
  }, [installingId, reload]);

  const act = useCallback(
    async (work: () => Promise<Tool>) => {
      setBusy(true);
      setTrouble("");
      try {
        const { id } = await work();
        setRan((all) => new Set([...all, id]));
      } catch (e) {
        setTrouble(e instanceof Error ? e.message : String(e));
      }
      setBusy(false);
      reload();
    },
    [reload],
  );
  const copy = (command: string) =>
    navigator.clipboard.writeText(command).then(
      () => setCopied("Copied. Paste it into your terminal."),
      () => setCopied("Select the line and press Command C."),
    );
  const pickTool = (id: ToolId) => {
    setChosen(id);
    setCopied("");
    setTrouble("");
    setWritten(false);
  };

  const main = mainOf({ tool, installing, client, busy, act, onOpen });
  /** What went wrong, in the engine's sentence. */
  const sentence = tool && tool.state !== "installing" && tool.state !== "ready" && tool.why;

  return (
    <div className="step home" data-form="page" data-home="tools">
      <h1 ref={heading} tabIndex={-1} className="sr-only">
        Tools
      </h1>
      <FullName />
      <Page wide ground={TOOLS_GROUND}>
        {tool ? (
          <div className="tool-page" key={tool.id}>
            <div className="tool-words">
              <p className="see-n" data-state={tool.state}>
                {eyebrow(tool, ran)}
              </p>
              <h2 className="tool-name" data-long={tool.name.length > 8 ? "" : undefined}>
                {tool.name}
              </h2>
              <p className="see-p">{tool.does}</p>
              {tool.size && tool.state !== "ready" && <p className="tool-size">{tool.size}</p>}
              <p className="see-quiet">
                {tool.name} is not part of framevise. It is free, made by other people, and you
                install it on your Mac. Licence: {tool.licence}.
              </p>
              {tool.parts && (
                <p className="see-quiet tool-parts">
                  {tool.parts.map(({ name, version }) => `${name} ${version}`).join(", ")}.
                </p>
              )}
              {tool.where && <p className="see-quiet">{tool.where}</p>}
            </div>
            <div className="tool-ways">
              {sentence && (
                <p className="tool-state" role="alert" data-state={tool.state}>
                  {sentence}
                </p>
              )}
              {trouble && (
                <p className="tool-state" role="alert">
                  {trouble}
                </p>
              )}
              {tool.state === "installing" ? (
                <>
                  <h3>Running now</h3>
                  <Output lines={tool.output ?? []} name={tool.name} />
                </>
              ) : tool.state === "ready" ? (
                <>
                  <p className="tool-ready">
                    <Icon name="done" />
                    {tool.name} {tool.version ?? ""} is on your Mac.
                  </p>
                  <Site tool={tool} head="Its makers" />
                  {tool.output && (
                    <>
                      <button
                        type="button"
                        className="bare tool-more"
                        aria-expanded={written}
                        onClick={() => setWritten(!written)}
                      >
                        {written ? "Hide what it wrote" : "See what it wrote"}
                      </button>
                      {written && <Output lines={tool.output} name={tool.name} />}
                    </>
                  )}
                </>
              ) : (
                <>
                  {tool.state === "failed" && tool.output && (
                    <Output lines={tool.output} name={tool.name} short />
                  )}
                  {tool.command && (
                    <>
                      <h3>Copy this into your terminal</h3>
                      <Command command={tool.command} onCopy={copy} />
                      <p className="tool-copied" role="status">
                        {copied}
                      </p>
                    </>
                  )}
                  <Site
                    tool={tool}
                    head={tool.command ? "Or get it from its makers" : "Get it from its makers"}
                  />
                  <p className="tool-press">
                    {tool.blocked
                      ? tool.blocked
                      : tool.install
                        ? installing
                          ? `${installing.name} is being installed: one at a time.`
                          : tool.install.runs === tool.command
                            ? `Or press Install below: framevise runs the same command for you.`
                            : `Or press Install below. framevise runs: ${tool.install.runs}`
                        : "framevise has no button for this one here."}
                  </p>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="tool-words">
            <h2 className="tool-name" data-long="">
              {error ? "framevise did not answer." : "Looking at your computer."}
            </h2>
            {error && <p className="see-p">So it is not known what is on your Mac.</p>}
          </div>
        )}
      </Page>
      <div className="step-dock">
        <Strip
          label="What films need"
          ratio={1}
          chosen={tool?.id}
          onChoose={(key) => pickTool(key as ToolId)}
          parts={matches.map(
            (one): Part => ({
              key: one.id,
              name: one.name,
              sub: says(one),
              label: `${one.name}. ${says(one)}`,
              node: (
                <span className="strip-blank tool-sign">
                  <Icon name={ICONS[one.id]} />
                </span>
              ),
            }),
          )}
        />
        <Bar
          selected={{ name: tool?.name ?? "Tools" }}
          writing={false}
          said={words && matches.length === 0 ? <p>No tool by that name.</p> : undefined}
          field={{
            ref: field,
            value: query,
            placeholder: "Find another tool",
            label: "Find another tool",
            onText: setQuery,
            onKeyDown: (event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                return query ? setQuery("") : field.current?.blur();
              }
              if (event.key !== "Enter") return;
              event.preventDefault();
              const [first] = matches;
              if (words && first) {
                pickTool(first.id);
                setQuery("");
              }
            },
          }}
          actions={[]}
          main={
            error && !data
              ? { label: "Try again", tone: "go", onPress: look }
              : main
          }
        />
      </div>
    </div>
  );
}

function eyebrow(tool: Tool, ran: ReadonlySet<ToolId>) {
  if (tool.state === "installing") return "Installing";
  if (tool.state === "failed") return "It did not install";
  if (tool.state === "ready") return ran.has(tool.id) ? "Installed" : "Ready";
  return NEED[tool.need];
}

function mainOf(of: {
  tool: Tool | undefined;
  installing: Tool | undefined;
  client: RoomClient | undefined;
  busy: boolean;
  act(work: () => Promise<Tool>): void;
  onOpen(to: null): void;
}): Main | undefined {
  const { tool, installing, client, busy, act, onOpen } = of;
  if (!tool || !client) return undefined;
  if (tool.state === "installing") {
    return {
      label: "Stop",
      tone: "light",
      disabled: busy,
      onPress: () => act(() => client.stop(tool.id)),
    };
  }
  if (tool.state === "ready") {
    return { label: "Go to your films", tone: "light", onPress: () => onOpen(null) };
  }
  if (tool.install) {
    return {
      label: tool.state === "failed" ? "Try again" : `Install ${tool.name}`,
      tone: "go",
      disabled: busy || installing !== undefined,
      title: `Runs: ${tool.install.runs}`,
      onPress: () => act(() => client.install(tool.id)),
    };
  }
  return {
    label: `Open ${hostOf(tool.site)}`,
    tone: "go",
    onPress: () => window.open(tool.site, "_blank", "noopener"),
  };
}

/** The command in one line, cut in the middle where it is long, and copied whole. */
function Command({ command, onCopy }: { command: string; onCopy(command: string): void }) {
  const [head, tail] = cutInTwo(command);
  return (
    <div className="tool-command" data-full={command}>
      <code title={tail ? undefined : command}>
        <span data-cut={tail ? "" : undefined}>{head}</span>
        {tail && <span>{tail}</span>}
      </code>
      <button type="button" className="bare" onClick={() => onCopy(command)}>
        <Icon name="copy" />
        Copy
      </button>
    </div>
  );
}

function Site({ tool, head }: { tool: Tool; head: string }) {
  return (
    <>
      <h3>{head}</h3>
      <a className="tool-site" href={tool.site} target="_blank" rel="noreferrer">
        {hostOf(tool.site)}
        <Icon name="out" />
        <span className="sr-only">, opens in your browser</span>
      </a>
    </>
  );
}

/** What the install writes, the newest line in view. */
function Output({
  lines,
  name,
  short,
}: {
  lines: readonly string[];
  name: string;
  short?: boolean;
}) {
  const box = useRef<HTMLPreElement>(null);
  /** He scrolled up to read: it is not moved under him. */
  const held = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new line
  useEffect(() => {
    const at = box.current;
    if (at && !held.current) at.scrollTop = at.scrollHeight;
  }, [lines]);
  return (
    <pre
      ref={box}
      role="log"
      className="tool-output"
      data-short={short ? "" : undefined}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard reaches it
      tabIndex={0}
      aria-label={`What installing ${name} writes`}
      onScroll={({ currentTarget: at }) => {
        held.current = at.scrollHeight - at.scrollTop - at.clientHeight > 8;
      }}
    >
      {lines.length ? lines.join("\n") : "Starting."}
    </pre>
  );
}
