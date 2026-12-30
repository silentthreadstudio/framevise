// Facts that stand on more than one page. Change them here, not in the pages.

export const SITE = {
  name: "framevise",
  url: "https://framevise.silentthreadstudio.com",
  version: "0.1 beta",
  studio: { name: "Silent Thread", url: "https://silentthreadstudio.com" },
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
