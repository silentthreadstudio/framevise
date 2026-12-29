/** The process port on `node:child_process`: the Node twin (AC11), which Bun can load as well. */
import { spawn as nodeSpawn } from "node:child_process";
import {
  childEnv,
  drain,
  type Exit,
  killGroup,
  lineReader,
  reapGroup,
  type Spawn,
  tail,
} from "./port.ts";

/** The events read here; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "error", listener: (error: Error) => void): void;
  once(event: "exit", listener: (code: number | null, signal: string | null) => void): void;
  once(event: "close", listener: () => void): void;
}

export const spawn: Spawn = (argv, options = {}) => {
  const [command = "", ...args] = argv;
  let child: ReturnType<typeof nodeSpawn>;
  try {
    child = nodeSpawn(command, args, {
      ...(options.cwd ? { cwd: options.cwd } : {}),
      env: childEnv(options.env),
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
  } catch (e) {
    // Bad arguments (a NUL byte, say) throw here instead of emitting `error`: settle the same way.
    const error = e instanceof Error ? e.message : String(e);
    const exited = Promise.resolve<Exit>({ code: null, signal: null, stderr: "", error });
    return { pid: 0, exited, kill: () => true };
  }
  const pid = child.pid ?? 0;

  const lines = lineReader(options.onLine, options.onOutput);
  let err = "";
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (text: string) => lines.push(text));
  const errors = lineReader(options.onErrorLine);
  child.stderr?.on("data", (text: string) => {
    errors.push(text);
    err = tail(err + text);
  });

  const exited = new Promise<Exit>((resolve) => {
    const events = child as unknown as ChildEvents;
    events.once("error", (error) => {
      if (pid === 0) resolve({ code: null, signal: null, stderr: err, error: error.message });
    });
    let closed = () => {};
    const pipes = new Promise<void>((done) => {
      closed = done;
    });
    events.once("close", () => closed());
    events.once("exit", (code, signal) => {
      reapGroup(pid);
      void drain(pipes).then(() => {
        lines.end();
        errors.end();
        resolve({ code, signal, stderr: err });
      });
    });
  });
  return { pid, exited, kill: (signal) => killGroup(pid, signal) };
};
