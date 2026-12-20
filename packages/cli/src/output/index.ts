/**
 * What a command prints and the code it exits with (plan § 4.1). Every outcome, a refusal included,
 * is one JSON value on stdout: compact on one line with `--json`, indented otherwise.
 *
 * Exit codes: 0 ok · 1 internal error · 2 usage · 3 refused (out of order) · 4 validation misses ·
 * 5 engine unavailable · 6 budget or memory refusal.
 */

import { EngineError, EngineUnavailableError } from "@framevise/engine/client";
import type { ApiError } from "@framevise/spec";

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
 * Prints `body` on stdout. A reader that closed it early (`framevise … | head -c0`) is not an error
 * of the command: the exit code stays the outcome's. Bun throws EPIPE from the write; Node emits it.
 */
export function write(body: unknown, json: boolean): void {
  if (!process.stdout.listeners("error").includes(ignoreClosedReader)) {
    process.stdout.on("error", ignoreClosedReader);
  }
  try {
    process.stdout.write(`${JSON.stringify(body ?? null, null, json ? undefined : 2)}\n`);
  } catch (e) {
    ignoreClosedReader(e);
  }
}

function ignoreClosedReader(error: unknown): void {
  if ((error as NodeJS.ErrnoException | null)?.code !== "EPIPE") throw error;
}
