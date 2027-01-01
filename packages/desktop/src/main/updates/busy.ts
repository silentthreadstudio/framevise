/**
 * Whether somebody works: a helper or the Director on a film, or the engine, which makes something or
 * installs a tool. Closing the engine would stop that half way.
 *
 * It asks the page's own door, which only reads. Every command that names a film counts there as a
 * sign of its team (`engineMakes` sends one), and looking every few seconds would keep a film at work
 * for ever.
 */
import type { RoomHandover } from "../../preload/bridge.ts";

const ANSWER_MS = 5_000;

export async function somebodyWorks(
  room: RoomHandover | null,
  ask: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<boolean> {
  // With no engine nothing is made, and nobody can be heard.
  if (!room) return false;
  const read = async (what: string) => {
    const url = `${room.origin}/room/v0/${what}?token=${encodeURIComponent(room.token)}`;
    return (await ask(url, { signal: AbortSignal.timeout(ANSWER_MS) })).json();
  };
  try {
    const [{ films = [] }, { tools = [] }] = (await Promise.all([
      read("films"),
      read("tools"),
    ])) as [
      { films?: { job?: unknown; who?: { state?: unknown } }[] },
      { tools?: { state?: unknown }[] },
    ];
    return (
      films.some(({ job, who }) => Boolean(job) || who?.state === "working") ||
      tools.some(({ state }) => state === "installing")
    );
  } catch {
    // One that does not answer is found out when it is asked to stop.
    return false;
  }
}
