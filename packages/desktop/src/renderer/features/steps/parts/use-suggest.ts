/** The tool that the Director suggests for this film: how it stands, and the user's answer to it. */
import type { RoomFilmResponse, Tool, ToolSuggest } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import type { RoomClient } from "../../../shared/engine/index.ts";

/** How often an install is looked at. */
const POLL_MS = 1_000;
/** So long it is said that the tool is there. */
const SEEN_MS = 6_000;

export interface Suggested {
  of: ToolSuggest;
  state: Exclude<ToolSuggest["state"], "declined">;
  /** The same tool in the list of tools: its name, and how far its install is. */
  tool: Tool | undefined;
  /** Why his last press did nothing. */
  trouble: string | undefined;
  busy: boolean;
  install(): void;
  stop(): void;
  decline(): void;
}

export function useSuggest(
  { film, suggests }: Pick<RoomFilmResponse, "film" | "suggests">,
  client: RoomClient,
): Suggested | undefined {
  const [tool, setTool] = useState<Tool>();
  const [trouble, setTrouble] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** What his press made of it, until the film says the same. */
  const [pressed, setPressed] = useState<ToolSuggest["state"]>();
  const key = suggests && `${suggests.tool} ${suggests.at}`;
  const told = suggests && `${key} ${suggests.state}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what the film says counts again
  useEffect(() => {
    setPressed(undefined);
    setTrouble(undefined);
  }, [told]);

  const id = suggests?.tool;
  const state = pressed ?? suggests?.state;
  useEffect(() => {
    if (!id || state === "declined") return;
    let gone = false;
    // An engine that does not answer now leaves what is known.
    const look = () =>
      client.tools().then(
        (all) => {
          const found = all.find((one) => one.id === id);
          if (gone || !found) return;
          setTool(found);
          if (found.state === "installing") return;
          // Its end is known here before the film tells it.
          const end = found.state === "missing" ? undefined : found.state;
          setPressed((was) => (was === "installing" ? end : was));
        },
        () => {},
      );
    look();
    const timer = state === "installing" ? setInterval(look, POLL_MS) : undefined;
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [client, id, state]);

  // That it is ready is said to who saw it come, for a moment: the film keeps the word for good.
  const came = useRef<string>(undefined);
  const [said, setSaid] = useState<string>();
  if (state !== "ready") came.current = key;
  useEffect(() => {
    if (state !== "ready") return;
    const timer = setTimeout(() => setSaid(key), SEEN_MS);
    return () => clearTimeout(timer);
  }, [state, key]);

  if (!suggests || !state || state === "declined") return undefined;
  if (state === "ready" && (came.current !== key || said === key)) return undefined;
  const press = async (work: () => Promise<unknown>, then?: ToolSuggest["state"]) => {
    if (busy) return;
    setBusy(true);
    setTrouble(undefined);
    try {
      await work();
      setPressed(then);
    } catch (error) {
      setTrouble(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };
  return {
    ...{ of: suggests, state, trouble, busy },
    tool: tool?.id === id ? tool : undefined,
    install: () => press(() => client.install(suggests.tool), "installing"),
    stop: () => press(() => client.stop(suggests.tool)),
    decline: () => press(() => client.decline(film, suggests.tool), "declined"),
  };
}
