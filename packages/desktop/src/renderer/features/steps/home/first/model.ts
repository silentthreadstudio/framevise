/** The first steps: which are done, which one is his now, and what a press would fetch. */
import type { Tool, ToolId } from "@framevise/spec";
import type { SetupHost, SetupState, SetupWay } from "../../../../../preload/bridge.ts";
import type { Member } from "../../team/team.ts";
import { sizeOf, wanted } from "../../tools/model.ts";

export const FIRST = ["command", "folder", "tools", "film"] as const;
export type FirstStep = (typeof FIRST)[number];

export const NAMES: Record<FirstStep, string> = {
  command: "Command",
  folder: "Place",
  tools: "Tools",
  film: "First film",
};

/** The three ways to have framevise, its own folder first. */
export const WAYS: readonly { id: SetupWay; name: string; line: string }[] = [
  { id: "folder", name: "Its own folder", line: "For making videos" },
  { id: "project", name: "One project", line: "The Director answers in it" },
  { id: "user", name: "Everywhere", line: "In all your projects, when you call him" },
];

/** Where one of the ways puts it, as he would say it, and for which chats that is done. */
export function placeOf(
  { folder, project, user }: SetupState,
  way: SetupWay,
  host?: SetupHost,
): { at?: string; for: SetupHost[] } {
  if (way === "folder") return folder;
  if (way === "project") return project ?? { for: [] };
  return { ...(user && host ? { at: user.at[host] } : {}), for: user?.for ?? [] };
}

/** What the first film needs, in the order it is fetched, and who of the team works with each. */
export const KIT: readonly { id: ToolId; who: Member }[] = [
  { id: "browser", who: "art" },
  { id: "ffmpeg", who: "director" },
  { id: "uv", who: "sound" },
  { id: "film-tools", who: "animator" },
];

export const kitOf = (tools: readonly Tool[]) =>
  KIT.flatMap(({ id, who }) => {
    const tool = tools.find((one) => one.id === id);
    return tool ? [{ tool, who }] : [];
  });

/** Those of the kit that a press would get. */
export const lacking = (tools: readonly Tool[]): Tool[] =>
  kitOf(tools)
    .map(({ tool }) => tool)
    .filter(({ state }) => state !== "ready");

/** Offered beside them and never ticked for him: it is by far the largest. */
export const CHOICE: ToolId = "voices";

/** What only some films need; it is never asked for here. */
export const optional = (tools: readonly Tool[]): Tool[] =>
  tools.filter(
    ({ id, onlyWhenMissing }) =>
      !onlyWhenMissing && id !== CHOICE && !KIT.some((one) => one.id === id),
  );

/** What the button gets, said so that nobody takes it for more than that. */
export const getWords = (tools: readonly Tool[]) =>
  tools.length === 1 ? `Get ${tools[0]?.name}` : `Get these ${tools.length}`;

const UNITS: Record<string, number> = { KB: 1e3, MB: 1e6, GB: 1e9 };

/** "270 MB" of all that `tools` load; undefined when one of them does not say. */
export function sumOf(tools: readonly Tool[]): string | undefined {
  let bytes = 0;
  for (const tool of tools) {
    const [number, unit] = sizeOf(tool)?.split(" ") ?? [];
    if (!number || !unit) return undefined;
    bytes += Number(number.replaceAll(",", "")) * (UNITS[unit] ?? Number.NaN);
  }
  if (!(bytes > 0)) return undefined;
  return bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
}

/**
 * Which are done. A tool that a film can do without does not keep the step open, unless it is on
 * its way now. The film is done when there is one, and then none of this is shown.
 */
export function doneOf(
  setup: SetupState | undefined,
  tools: readonly Tool[] | undefined,
  getting: boolean,
): Record<FirstStep, boolean> {
  return {
    command: setup !== undefined && (!setup.command || setup.command.state === "ready"),
    folder: setup !== undefined && placeOf(setup, setup.way).for.length > 0,
    tools: tools !== undefined && !getting && !tools.some(wanted),
    film: false,
  };
}

/** Without a program to link to there is no such step. */
export const stepsOf = (setup: SetupState) =>
  FIRST.filter((step) => step !== "command" || setup.command !== undefined);

export const firstOpen = (steps: readonly FirstStep[], done: Record<FirstStep, boolean>) =>
  steps.find((step) => !done[step]) ?? "film";
