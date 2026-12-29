/** What is said of each tool, and which of them is shown first. */
import type { Tool, ToolId } from "@framevise/spec";

export const NEED = {
  needed: "Needed for every film",
  voice: "If you want a voice",
  used: "Only if you use it",
} as const;

export const ICONS = {
  ffmpeg: "film",
  "film-tools": "flask",
  voices: "voice",
  blender: "square",
  uv: "waves",
  node: "row",
} as const satisfies Record<ToolId, string>;

/** Those that are shown: some only while they are missing. */
export const shownTools = (tools: readonly Tool[]) =>
  tools.filter((tool) => !tool.onlyWhenMissing || tool.state !== "ready");

export const missingNeeded = (tools: readonly Tool[]) =>
  tools.filter((tool) => tool.need === "needed" && tool.state !== "ready").length;

/** The one that is being installed, else the first that a film needs and lacks, else the first. */
export const firstOf = (tools: readonly Tool[]) =>
  tools.find((tool) => tool.state === "installing") ??
  tools.find((tool) => tool.need === "needed" && tool.state !== "ready") ??
  tools[0];

/** The few words under its name in the strip. */
export function says({ state, need, parts }: Tool): string {
  if (state === "installing") return "Installing";
  if (state === "failed") return "Did not install";
  if (state === "ready") return parts ? `${parts.length} small ones, ready` : "Ready";
  return need === "needed" ? "Missing" : NEED[need];
}

/** `ffmpeg.org` of its address. */
export const hostOf = (site: string) => new URL(site).host.replace(/^www\./, "");

/** A long command is one line, cut in the middle: its end stays. */
export const cutInTwo = (command: string, end = 26): [head: string, tail: string] =>
  command.length <= end * 2 ? [command, ""] : [command.slice(0, -end), command.slice(-end)];
