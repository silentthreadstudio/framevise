/**
 * Stand-ins for a media program that stops answering: shell scripts named `ffmpeg`, so the engine
 * takes them for it. Each notes its pid, which leads its process group, in `pids`.
 *
 * A stand-in may start late on a busy Mac, later than a test's quiet limit. So no look at it counts
 * as quiet until it says it is up (`holdLooks`), which it does when it has done all it does before
 * it hangs.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before } from "node:test";
import { waitMs } from "../helpers/spawning.ts";

export interface StandIn {
  path: string;
  /** One pid for each time it was started. */
  pids(): number[];
}

export function standIn(dir: string, body: string): StandIn {
  const own = mkdtempSync(join(dir, "s-"));
  const path = join(own, "ffmpeg");
  const pids = join(own, "pids");
  // `$last` is where an ffmpeg writes; `$here` is the stand-in's own folder. `up` says this try is
  // up, and `$UP` is where, for a program that says so itself. `looked 4` waits until four looks
  // more have learned, and after `looked 0` none learns (see `holdLooks`).
  writeFileSync(
    path,
    `#!/bin/sh\nhere='${own}'\nexport UP='${join(dir, "up")}'\nup() { echo $$ > "$UP"; }\n` +
      `export ALLOW='${join(dir, "allow")}'; rm -f "$ALLOW"\n` +
      `looked() { echo $1 > "$ALLOW"; while [ "$(cat "$ALLOW")" != 0 ]; do sleep 0.02; done; }\n` +
      `for last; do :; done\necho $$ >> "$here/pids"\n${body}\n`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    pids: () => (existsSync(pids) ? readFileSync(pids, "utf8").trim().split("\n").map(Number) : []),
  };
}

/**
 * For the tests of one file: puts first on the PATH a `ps` that cannot say a processor time until a
 * stand-in of `dir` is up, and still lives. The engine does not count a look that learns nothing.
 * While `<dir>/allow` is there it holds how many looks may still learn, which a stand-in uses to
 * count them.
 */
export function holdLooks(dir: string): void {
  const path = process.env.PATH;
  before(() => {
    const bin = mkdtempSync(join(dir, "ps-"));
    writeFileSync(
      join(bin, "ps"),
      `#!/bin/sh\ncase "$*" in *time=*) p=$(cat '${join(dir, "up")}' 2>/dev/null) && kill -0 "$p" 2>/dev/null || exit 1; if [ -e '${join(dir, "allow")}' ]; then n=$(cat '${join(dir, "allow")}'); [ "\${n:-0}" -gt 0 ] || exit 1; echo $((n - 1)) > '${join(dir, "allow")}'; fi;; esac\nexec /bin/ps "$@"\n`,
    );
    chmodSync(join(bin, "ps"), 0o755);
    process.env.PATH = `${bin}:${path}`;
  });
  after(() => {
    process.env.PATH = path;
  });
}

/** Says nothing and does nothing, for longer than any test here may take. */
export const HANGS = "up; sleep 120";
/** Hangs the first time only, having written half of its output. */
export const HANGS_ONCE = `if [ -e "$here/again" ]; then echo whole > "$last"; echo done; exit 0; fi
touch "$here/again"; printf half > "$last"; echo begun; up; sleep 120`;
/** Hangs with a child blocked on a pipe nothing reads. */
export const FULL_PIPE = "up; yes | sleep 120";

/** Fails when any start of `s` left a process in its group. */
export async function noneLeft(s: StandIn): Promise<void> {
  const late = performance.now() + waitMs();
  for (const pid of s.pids()) {
    let alive = true;
    while (alive && performance.now() < late) {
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
