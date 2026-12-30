/**
 * The room handover: main reads it from the engine home and gives it to the renderer through the bridge.
 */
import { readFileSync } from "node:fs";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { RoomHandover } from "../../preload/bridge.ts";

/**
 * The origin and token of the engine named by the lock file, or null when none runs: no lock, a lock left by
 * an engine that died, or no token. It starts nothing.
 */
export function readRoom(paths: { lock: string; token: string }): RoomHandover | null {
  try {
    const { pid, page } = JSON.parse(readFileSync(paths.lock, "utf8")) as Record<string, unknown>;
    // A pid of 0 or below would signal a process group, not an engine.
    if (typeof pid !== "number" || pid <= 0) return null;
    if (typeof page !== "number" || !Number.isInteger(page) || page <= 0) return null;
    process.kill(pid, 0);
    const token = readFileSync(paths.token, "utf8").trim();
    return token ? { origin: `http://127.0.0.1:${page}`, token } : null;
  } catch {
    return null;
  }
}

/** Answers the room channel: the token goes to the window's own main frame and to nothing else. */
export function roomHandler(
  contents: Pick<WebContents, "mainFrame">,
  paths: { lock: string; token: string },
): RoomAsked {
  return (event) => (event.senderFrame === contents.mainFrame ? readRoom(paths) : null);
}

type RoomAsked = (event: Pick<IpcMainInvokeEvent, "senderFrame">) => RoomHandover | null;

/** How long a start at opening goes on before the page is told that there is no engine yet. */
export const QUIET_MS = 2_000;

/**
 * `room`, answered only once the start that goes with the app's opening has ended. A quick start is
 * then never seen, nor an engine of an older version that is about to be stopped. After `quietMs`
 * the page hears that none runs yet, and says what is happening.
 */
export function onceStarted(
  room: RoomAsked,
  started: Promise<unknown>,
  quietMs = QUIET_MS,
): (...asked: Parameters<RoomAsked>) => Promise<RoomHandover | null> {
  let ended = false;
  const end = started.then(
    () => {},
    () => {},
  );
  void end.then(() => {
    ended = true;
  });
  const quiet = new Promise<void>((resolve) => setTimeout(resolve, quietMs));
  return async (event) => {
    await Promise.race([end, quiet]);
    return ended ? room(event) : null;
  };
}
