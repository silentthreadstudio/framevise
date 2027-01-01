/**
 * The change itself: the app and its engine close, and a small program of its own (swap.swift) puts
 * the new app in their place and opens it. The user is never without an app. In this order:
 *
 *   1. The new app lies whole and tried in the stage, a hidden folder beside the app (bring.ts).
 *   2. The engine stops. A claim on its start keeps the old one from being started meanwhile.
 *   3. `placing` is written into what the app remembers: the stage, the old version and the new one.
 *   4. The helper starts from its copy in the stage, and this app quits.
 *   5. The helper waits until the app is gone, and has the Mac write all it holds to the disk.
 *   6. The two apps change places, in one step of the disk (`renamex_np` with RENAME_SWAP).
 *   7. The helper opens the new app. Its page is there: it writes `opened` into the stage, forgets
 *      `placing`, and only then starts its engine.
 *   8. The helper takes the stage away, and with it the old app.
 *
 * Where it does not open, the helper ends it, changes the places back, writes `failed` into the stage
 * and opens the old app. That one says why and takes the stage away. No engine of the new version has
 * run then, so nothing of the films was written by it.
 *
 * When the Mac loses power
 *
 *   before 3       the old app is in its place and knows of nothing; its next start takes the stage
 *                  away.
 *   3 to 6         the old app is in its place. Its next start finds `placing` with its own version,
 *                  says that the update was cut off, and takes the stage away.
 *   within 6       the disk has either both old places or both new ones, never half of it.
 *   6 to 7         the new app is in its place, and its parts have run once on this Mac (1). Its next
 *                  start finds `placing` with its own version and goes on as in 7. The old app still
 *                  lies in the stage.
 *   7 to 8         the new app is in its place; its next start takes the stage away.
 */
import { execFileSync, spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { PROGRAM, STAGE, unstage } from "./bring.ts";
import { keep, readKept } from "./kept.ts";
import { short } from "./release.ts";

const HELPER = "framevise-swap";

/** What is remembered of an update from the moment the app quits for it. */
export interface Placing {
  stage: string;
  from: string;
  to: string;
}

/** Starts the helper, which waits for this process to end. Throws when it does not start. */
export async function sendHelper(options: {
  /** The app, and the folder the new one lies in. */
  bundle: string;
  stage: string;
  /** What the new app is opened with. */
  args: readonly string[];
  /** Where it writes what it does. */
  log: string;
}): Promise<void> {
  const { bundle, stage, args, log } = options;
  const helper = join(stage, HELPER);
  copyFileSync(join(bundle, dirname(PROGRAM), HELPER), helper);
  const out = openSync(log, "a", 0o600);
  try {
    const child = spawn(helper, [bundle, stage, ...args], {
      cwd: "/",
      detached: true,
      stdio: ["ignore", out, out],
    });
    // With two @types/node versions installed, a child process loses its events.
    const events = child as unknown as EventEmitter;
    await new Promise((resolve, reject) => {
      events.once("spawn", resolve);
      events.once("error", reject);
    });
    child.unref();
  } finally {
    closeSync(out);
  }
}

/** Whether a helper is at work from `stage`: its path holds letters that no other program's has. */
function atWork(stage: string): boolean {
  try {
    const all = execFileSync("/bin/ps", ["-axww", "-o", "comm="], { encoding: "utf8" });
    return all.includes(join(stage, HELPER));
  } catch {
    return false;
  }
}

/** What a start finds of the update before it. */
export type Arrival =
  /** This is the new app. `opened` is to be called once its page is there, before anything else runs. */
  | { is: "new"; from: string; opened(): void }
  /** This is the old app, and why it still is. */
  | { is: "old"; why: string }
  /** The helper is about to put the new app here: this one must not stay. */
  | { is: "early" }
  | { is: "usual" };

export function arrive(options: {
  version: string;
  bundle: string;
  kept: string;
  working?: (stage: string) => boolean;
}): Arrival {
  const { version, bundle, kept, working = atWork } = options;
  const { placing } = readKept(kept);
  if (!placing) {
    sweep(dirname(bundle));
    return { is: "usual" };
  }
  const { stage, from, to } = placing;
  if (version === to) {
    const opened = () => {
      keep(kept, { placing: undefined });
      // The stage is gone where the power was lost after the helper's last step.
      if (!existsSync(stage)) return;
      if (working(stage)) writeFileSync(join(stage, "opened"), "");
      else unstage(stage);
    };
    return { is: "new", from, opened };
  }
  const how = read(join(stage, "failed"));
  if (version === from && how === undefined && working(stage)) return { is: "early" };
  keep(kept, { placing: undefined });
  unstage(stage);
  return version === from ? { is: "old", why: whyOld(how, placing) } : { is: "usual" };
}

function whyOld(how: string | undefined, { from, to }: Placing): string {
  const [here, next] = [short(from), short(to)];
  if (how === "opened") {
    return `framevise ${next} did not open on this Mac, so ${here} is back. You can keep it until a newer one is out.`;
  }
  if (how === "place") {
    return `Your Mac did not let Framevise put ${next} in its place. Run the install command instead.`;
  }
  return "The update was cut off. Try again.";
}

function read(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

/** Takes away the stages of his that a cut off update left beside the app. */
function sweep(folder: string): void {
  try {
    for (const name of readdirSync(folder).filter((one) => one.startsWith(STAGE))) {
      const stage = join(folder, name);
      if (lstatSync(stage).uid === process.getuid?.() && !atWork(stage)) unstage(stage);
    }
  } catch {}
}
