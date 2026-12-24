/**
 * What a gate offers, with what the critic said of each option, as the gate board and the gate page
 * say it. The engine answers it on the room route of its loopback listener, so this asks there with
 * the session token of the engine home.
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { type EngineClient, EngineError } from "@framevise/engine/client";
import {
  ApiError,
  RoomFilmResponse,
  type RoomGate,
  sketchVideo,
  sketchWords,
} from "@framevise/spec";

const ANSWER_MS = 30_000;

/** One GET on the engine's own port; `node:http` on an address takes no proxy. */
function get(port: number, path: string): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const sent = request({ host: "127.0.0.1", port, path, timeout: ANSWER_MS }, (reply) => {
      let text = "";
      reply.setEncoding("utf8");
      reply.on("data", (chunk: string) => {
        text += chunk;
      });
      reply.on("error", reject);
      reply.on("end", () => {
        try {
          resolve({ status: reply.statusCode ?? 0, body: JSON.parse(text) });
        } catch {
          reject(new Error("the engine's answer about the gate is not JSON"));
        }
      });
    });
    sent.on("timeout", () =>
      sent.destroy(new Error("the engine did not say what the gate offers")),
    );
    sent.on("error", reject);
    sent.end();
  });
}

/** The gate, or undefined when the engine holds no such one: deciding it then says why. */
export async function readGate(
  engine: EngineClient,
  gateId: string,
): Promise<RoomGate | undefined> {
  const dot = gateId.indexOf(".");
  if (dot < 0) return undefined;
  const token = readFileSync(engine.paths.token, "utf8");
  const { page } = JSON.parse(readFileSync(engine.paths.lock, "utf8")) as { page: number };
  const film = encodeURIComponent(gateId.slice(0, dot));
  const { status, body } = await get(
    page,
    `/room/v0/films/${film}?token=${encodeURIComponent(token)}`,
  );
  if (status === 200) {
    return RoomFilmResponse.parse(body).gates.find((g) => g.gate.gate_id === gateId);
  }
  const refusal = ApiError.parse(body);
  if (refusal.error === "not_found") return undefined;
  throw new EngineError(status, refusal);
}

/** The options a decision on a pending gate must pick from, each with the critic's word. */
export function choices(gateId: string, { options = [], submission }: RoomGate) {
  const critics = submission?.critics;
  const said = (id: string): string[] => {
    if (!critics) return [];
    const critic = critics.find((c) => c.id === id);
    if (!critic) return ["No critic's word on this option."];
    return [
      ...critic.failed.map(({ question, why }) => `Flagged, ${question}: ${why}`),
      ...(critic.by === "author" ? ["Judged by its author, not a separate critic."] : []),
    ];
  };
  const unseen = critics?.filter(
    (c) => (c.failed.length > 0 || c.by === "author") && !options.some((o) => o.id === c.id),
  );
  const sketched = (id: string, told: (typeof options)[number]["sketch"]) => {
    const shown = submission?.files.some((file) => file.path === sketchVideo(id)) ?? false;
    const words = sketchWords(told, shown);
    return words ? { sketch: words } : {};
  };
  return {
    options: options.map(({ id, line, sketch }) => ({
      id,
      line,
      ...sketched(id, sketch),
      critic: said(id),
      approve: `framevise gate decide ${gateId} approve --pick ${id}`,
    })),
    ...(unseen?.length
      ? { "In concept.json, not offered here": unseen.map(({ id }) => ({ id, critic: said(id) })) }
      : {}),
    ...(submission?.criticsUnreadable
      ? { critics: "The critic's word on these options cannot be read from concept.json." }
      : {}),
  };
}
