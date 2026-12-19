/**
 * What an agent may be denied (plan § 5.1, research § 5 "Capability names"). Capabilities are a deny
 * list: Claude `disallowedTools`, OpenCode `permissions` deny rules. There is no browser capability,
 * because the engine owns the browser and no host has a portable one.
 */

/** Each Claude tool an agent may deny, and the OpenCode V2 action it becomes. */
export const DENIABLE_TOOLS = {
  Read: "read",
  Grep: "grep",
  Glob: "glob",
  Edit: "edit",
  Write: "edit",
  NotebookEdit: "edit",
  Bash: "shell",
  Monitor: "shell",
  WebFetch: "webfetch",
  WebSearch: "websearch",
  Skill: "skill",
  Agent: "subagent",
  AskUserQuestion: "question",
} as const;
export type DeniableTool = keyof typeof DENIABLE_TOOLS;
export type OpenCodeAction = (typeof DENIABLE_TOOLS)[DeniableTool];

export const isDeniableTool = (tool: string): tool is DeniableTool =>
  Object.hasOwn(DENIABLE_TOOLS, tool);

/** Claude's eight agent colours and the hex OpenCode needs (Agentry's table). */
export const COLORS = {
  blue: "#3b82f6",
  cyan: "#22d3ee",
  purple: "#a855f7",
  red: "#ef4444",
  pink: "#ec4899",
  orange: "#f97316",
  yellow: "#eab308",
  green: "#22c55e",
} as const;
export type ColorName = keyof typeof COLORS;

export const isColorName = (name: string): name is ColorName => Object.hasOwn(COLORS, name);
