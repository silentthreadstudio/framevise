/**
 * What a folder for films tells every conversation in it, as a part of an agent's page. An install
 * for the user writes no page that every chat of every project would read, so it travels with the
 * agents.
 */
import type { Agent, Canon } from "./parse.ts";

/** The loop page without its title and its first paragraph, which speaks of the folder. */
const ofNoFolder = (loop: string) => loop.replace(/^# .*\n+(?:[^\n]+\n)+\n+/, "");

const WHERE = `# Where you are

You may have been started in a folder that is not for videos, such as another project of the user. Read there what
the video needs, and write nothing in it. \`framevise new\` makes a new video in the user's own folder for videos
and says where that is. Work in the folder of the video from then on, and name it in each command after that:
\`framevise next --film <its folder>\`. A video of before is opened in the same way.

`;

/** What goes at the end of the page of `agent`; only the one who answers starts a video. */
export function travels(agent: Agent, loop: Canon["loop"]): string {
  return `\n${agent.answers ? WHERE : ""}# What holds for every video\n\n${ofNoFolder(loop.text)}`;
}
