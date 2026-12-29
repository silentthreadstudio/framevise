/** The process port on `Bun.spawn`: what the Bun-compiled engine runs. */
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

export const spawn: Spawn = (argv, options = {}) => {
  let sub: ReturnType<typeof Bun.spawn<"ignore", "pipe", "pipe">>;
  try {
    sub = Bun.spawn([...argv], {
      ...(options.cwd ? { cwd: options.cwd } : {}),
      env: childEnv(options.env),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const exited = Promise.resolve<Exit>({ code: null, signal: null, stderr: "", error });
    return { pid: 0, exited, kill: () => true };
  }

  const lines = lineReader(options.onLine, options.onOutput);
  let err = "";
  const stdout = read(sub.stdout, (text) => lines.push(text));
  const errors = lineReader(options.onErrorLine);
  const stderr = read(sub.stderr, (text) => {
    errors.push(text);
    err = tail(err + text);
  });

  const exited = sub.exited.then(async (): Promise<Exit> => {
    reapGroup(sub.pid);
    await drain(Promise.all([stdout, stderr]));
    lines.end();
    errors.end();
    return {
      code: sub.exitCode,
      signal: sub.signalCode === null ? null : String(sub.signalCode),
      stderr: err,
    };
  });
  return { pid: sub.pid, exited, kill: (signal) => killGroup(sub.pid, signal) };
};

/** Reads a pipe as text until it closes; a pipe that errors simply ends. */
async function read(stream: ReadableStream<Uint8Array>, onText: (text: string) => void) {
  const decoder = new TextDecoder();
  try {
    for await (const chunk of stream) onText(decoder.decode(chunk, { stream: true }));
  } catch {}
}
