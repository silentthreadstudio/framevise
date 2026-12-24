/**
 * A stand-in for the audio worker's `speak` and `align`: it takes the same command line, writes a
 * take of the seconds its settings ask and one word for each word of the lines, evenly
 * timed, and answers as the worker does. Its settings are read at each run, so a test changes them
 * between asks, and every job it was given is kept beside them.
 *
 * `node voice-worker.ts <settings.json> <speak|align> --in job.json --out result.json`
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface StandIn {
  /** How long the take runs; 1 when absent. */
  seconds?: number;
  /** The task that fails, and the worker's words for it. */
  fail?: { task: "speak" | "align"; error: string };
  /** The task during which the worker is killed, after it wrote what it makes. */
  die?: "speak" | "align";
  amounts?: { line: string; said: string }[];
  numbers?: { line: string; said: string }[];
}

/** A mono 16 bit WAV of a tone, which a mix takes for a voice. */
function tone(seconds: number, rate = 8000): Buffer {
  const data = Math.round(seconds * rate) * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + data, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(data, 40);
  for (let i = 0; i < data / 2; i++) {
    wav.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / rate)), 44 + 2 * i);
  }
  return wav;
}

if (import.meta.main) {
  const [settings = "", task = "", , job = "", , result = ""] = process.argv.slice(2);
  const config = JSON.parse(readFileSync(settings, "utf8")) as StandIn;
  const { id, input } = JSON.parse(readFileSync(job, "utf8"));
  appendFileSync(`${settings}.jobs`, `${JSON.stringify({ task, input })}\n`);
  const seconds = config.seconds ?? 1;
  const answer = (body: object) => writeFileSync(result, JSON.stringify({ id, ...body }));
  if (config.fail?.task === task) {
    answer({ ok: false, error: config.fail.error, credits: 0 });
    process.exit(1);
  }
  const pinned = { model: `stand-in/${task}`, revision: "a".repeat(40) };
  const said = {
    ...(config.amounts ? { amounts: config.amounts } : {}),
    ...(config.numbers ? { numbers: config.numbers } : {}),
  };
  let output: object;
  if (task === "speak") {
    const take = join(input.outDir, "take.wav");
    writeFileSync(take, tone(seconds));
    output = { take, ...pinned, ...said };
  } else {
    const all = (input.lines as string[]).join(" ").split(/\s+/);
    const each = seconds / all.length;
    const words = all.map((text, i) => ({
      id: `w${i}`,
      text,
      start: Number((i * each).toFixed(3)),
      end: Number(((i + 1) * each).toFixed(3)),
    }));
    const path = join(input.outDir, "words.json");
    writeFileSync(path, JSON.stringify(words));
    output = { words: path, count: words.length, ...pinned, ...said };
  }
  if (config.die === task) process.kill(process.pid, "SIGKILL");
  answer({ ok: true, output, credits: 0 });
}
