/** The process port on `Bun.spawn`: what the Bun-compiled engine runs. */
import { type Exit, killGroup, lineReader, type Spawn, tail } from "./port.ts";

export const spawn: Spawn = (argv, options = {}) => {
  let sub: ReturnType<typeof Bun.spawn<"ignore", "pipe", "pipe">>;
  try {
    sub = Bun.spawn([...argv], {
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(options.env ? { env: options.env } : {}),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const exited = Promise.resolve<Exit>({ code: null, signal: null, stderr: "", error });
    return { pid: 0, exited, kill: () => {} };
  }

  const lines = lineReader(options.onLine);
  const stdout = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of sub.stdout) lines.push(decoder.decode(chunk, { stream: true }));
    lines.end();
  })();
  const stderr = new Response(sub.stderr).text();

  const exited = Promise.all([sub.exited, stdout, stderr]).then(
    ([, , err]): Exit => ({
      code: sub.exitCode,
      signal: sub.signalCode === null ? null : String(sub.signalCode),
      stderr: tail(err),
    }),
  );
  return { pid: sub.pid, exited, kill: (signal) => killGroup(sub.pid, signal) };
};
