/**
 * What a host tells the engine, on `POST /v0/host`, and what it gets back. Claude Code's hook and
 * OpenCode's plugin both run `framevise hook guard`: they only ask, and the engine decides.
 */
import { z } from "zod";

const Asked = z.strictObject({
  /** The host's id of the conversation. */
  session: z.string().min(1),
  /** `main`: the conversation the user writes in; `helper`: an agent that it called. */
  who: z.enum(["main", "helper"]),
  /** The agent's name, when the host gives one. */
  agent: z.string().optional(),
  /** The host's id of that helper. */
  helper: z.string().optional(),
  /** The folder the conversation is in. */
  cwd: z.string().min(1),
});

export const HostEvent = z.discriminatedUnion("kind", [
  /** A message arrived in the conversation. */
  Asked.extend({ kind: z.literal("said"), text: z.string() }),
  /** May this tool run? Its name and input are the host's own. */
  Asked.extend({
    kind: z.literal("may"),
    tool: z.string().min(1),
    input: z.record(z.string(), z.unknown()),
    /** The host's id of this call. */
    call: z.string().optional(),
  }),
  /** A skill was opened. */
  Asked.extend({ kind: z.literal("opened"), skill: z.string().min(1) }),
  /** The call of a helper answered: which helper runs now, or that it is over already. */
  Asked.extend({
    kind: z.literal("called"),
    call: z.string().min(1),
    started: z.string().optional(),
    ended: z.boolean(),
  }),
  /** The helper that tells it has ended. */
  Asked.extend({ kind: z.literal("ended") }),
  /**
   * The conversation came to rest: what the agent last wrote in it, and the helpers that still run,
   * where the host tells them.
   */
  Asked.extend({
    kind: z.literal("rested"),
    text: z.string().optional(),
    running: z.array(z.strictObject({ id: z.string(), agent: z.string().optional() })).optional(),
  }),
]);
export type HostEvent = z.infer<typeof HostEvent>;

/** `deny`: the tool may not run, and why. `say`: a line for the agent. Neither: nothing at all. */
export const HostAnswer = z.strictObject({
  deny: z.string().min(1).optional(),
  say: z.string().min(1).optional(),
});
export type HostAnswer = z.infer<typeof HostAnswer>;
