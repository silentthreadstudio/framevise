/**
 * The PATH of the user's own login shell. An app opened from the Dock or the Finder is given only the
 * system's folders, so what mise, nvm, asdf, volta or a hand-written profile add would look missing.
 * The shell is asked once, for its PATH and nothing else: whatever its profile prints is thrown
 * away, nothing of its environment is kept or written down, and one that hangs is killed.
 */
import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { delimiter, isAbsolute } from "node:path";

/** A profile that takes longer is not waited for: the usual folders are searched instead. */
export const SHELL_MS = 4_000;
/** More than any PATH; a profile that prints without end is stopped here. */
const OUTPUT_MAX = 256_000;

const [START, END] = ["__FV_PATH__", "__FV_END__"];
/** Fish joins the folders of a quoted PATH with colons too. */
const ASK = `printf '\\n${START}%s${END}\\n' "$PATH"`;

/** Undefined when the shell could not be asked, or said nothing that reads as a PATH. */
export function loginShellPath(
  env: NodeJS.ProcessEnv,
  limitMs = SHELL_MS,
): Promise<string | undefined> {
  const shell = env.SHELL;
  if (!shell || !isAbsolute(shell)) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    // Login and interactive, as in a terminal: that is where the version managers are set up.
    const child = spawn(shell, ["-ilc", ASK], {
      env,
      stdio: ["ignore", "pipe", "ignore"],
      // Its own group, so that what its profile started goes with it.
      detached: true,
    });
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdout?.destroy();
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {}
      resolve(read(out));
    };
    const timer = setTimeout(end, limitMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (text: string) => {
      out = (out + text).slice(-OUTPUT_MAX);
      if (read(out) !== undefined) end();
    });
    // With two @types/node versions installed, a child process loses its events.
    const events = child as unknown as EventEmitter;
    events.on("error", end);
    events.on("close", end);
  });
}

/** The folders between the two marks: whole paths only, each once. */
function read(out: string): string | undefined {
  const from = out.lastIndexOf(START);
  const to = out.indexOf(END, from);
  if (from < 0 || to < 0) return undefined;
  const folders = out
    .slice(from + START.length, to)
    .split(delimiter)
    .filter((folder) => isAbsolute(folder));
  return folders.length > 0 ? [...new Set(folders)].join(delimiter) : undefined;
}
