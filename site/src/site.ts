// Facts that stand on more than one page. Change them here, not in the pages.

export const SITE = {
  name: "framevise",
  url: "https://framevise.silentthreadstudio.com",
  version: "0.1 beta",
  line: "Make videos with your coding agent. You direct, and a team of agents makes the film.",
  studio: { name: "Silent Thread", url: "https://silentthreadstudio.com" },
  contact: "hello@silentthreadstudio.com",
  x: "@silentthreadhq",
  repository: "https://github.com/silentthreadstudio/framevise",
  licence: { name: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0" },
};

/** The one line that installs framevise, as the README has it. */
export const INSTALL =
  "curl -fsSL https://github.com/silentthreadstudio/framevise/releases/latest/download/install.sh | sh";

/** The oldest OpenCode that `framevise install` accepts. */
export const OPENCODE = "2.6.4";

/** The names of the six steps, as the app says them. */
export const STEPS = ["Intent", "Explore", "Film Plan", "Look", "Big moment", "Film"] as const;

/**
 * The pages a search engine and an agent may find, with what each is for. The recipes come after
 * them by themselves. A draft is on none of the lists, and its page says noindex.
 */
export const PAGES = [
  { path: "/", name: "Home", line: "what framevise is, and films made with this process" },
  { path: "/recipes", name: "Recipes", line: "films that worked, and how each was made" },
  { path: "/how-it-works", name: "How it works", line: "the six steps of one film, Lío" },
  { path: "/install", name: "Install", line: "the command, what it fetches and how to remove it" },
  { path: "/about", name: "About", line: "who makes framevise", draft: true },
  { path: "/privacy", name: "Privacy", line: "what the site and the app know about you" },
] as const satisfies { path: string; name: string; line: string; draft?: boolean }[];

export const isDraft = (path: string): boolean =>
  PAGES.some((page) => page.path === path && "draft" in page);
