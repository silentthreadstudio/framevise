/** What has to be known of a film to draw on it, and its pictures in the colours the layers have. */
import { type Exec, run } from "../media/exec.ts";

export interface FilmFacts {
  file: string;
  w: number;
  h: number;
  /** Pictures a second: as a number, and exactly as the file says it ("30000/1001"). */
  fps: number;
  rate: string;
  frames: number;
  /** How long its pictures last. */
  seconds: number;
  /** The codec of its sound; none when it is silent. */
  sound: string | undefined;
  /** How its colours are written, in ffmpeg's names. */
  colours: { matrix: string; primaries: string; transfer: string };
}

type Stream = Record<string, string | undefined>;

export async function filmFacts(file: string, exec: Exec): Promise<FilmFacts> {
  const { lines } = await run(exec, [
    ...["ffprobe", "-v", "error", "-count_packets", "-show_entries"],
    "stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_packets,color_space," +
      "color_primaries,color_transfer:stream_disposition=attached_pic",
    ...["-of", "json", file],
  ]);
  const { streams = [] } = JSON.parse(lines.join("\n")) as {
    streams?: (Stream & { disposition?: { attached_pic?: number } })[];
  };
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const rate = video?.r_frame_rate ?? "";
  const [over = 0, under = 1] = rate.split("/").map(Number);
  const [fps, frames] = [over / under, Number(video?.nb_read_packets)];
  if (!video || !(fps > 0 && frames > 0)) throw new Error(`${file} holds no film`);
  return {
    ...{ file, w: Number(video.width), h: Number(video.height) },
    ...{ fps, rate, frames, seconds: frames / fps },
    sound: streams.find((s) => s.codec_type === "audio")?.codec_name,
    colours: {
      matrix: video.color_space ?? "unknown",
      primaries: video.color_primaries ?? "unknown",
      transfer: video.color_transfer ?? "unknown",
    },
  };
}

/** The ways other than BT.709 to write a colour, and the names ffmpeg's scaler has for them. */
const OTHER: Record<string, string> = {
  ...{ bt470bg: "bt601", smpte170m: "bt601", smpte240m: "smpte240m", fcc: "fcc" },
  ...{ bt2020nc: "bt2020", bt2020c: "bt2020" },
};
const EXACT = "flags=bicubic+accurate_rnd+full_chroma_int";

/**
 * Filters that bring the film to the colours its layers are drawn in: BT.709 in the range of video.
 * A film that does not say how its colours are written is taken to be so already, both here and
 * where its last picture is read, so the outro begins in its very colours whatever they were.
 */
export function evened({ colours: { matrix } }: FilmFacts): string {
  const from = OTHER[matrix];
  const how = from
    ? `in_color_matrix=${from}:out_color_matrix=bt709:out_range=tv:${EXACT}`
    : "out_range=tv";
  return `scale=${how},format=yuv420p`;
}

/** What the film and what is joined to it both say of their colours. */
export const tagged = ({ colours: { matrix, primaries, transfer } }: FilmFacts): string =>
  `setparams=range=tv:colorspace=${matrix === "unknown" ? matrix : "bt709"}` +
  `:color_primaries=${primaries}:color_trc=${transfer},setsar=1`;

/** Saves the film's picture `frame` as a bitmap, which holds no colour profile to be read by. */
export async function savePicture(
  film: FilmFacts,
  frame: number,
  { w, h }: { w: number; h: number },
  to: string,
  exec: Exec,
): Promise<void> {
  // From a little earlier, and the last of those: a film may end before it says it does.
  const back = Math.min(frame, 10);
  const from = Math.max(0, (frame - back - 0.5) / film.fps).toFixed(4);
  const size = w === film.w && h === film.h ? "" : `${w}:${h}:`;
  await run(exec, [
    ...["ffmpeg", "-v", "error", "-y", "-ss", from, "-i", film.file, "-map", "0:v:0"],
    "-vf",
    `${evened(film)},scale=${size}in_color_matrix=bt709:in_range=tv:out_range=pc:${EXACT},format=bgr24`,
    // Each picture once: ffmpeg would show the first one twice, and stop one short.
    ...["-fps_mode", "passthrough", "-frames:v", String(back + 1), "-update", "1", to],
  ]);
}
