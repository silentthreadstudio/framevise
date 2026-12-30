/** How loud the outro is: a little above the end of the film, and never above the film as a whole. */
import { type Exec, run } from "../media/exec.ts";
import type { FilmFacts } from "./film.ts";

/** The loudest moment of `OUTRO_SOUND` (EBU R128, 0.4 s), in LUFS. */
const LOUDEST = -14.5;
/** What a measure of silence is taken for. */
const SILENCE = -70;
/** Its peak stands 4.7 dB under full scale. */
const MOST_GAIN = 4;

/** The loudness of a film's sound from a second on, in LUFS. */
async function loudnessFrom(file: string, from: number, exec: Exec): Promise<number> {
  const { stderr } = await run(exec, [
    ...["ffmpeg", "-nostats", "-hide_banner", "-ss", from.toFixed(3), "-i", file],
    ...["-map", "0:a:0", "-af", "ebur128=framelog=quiet", "-f", "null", "-"],
  ]);
  const said = /I:\s+(-?[\d.]+) LUFS/.exec(stderr.slice(stderr.lastIndexOf("Summary:")))?.[1];
  return Math.max(SILENCE, Number(said ?? SILENCE));
}

/** The gain of the outro after a film as loud as this, and as loud in its last seconds, in dB. */
export function gainAfter({ whole, end }: { whole: number; end: number }): number {
  const loudest = Math.min(whole - 2, Math.max(whole - 8, end + 1));
  return Math.min(MOST_GAIN, loudest - LOUDEST);
}

export async function outroGain({ file, seconds }: FilmFacts, exec: Exec): Promise<number> {
  const whole = await loudnessFrom(file, 0, exec);
  const end = await loudnessFrom(file, Math.max(0, seconds - 3), exec);
  return gainAfter({ whole, end });
}
