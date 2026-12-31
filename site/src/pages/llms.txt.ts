import { found, text } from "../lib/pages.ts";
import { INSTALL, OPENCODE, RELEASED, SITE, STEPS } from "../site.ts";

const docs = `${SITE.repository}/blob/main`;

/** What an agent reads when it is asked about framevise (llmstxt.org). */
export const GET = () =>
  text(`# ${SITE.name}

> ${SITE.line} It is a Mac app, a command and a set of agents and skills for Claude Code and OpenCode. Open source, ${SITE.licence.name} (the worker for Blender: GPL-3.0-or-later), made by ${SITE.studio.name}. Tagline: Directed, not generated.

- Version ${SITE.version}. It needs a Mac with an Apple chip, macOS 13 or later, and Claude Code, or OpenCode ${OPENCODE} or later.
- The name is written in small letters: framevise. The app in the Applications folder is called Framevise.
- framevise has no account and sends no usage data. The films stay on the person's Mac. The agents run in the person's own Claude Code or OpenCode, and count against its limits.
- Contact: ${SITE.contact}

## How a film is made

Six steps: ${STEPS.join(", ")}. After each one the team stops and shows its work in the app. The next step begins only after the person says yes, in the app or in the chat. An agent cannot say yes for them.

## Install

\`\`\`sh
${INSTALL}
\`\`\`
${RELEASED ? "" : "\nThe first release is not out yet. The line works once it is.\n"}
Then the app's first steps make a folder for the films and fetch the tools. To begin a film, the person opens their agent in that folder and says what they want, for example: Make a 30 second video about why bread smells so good.

## Pages

${found.map(({ name, url, line }) => `- [${name}](${url}): ${line}`).join("\n")}

## Documents

- [README](${docs}/README.md): what it is and a first film
- [Install](${docs}/docs/install.md): install, update, remove
- [Security](${docs}/docs/security.md): what it reads, writes and fetches
- [Source](${SITE.repository})
`);
