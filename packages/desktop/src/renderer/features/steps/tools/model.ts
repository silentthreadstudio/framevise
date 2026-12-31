/** What is said of each tool: what it is for, how it stands and what to try when it went wrong. */
import type { Tool, ToolId, ToolPart } from "@framevise/spec";

/** In one line; the engine's own sentence stands for a tool that is not in this list. */
export const FOR: Partial<Record<ToolId, string>> = {
  ffmpeg: "Makes the video file and its sound",
  browser: "Draws every picture of your film",
  "film-tools": "Six small libraries for 3D, movement and letters",
  voices: "Speaks your words on this Mac, in English",
  blender: "A 3D program for objects and scenes of your own",
  uv: "Runs the sound tools of framevise",
  node: "Draws older films, made with HyperFrames",
};

/** The libraries by the names people call them, and what each brings to a film. */
const PARTS: Record<string, readonly [name: string, does: string]> = {
  three: ["three", "3D"],
  "pixi.js": ["pixi.js", "Fast 2D"],
  animejs: ["animejs", "Movement"],
  "opentype.js": ["opentype.js", "Letters as shapes"],
  "@dimforge/rapier2d-deterministic-compat": ["rapier2d", "Things that fall"],
  "@lottiefiles/dotlottie-web": ["dotlottie-web", "Plays Lottie files"],
};

export const partName = ({ name }: ToolPart) => PARTS[name]?.[0] ?? name;
export const partDoes = ({ name }: ToolPart) => PARTS[name]?.[1];

/** How a library stands; an engine from before it was told says nothing of a single one. */
export function partState(part: ToolPart, tool: Tool): ToolPart["state"] {
  if (part.state) return part.state;
  if (tool.state === "ready") return "ready";
  // With nothing there at all it gives no reason.
  return tool.state === "missing" && !tool.why ? "missing" : undefined;
}

/** The libraries that are not there as they should be. */
const lacking = (tool: Tool) =>
  (tool.parts ?? []).filter((part) => {
    const state = partState(part, tool);
    return state !== undefined && state !== "ready";
  });

/**
 * Whether a film can stop for want of it: it is needed for every film, or it is there in part, so
 * that films count on it.
 */
export function wanted(tool: Tool): boolean {
  if (tool.state === "ready") return false;
  if (tool.need === "needed") return true;
  const lacks = lacking(tool).length;
  return lacks > 0 && lacks < (tool.parts?.length ?? 0);
}

export const missingNeeded = (tools: readonly Tool[]) => tools.filter(wanted).length;

/** Its state in words. */
export function says(tool: Tool): string {
  if (tool.state === "installing") return "Installing";
  if (tool.state === "failed") return "Did not install";
  if (tool.state === "ready") return "Ready";
  const lacks = lacking(tool).length;
  const missing = tool.parts && lacks > 0 ? `${lacks} of ${tool.parts.length} missing` : "Missing";
  return wanted(tool) ? missing : `${missing}, optional`;
}

/** The colour of its state: `idle` is one that nothing waits for. */
export function toneOf(tool: Tool): "done" | "team" | "yours" | "idle" {
  if (tool.state === "ready") return "done";
  if (tool.state === "installing") return "team";
  return tool.state === "failed" || wanted(tool) ? "yours" : "idle";
}

/** "130 MB" of what the engine says about its size. */
export const sizeOf = ({ size }: Pick<Tool, "size">) => /\d[\d.,]* [KMGT]B/.exec(size ?? "")?.[0];

/** "57 MB from Martin Riedl": how much a press fetches, and who made it or gives it out. */
export function comesFrom(tool: Tool): string | undefined {
  const size = sizeOf(tool);
  const by = tool.fetch?.by.split(",")[0];
  return size && by ? `${size} from ${by}` : size;
}

/** Where framevise's own copy lies, or would, as he says it: what he deletes to be rid of it. */
export const lies = ({ kept, fetch }: Tool): string | undefined =>
  (kept ?? (fetch && [fetch.to]))
    ?.map((path) => path.replace(/^\/Users\/[^/]+(?=\/)/, "~"))
    .join(" and ");

/** `ffmpeg.org` of its address, and the page's place where many share one. */
export function siteOf(site: string): string {
  const { host, pathname } = new URL(site);
  const name = host.replace(/^www\./, "");
  return /^(?:github\.com|huggingface\.co)$/.test(name)
    ? `${name}${pathname.replace(/\/$/, "")}`
    : name;
}

/** What to try, read from what the install wrote. */
export function tryNext({ output = [], why = "" }: Tool): string {
  const said = [...output.slice(-30), why].join("\n");
  if (/resolve host|ENOTFOUND|ETIMEDOUT|ECONNRE|network|offline|timed? ?out/i.test(said)) {
    return "It could not reach the internet. Look at your connection, then try again.";
  }
  if (/ENOSPC|no space left/i.test(said)) {
    return "Your disk is full. Make some room, then try again.";
  }
  if (/EACCES|EPERM|permission denied|not permitted/i.test(said)) {
    return "Your Mac did not allow it. Copy the command into your terminal: there it can ask you.";
  }
  return "Try again. If it stops at the same place, copy the command into your terminal.";
}
