/**
 * Claude Code (plan § 5.2): the source rendered with the profile under `.claude/`, each agent told to
 * load its skills first; the loop rules as a framevise-owned rule file (D26); the CLI allowed in
 * `.claude/settings.json` unless the owner declined; and the Stop hook only when the profile opts
 * in (D6). A source with an agent that answers the user also gets that agent as the folder's own and
 * the hooks that ask the engine before a step is skipped.
 */
import type { Canon } from "../../canon/parse.ts";
import type { FileWrite } from "../../files.ts";
import { splitMarkdown } from "../../frontmatter.ts";
import type { Profile } from "../../profile.ts";

const SETTINGS = ".claude/settings.json";

/**
 * What `framevise hook guard` is asked about: every message of the user, every tool with which a step
 * could be skipped, every skill that was opened and every answer in the question box. It is also
 * told when a helper starts or ends and when the conversation rests, so that the app can show the
 * user what happens. A file that was read asks nothing: a note from the app may come with it.
 */
const GUARDED = [
  ["UserPromptSubmit", undefined],
  [
    "PreToolUse",
    "Agent|Task|SendMessage|Bash|Monitor|Write|Edit|NotebookEdit|CronCreate|ScheduleWakeup",
  ],
  ["PostToolUse", "Skill|AskUserQuestion|Agent|Task|Read"],
  ["PostToolUseFailure", "Agent|Task"],
  ["SubagentStop", undefined],
  ["Stop", undefined],
  ["SessionEnd", undefined],
] as const;

/** The longest `framevise hook listen` may hold, in seconds: a day. */
const LISTENS_S = 86_400;

/**
 * Puts a line telling the agent to load `skills` first at the top of its body, as its own paragraph.
 * Claude preloads an agent's `skills:` only when it runs as a subagent, not as the main session
 * (fv-director). The frontmatter keeps its bytes; the body may be empty or start on the fence line.
 */
function withPreload(id: string, text: string, skills: string[]): string {
  if (skills.length === 0) return text;
  const { yaml, body } = splitMarkdown(text, `agents/${id}.md`);
  const names = skills.map((s) => `\`${s}\``).join(", ");
  // Only blank lines go: the first body line keeps its indent (an indented code block, a tab).
  const rest = body.trim() === "" ? "" : body.replace(/^(?:[ \t]*\n)+/, "");
  const line = `Before you start, load ${names} with the Skill tool.\n`;
  return `---\n${yaml}\n---\n\n${line}${rest === "" ? "" : `\n${rest}`}`;
}

/**
 * Whether Claude Code holds this install's allow rules until the owner trusts the folder: only a
 * project's are held. With none allowed every call asks anyway, and user settings apply in every
 * folder. The installer's note and the loop rule below both follow it.
 */
export function allowRulesWaitOnTrust(profile: Pick<Profile, "permissions" | "scope">): boolean {
  return profile.permissions && profile.scope === "project";
}

/** The loop rule only Claude Code needs, when its allow rules wait on the folder being trusted. */
function trustRule(profile: Profile): string {
  if (!allowRulesWaitOnTrust(profile)) return "";
  return (
    "- Claude Code ignores this project's allow rules until the owner trusts the folder, so every\n" +
    `  \`${profile.cli.name}\` call asks for permission until then. If the owner asks why, say so.\n`
  );
}

/** Adds `model: <m>` as the last frontmatter key of a source agent file. */
function withModel(text: string, model: string): string {
  const end = text.indexOf("\n---", 4);
  return `${text.slice(0, end)}\nmodel: ${JSON.stringify(model)}${text.slice(end)}`;
}

export function planClaude(canon: Canon, profile: Profile): FileWrite[] {
  const out: FileWrite[] = [];
  for (const agent of canon.agents) {
    const text = withPreload(agent.id, agent.text, agent.skills);
    out.push({
      kind: "file",
      path: `.claude/agents/${agent.id}.md`,
      content: profile.model ? withModel(text, profile.model) : text,
      asset: agent.id,
      version: agent.version,
    });
  }
  for (const skill of canon.skills) {
    for (const file of skill.files) {
      out.push({
        kind: "file",
        path: `.claude/skills/${skill.id}/${file.path}`,
        content: file.content,
        asset: skill.id,
        version: skill.version,
      });
    }
  }
  out.push({
    kind: "file",
    path: ".claude/rules/fv-loop.md",
    content: `${canon.loop.text}${trustRule(profile)}`,
    asset: "fv-loop",
    version: canon.loop.version,
  });
  const allowed = profile.cli.fvLinked ? [profile.cli.name, "fv"] : [profile.cli.name];
  for (const bin of profile.permissions ? allowed : []) {
    out.push({
      kind: "merge",
      file: SETTINGS,
      pointer: "/permissions/allow",
      value: `Bash(${bin}:*)`,
    });
  }
  const lead = canon.agents.find((a) => a.answers);
  if (lead) {
    out.push({ kind: "merge", file: SETTINGS, pointer: "/agent", value: lead.id, single: true });
    for (const [event, matcher] of GUARDED) {
      const hooks = [{ type: "command", command: `${profile.cli.name} hook guard` }];
      out.push({
        kind: "merge",
        file: SETTINGS,
        pointer: `/hooks/${event}`,
        value: matcher === undefined ? { hooks } : { matcher, hooks },
      });
    }
    // Held in the background while the conversation rests: a note from the app wakes it.
    const listen = { type: "command", command: `${profile.cli.name} hook listen` };
    out.push({
      kind: "merge",
      file: SETTINGS,
      pointer: "/hooks/Stop",
      value: { hooks: [{ ...listen, asyncRewake: true, timeout: LISTENS_S }] },
    });
  }
  // `framevise hook stop` honours `stop_hook_active`, so the hook cannot loop.
  if (profile.stopHook) {
    out.push({
      kind: "merge",
      file: SETTINGS,
      pointer: "/hooks/Stop",
      value: { hooks: [{ type: "command", command: `${profile.cli.name} hook stop` }] },
    });
  }
  return out;
}
