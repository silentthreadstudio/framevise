/**
 * Refusals: the engine says no with the JSON the API returns (`ApiError`), so a client prints it as
 * is. `out_of_order` is the CLI's exit 3 and names what the engine expected; `validation` is a record
 * the spec's schema refuses. A refusal is thrown before anything is written.
 */
import type { ApiError } from "@framevise/spec";

export class RefusalError extends Error {
  override name = "RefusalError";
  readonly body: ApiError;

  constructor(body: ApiError) {
    super(body.message ?? body.hint ?? body.error);
    this.body = body;
  }
}

/** The part of a spec schema the engine needs: Zod's `safeParse`. */
export interface Schema<T> {
  safeParse(value: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] };
      };
}

/**
 * Parses a record with its spec schema before the journal sees it. The journal only checks types
 * when it serialises, so a NaN would be stored as `null`; the schema refuses it here instead.
 */
export function parseRecord<T>(schema: Schema<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const misses = result.error.issues.map((issue) => ({
    message: `${what}${issue.path.map((p) => `/${String(p)}`).join("")}: ${issue.message}`,
  }));
  throw new RefusalError({ error: "validation", message: `the ${what} is not valid`, misses });
}
