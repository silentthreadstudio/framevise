/** Where he writes his idea to: Claude Code or OpenCode. His choice is kept for the next idea. */
export type Host = "claude" | "opencode";

export const HOSTS: Record<Host, string> = { claude: "Claude Code", opencode: "OpenCode" };

const KEY = "framevise-host";

export const readHost = (): Host =>
  globalThis.localStorage?.getItem(KEY) === "opencode" ? "opencode" : "claude";

export const keepHost = (host: Host) => globalThis.localStorage?.setItem(KEY, host);

/** The line that goes to the chat. The Director takes every new video from the first sentence. */
export const readyLine = (idea: string) =>
  `Make a video with framevise: ${idea.replace(/\s+/g, " ").trim()}`;
