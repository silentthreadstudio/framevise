/** A whole engine on a fresh home, a new film on it, and the voices around it: Director, user, app. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import type { FilmSize, HostAnswer, RoomFilmResponse, StepId } from "@framevise/spec";
import { type ServeOptions, serve } from "../../src/api/index.ts";
import { clientOn, EngineError } from "../../src/client/index.ts";
import { enginePaths } from "../../src/client/paths.ts";

type Json = Record<string, unknown>;

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(~crc >>> 0, body.length + 4);
  return out;
}

/** A grey picture of 16 by 9 pixels; `shade` tells two of them apart. */
export function png(shade = 128, w = 16, h = 9): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.concat(
    Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w, shade)])),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A film plan in three moments, nine seconds long. */
export const MOMENTS = [
  { title: "The rain", seconds: 2, see: "An umbrella.", becomes: "It rains, so he runs." },
  { title: "The run", seconds: 3, see: "A street.", hear: "Steps." },
  { title: "The gift", seconds: 4, see: "Two hands.", hear: "A song.", big: true },
].map((one, i) => ({ ...one, file: `tried/plan-${i + 1}.png` }));
const PLAN = { rows: [{ name: "Length", value: "9 seconds" }], moments: MOMENTS };

const answers = (step: string, ids: string[], ext?: string) =>
  ids.map((id) => ({
    id,
    title: `Way ${id}`,
    line: "One sentence.",
    ...(ext ? { file: `tests/${step}-${id}.${ext}` } : {}),
  }));

export async function rig(name = "lio", options: ServeOptions = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-steps-")));
  const home = join(root, "home");
  const folder = join(root, "work");
  mkdirSync(folder, { recursive: true });
  const engine = await serve({
    ...{ home, log: () => {}, pictureOf: async () => undefined },
    // What is on the computer that runs the tests changes no line of a step.
    tools: { list: [] },
    ...options,
  });
  const client = clientOn(enginePaths(home));
  const dir = join(folder, name);
  const token = readFileSync(enginePaths(home).token, "utf8");

  const put = (path: string, data: string | Buffer) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data);
  };
  /** A clip of one second, with sound or without, and each time another red. */
  let red = 0xff0000;
  const clip = (path: string, sound = true, size = 64) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    red = red > 0x200000 ? red - 0x080000 : 0xff0000;
    const input = ["-f", "lavfi", "-i", `color=c=0x${red.toString(16)}:s=${size}x${size}:r=30:d=1`];
    const tone = sound ? ["-f", "lavfi", "-i", "sine=d=1", "-c:a", "aac"] : [];
    execFileSync("ffmpeg", ["-v", "error", "-y", ...input, ...tone, join(dir, path)]);
  };

  const host = {
    /** What the user writes in the chat. */
    said: (text: string, session = "s1") =>
      client.host({ kind: "said", session, who: "main", cwd: folder, text }),
    opened: (skill: string, session = "s1") =>
      client.host({ kind: "opened", session, who: "main", cwd: folder, skill }),
    may: async (tool: string, input: Json, more: Json = {}): Promise<string> => {
      const event = { kind: "may" as const, session: "s1", who: "main" as const, cwd: folder };
      const answer: HostAnswer = await client.host({ ...event, ...more, tool, input });
      return answer.deny ?? "";
    },
    bash: (command: string, more: Json = {}) => host.may("Bash", { command }, more),
    /** A call of a helper, with a brief as the Director writes it. */
    go: (agent: string, more: Json = {}) =>
      host.may(
        "Agent",
        { subagent_type: agent, prompt: `Video: ${name}\nOpen: fv-drawn\nDraw it.` },
        more,
      ),
    write: (path: string, more: Json = {}) =>
      host.may("Write", { file_path: join(dir, path) }, more),
  };

  /** One request of the app, with its status. */
  const app = async (path: string, body?: Json) => {
    const url = `http://127.0.0.1:${engine.pagePort}/room/v0/${path}?token=${token}`;
    const init = body ? { method: "POST", body: JSON.stringify(body) } : {};
    const reply = await fetch(url, init);
    return { status: reply.status, body: (await reply.json()) as Json };
  };
  const decide = (step: StepId, body: Json) => app(`gates/${name}.${step}/decide`, body);

  /** Writes a sheet that the step takes, with its files. */
  const sheet = (step: StepId, over: Json = {}) => {
    const three = answers(step, ["a", "b", "c"], "png");
    const sheets: Record<StepId, Json> = {
      intent: { title: "Lío", format: "1x1", answers: three },
      explore: { answers: answers(step, ["a", "b"]) },
      plan: PLAN,
      looks: { answers: answers(step, ["a", "b"], "png") },
      moment: { answers: answers(step, ["a", "b"], "mp4") },
      cut: { file: "film/film.mp4" },
    };
    const made: Json = { say: "What it says.", ...sheets[step], ...over };
    // What answers a comment was made again.
    const shade = over.came ? 90 : 128;
    for (const { file } of (made.answers ?? []) as { file?: string }[]) {
      if (file?.endsWith(".png")) put(file, png(shade));
      if (file?.endsWith(".mp4")) clip(file);
    }
    for (const { file } of (made.moments ?? []) as { file: string }[]) put(file, png());
    if (step === "cut") clip("film/film.mp4", true, 1080);
    put(`show/${step}.json`, JSON.stringify(made));
  };
  const show = (step: StepId, over?: Json) => {
    sheet(step, over);
    return client.stepShow({ film: dir, step });
  };
  /** Shows the step and approves it in the app. */
  const through = async (step: StepId, over?: Json) => {
    await show(step, over);
    const pick = step === "plan" || step === "cut" ? {} : { pick: "a" };
    const { status, body } = await decide(step, { verdict: "approve", ...pick });
    if (status !== 200) throw new Error(JSON.stringify(body));
  };
  /** `came` with an entry for each comment that has none. */
  const came = async () => {
    const { notes } = (await app(`films/${name}`)).body as unknown as RoomFilmResponse;
    return notes
      .filter((n) => n.state === "open" && !n.where.at?.mark)
      .map(({ id }) => ({ note: id, done: true, what: "Changed." }));
  };
  const yes = (
    step: StepId,
    words: string,
    more: { pick?: string; brought?: boolean; size?: FilmSize } = {},
  ) => client.stepYes({ film: dir, step, words, ...more });

  return {
    ...{ root, home, folder, dir, engine, token, client, host, app, decide, put, clip },
    ...{ sheet, show, through, yes, came },
    /** The Director starts the film, as the hook sees it. */
    begin: async () => {
      await host.bash(`framevise new ${name}`);
      await client.newFilm({ slug: name, root: folder });
    },
    close: async () => {
      await engine.stop();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Lines without the ids of the comments. */
export const bare = (lines: readonly string[]): string[] =>
  lines.map((line) => line.replace(/ \[[nw]-\w+\]/, ""));

/** What a refused call says, its faults among it. */
export async function refusal(call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (e) {
    if (!(e instanceof EngineError)) throw e;
    return [e.body.message, ...(e.body.misses ?? []).map((m) => m.message)].join("\n");
  }
  throw new Error("it was not refused");
}
