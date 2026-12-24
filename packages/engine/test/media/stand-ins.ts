/**
 * Stand-ins for a media program that stops answering: shell scripts named `ffmpeg`, so the engine
 * takes them for it. Each notes its pid, which leads its process group, in `pids`.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export interface StandIn {
  path: string;
  /** One pid for each time it was started. */
  pids(): number[];
}

export function standIn(dir: string, body: string): StandIn {
  const own = mkdtempSync(join(dir, "s-"));
  mkdirSync(own, { recursive: true });
  const path = join(own, "ffmpeg");
  const pids = join(own, "pids");
  // `$last` is where an ffmpeg writes; `$here` is the stand-in's own folder.
  writeFileSync(
    path,
    `#!/bin/sh\nhere='${own}'\nfor last; do :; done\necho $$ >> "$here/pids"\n${body}\n`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    pids: () => (existsSync(pids) ? readFileSync(pids, "utf8").trim().split("\n").map(Number) : []),
  };
}

/** Says nothing and does nothing. Ends by itself after 20 s, should a test fail to stop it. */
export const HANGS = "sleep 20";
/** Hangs the first time only, having written half of its output. */
export const HANGS_ONCE = `if [ -e "$here/again" ]; then echo whole > "$last"; echo done; exit 0; fi
touch "$here/again"; printf half > "$last"; echo begun; sleep 20`;
/** Hangs with a child blocked on a pipe nothing reads. */
export const FULL_PIPE = "yes | sleep 20";

/** Fails when any start of `s` left a process in its group. */
export async function noneLeft(s: StandIn): Promise<void> {
  for (const pid of s.pids()) {
    let alive = true;
    for (let i = 0; alive && i < 200; i++) {
      try {
        process.kill(-pid, 0);
        await new Promise((r) => setTimeout(r, 10));
      } catch {
        alive = false;
      }
    }
    assert.equal(alive, false, `group ${pid} is still there`);
  }
}
