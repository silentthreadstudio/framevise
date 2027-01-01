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
  /** The host's own process: while it lives, the conversation may be going on. */
  pid: z.int().positive().optional(),
  /** The agent reads what `say` answers, so notes from the app may come with it. */
  reads: z.literal(true).optional(),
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
  /** The agent used a tool that nothing is asked about. */
  Asked.extend({ kind: z.literal("used") }),
  /** The notes that an answer held have reached the agent. */
  Asked.extend({ kind: z.literal("handed"), notes: z.array(z.string().min(1)).min(1) }),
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
    /** The conversation was closed. */
    closed: z.literal(true).optional(),
    /** The turn did not end by itself: what the host says stopped it, such as a limit of the model. */
    stopped: z.string().min(1).optional(),
  }),
]);
export type HostEvent = z.infer<typeof HostEvent>;

/** `deny`: the tool may not run, and why. `say`: a line for the agent. Neither: nothing at all. */
export const HostAnswer = z.strictObject({
  deny: z.string().min(1).optional(),
  say: z.string().min(1).optional(),
  /** The ids of the notes that `say` or `deny` holds: `handed` tells that they arrived. */
  notes: z.array(z.string().min(1)).min(1).optional(),
});
export type HostAnswer = z.infer<typeof HostAnswer>;

/**
 * `POST /v0/host/listen`: a conversation at rest, held until there is a note for it, its turn goes on
 * or `maxMs` is over.
 */
export const HostListenRequest = z.strictObject({
  session: z.string().min(1),
  pid: z.int().positive().optional(),
  maxMs: z.int().positive().optional(),
});
export type HostListenRequest = z.infer<typeof HostListenRequest>;

export const HostListenResponse = z.discriminatedUnion("status", [
  /** Nothing yet: ask again. */
  z.strictObject({ status: z.literal("pending") }),
  /** Nobody has to listen any more: the turn goes on, or the conversation leads no film. */
  z.strictObject({ status: z.literal("over") }),
  z.strictObject({
    status: z.literal("notes"),
    say: z.string().min(1),
    notes: z.array(z.string().min(1)).min(1),
  }),
]);
export type HostListenResponse = z.infer<typeof HostListenResponse>;
