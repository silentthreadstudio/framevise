/** Where films start: a chat in Claude Code or OpenCode. His choice is kept. */
export type Host = "claude" | "opencode";

export const HOSTS: Record<Host, string> = { claude: "Claude Code", opencode: "OpenCode" };

const KEY = "framevise-host";

export const readHost = (): Host =>
  globalThis.localStorage?.getItem(KEY) === "opencode" ? "opencode" : "claude";

export const keepHost = (host: Host) => globalThis.localStorage?.setItem(KEY, host);

/** Brings the six steps into the folder it is run in, for one of the two. */
export const installLine = (host: Host) => `framevise install --host ${host}`;

/** An idea as he could say it, to try with. The Director takes every new film from its first line. */
export const EXAMPLE = "Make a 30 second video about why bread smells so good.";

/** How a next film is begun in the chat. */
export const NEXT = "Make a new video about ";
