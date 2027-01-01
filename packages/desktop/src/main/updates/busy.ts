/**
 * Whether somebody works: a helper or the Director on a film, or the engine, which makes something or
 * installs a tool. Closing the engine would stop that half way.
 */
import { engineMakes } from "@framevise/engine/client";
import type { RoomHandover } from "../../preload/bridge.ts";

const ANSWER_MS = 5_000;

export async function somebodyWorks(
  home: string,
  room: RoomHandover | null,
  ask: typeof fetch = fetch,
  makes: typeof engineMakes = engineMakes,
): Promise<boolean> {
  // With no engine nothing is made, and nobody can be heard.
  if (!room) return false;
  try {
    const url = `${room.origin}/room/v0/films?token=${encodeURIComponent(room.token)}`;
    const reply = await ask(url, { signal: AbortSignal.timeout(ANSWER_MS) });
    const { films } = (await reply.json()) as { films?: { who?: { state?: unknown } }[] };
    if (films?.some(({ who }) => who?.state === "working")) return true;
    return (await makes(home)).length > 0;
  } catch {
    // One that does not answer is found out when it is asked to stop.
    return false;
  }
}
