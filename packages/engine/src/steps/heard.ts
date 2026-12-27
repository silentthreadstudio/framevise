/** What can be told of the sound of a file by measuring it: whether there is any, how loud, where not. */
import { type Exec, localExec, run } from "../media/exec.ts";
import { loudness } from "../media/measure.ts";

/** A silence of this many seconds is worth telling: one before a hit is shorter. */
const LONG = 2;
/** Under this, in dB, nothing is heard. */
const SILENT_DB = -50;

export interface Heard {
  /** Nothing is heard from its start to its end. */
  silent: boolean;
  /** Its loudness and highest peak, and every long silence, each in words; none when silent. */
  lines: string[];
}

const short = (n: number) => String(Number(n.toFixed(1)));

/** Listens to the first sound of `file`, which is `seconds` long. */
export async function heard(file: string, seconds: number, exec: Exec = localExec): Promise<Heard> {
  const { lufs, dbtp } = await loudness(file, exec);
  if (dbtp <= SILENT_DB) return { silent: true, lines: [] };
  const { stderr } = await run(exec, [
    ...["ffmpeg", "-nostats", "-hide_banner", "-i", file, "-map", "0:a:0"],
    ...["-af", `silencedetect=n=${SILENT_DB}dB:d=${LONG}`, "-f", "null", "-"],
  ]);
  const ends = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const silences = [...stderr.matchAll(/silence_start: (-?[\d.]+)/g)].map(
    (m, i) => [Math.max(0, Number(m[1])), Math.min(seconds, ends[i] ?? seconds)] as const,
  );
  return {
    silent: false,
    lines: [
      `loudness ${short(lufs)} LUFS, highest peak ${short(dbtp)} dB (a feed wants -14 to -16, and a peak under -1.5)`,
      ...silences.map(([from, to]) => `silent from second ${short(from)} to ${short(to)}`),
    ],
  };
}
