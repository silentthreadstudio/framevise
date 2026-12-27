/**
 * What a command prints and the code it exits with (plan § 4.1). Every outcome, a refusal included,
 * is one JSON value on stdout: compact on one line with `--json`, indented otherwise. A string in it
 * may hold what a person or a film wrote, so every character that could drive a terminal or reorder
 * what it shows is printed as its `\u` escape, which reads back as the same character.
 *
 * Exit codes: 0 ok · 1 internal error · 2 usage · 3 refused (out of order) · 4 validation misses ·
 * 5 engine unavailable · 6 budget or memory refusal.
 */

import { EngineError, EngineUnavailableError } from "@framevise/engine/client";
import type { ApiError } from "@framevise/spec";
import { escaped } from "../control/index.ts";

export const EXIT = {
  ok: 0,
  internal: 1,
  usage: 2,
  refused: 3,
  misses: 4,
  unavailable: 5,
  budget: 6,
} as const;

/** What a command answers: the JSON to print and the exit code (0 unless given). */
export interface Outcome {
  body: unknown;
  exit?: number;
}

/** The command or its arguments are wrong (exit 2). */
export class UsageError extends Error {
  override name = "UsageError";
}

/** The exit code for each engine refusal; a name that matches nothing is a usage error. */
const REFUSAL_EXIT: Record<ApiError["error"], number> = {
  bad_request: EXIT.usage,
  not_found: EXIT.usage,
  out_of_order: EXIT.refused,
  validation: EXIT.misses,
  budget: EXIT.budget,
};

/** The outcome for an error a command threw: the engine's refusal body as is, else a message. */
export function failure(error: unknown): Outcome {
  if (error instanceof EngineError) {
    return { body: error.body, exit: REFUSAL_EXIT[error.body.error] };
  }
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof UsageError) return { body: { error: "usage", message }, exit: EXIT.usage };
  if (error instanceof EngineUnavailableError) {
    return { body: { error: "unavailable", message }, exit: EXIT.unavailable };
  }
  return { body: { error: "internal", message }, exit: EXIT.internal };
}

/**
 * `failure` in plain lines as well: what is missing, and each fault with what to write in its place.
 */
export function told(error: unknown): Outcome & { text: string[] } {
  const outcome = failure(error);
  const { message, misses = [], hint } = outcome.body as Partial<ApiError>;
  return {
    ...outcome,
    text: [
      ...(message ? [message] : []),
      ...misses.map((m) => `- ${m.message}`),
      ...(hint ? [hint] : []),
    ],
  };
}

/**
 * Prints `body` on stdout. A reader that closed it early (`framevise … | head -c0`) is not an error
 * of the command: the exit code stays the outcome's. Bun throws EPIPE from the write; Node emits it.
 */
export function write(body: unknown, json: boolean): void {
  if (!process.stdout.listeners("error").includes(ignoreClosedReader)) {
    process.stdout.on("error", ignoreClosedReader);
  }
  // JSON.stringify escapes C0 controls only. The newlines left are the indentation's own.
  const text = JSON.stringify(body ?? null, null, json ? undefined : 2)
    .split("\n")
    .map(escaped)
    .join("\n");
  try {
    process.stdout.write(`${text}\n`);
  } catch (e) {
    ignoreClosedReader(e);
  }
}

function ignoreClosedReader(error: unknown): void {
  if ((error as NodeJS.ErrnoException | null)?.code !== "EPIPE") throw error;
}
