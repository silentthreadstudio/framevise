/** The HTTP status for each refusal the engine answers, on the API and on the gate page. */
import type { ApiError } from "@framevise/spec";

const STATUS: Record<ApiError["error"], number> = {
  bad_request: 400,
  not_found: 404,
  out_of_order: 409,
  validation: 422,
  budget: 429,
};

export function refusalStatus(body: ApiError): number {
  return STATUS[body.error];
}
