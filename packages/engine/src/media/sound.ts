/**
 * What a video sounds of, and where its sound is kept. `framevise mix` writes the three parts and
 * the mix of a video to `soundFolder`, and `assemble` puts that mix on the picture. A video's sound
 * is told by one hash over all it is made from: the cues, the take and the words, the music, each
 * effect and the mix levels, with every file by its bytes. A check holds a video to it, so a sound
 * that is not in the file is never judged as the file's.
 */
import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { type AssetId, type BeatFilm, type FormatId, voiceSource } from "@framevise/spec";
import { buildCues } from "../cues/index.ts";
import { inside } from "../film/confine.ts";
import { fileDigest } from "../film/fingerprint.ts";
import type { FilmFolder } from "../film/read.ts";
import { MANIFEST, readManifest } from "../manifest/index.ts";
import { RefusalError } from "../process/index.ts";
import { beatStarts, filmSeconds, type MixPlan, voicePlan } from "./mix.ts";

/** Where every video's sound is kept, in the film folder. */
export const SOUND_ROOT = ".fv/sound";

/** The folder that holds the sound of the video at `mp4`, a path in the film folder. */
export const soundFolder = (mp4: string): string => `${SOUND_ROOT}/${mp4.replace(/\.mp4$/, "")}`;

/** The files of a sound folder: the three parts, then the mix they add up to. */
export const SOUND_FILES = ["voice.wav", "music.wav", "effects.wav", "mix.wav"] as const;
export const VOICE_PART = SOUND_FILES[0];

/** The hash of a video that has no voice, music or effects by plan. */
export const SILENT = "silent";

export interface VideoSound {
  /** `SILENT`, or the hash of all the sound is made from. */
  hash: string;
  /** What `mixJob` mixes; absent for a silent video. */
  plan?: Omit<MixPlan, "outDir">;
  /** Each asset the sound uses, with the file the manifest gives it. */
  assets: { id: AssetId; path: string }[];
}

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** Whether the film, or one beat of it, has anything to hear by plan. */
export function sounds(folder: Pick<FilmFolder, "film" | "beats">, beat?: string): boolean {
  const { film, beats } = folder;
  if (!("beats" in film)) return false;
  const own = film.beats.filter((b) => beat === undefined || b.id === beat);
  return (
    film.sound.music !== undefined ||
    (voiceSource(film) !== undefined && own.some((b) => b.voice)) ||
    own.some((b) => (beats[b.id]?.sfx.length ?? 0) > 0)
  );
}

/** The real file an asset names, which must lie in the film folder. */
function assetFile(dir: string, path: string): string {
  const root = realpathSync(dir);
  let real: string | undefined;
  try {
    real = realpathSync(join(dir, path));
  } catch {}
  if (real === undefined || !inside(root, real) || !statSync(real).isFile()) {
    throw refuse(`${path} is not a file in the film folder: put it back`);
  }
  return join(dir, path);
}

/**
 * What the video of the film, or of its beat `beat`, sounds of in `format` as the folder is now.
 * Refuses, naming the file and field, a cue that does not resolve and an asset with no file.
 */
export async function soundOf(
  folder: FilmFolder,
  beat: string | undefined,
  format: FormatId,
  digests: Map<string, string> = new Map(),
): Promise<VideoSound> {
  const { dir, beats, words } = folder;
  if (!sounds(folder, beat)) return { hash: SILENT, assets: [] };
  const film = folder.film as BeatFilm;
  const { table, issues } = buildCues({ film, beats, words });
  if (issues.length > 0) {
    const misses = issues.map((i) => ({ message: `${i.file}${i.path}: ${i.message}` }));
    throw new RefusalError({
      error: "validation",
      message: `the film's cues do not resolve: ${misses.map((m) => m.message).join("; ")}`,
      misses,
    });
  }
  const starts = beatStarts(film);
  const from = beat === undefined ? 0 : (starts.get(beat) ?? 0);
  const own = film.beats.filter((b) => beat === undefined || b.id === beat);
  const listed = new Map(readManifest(dir).map((a) => [a.id, a.files[0]?.path]));
  const files: Record<AssetId, string> = {};
  const used = new Map<AssetId, string>();
  const digest = async (id: AssetId, what: string): Promise<string> => {
    const path = listed.get(id);
    if (path === undefined) {
      throw refuse(`${what}: asset "${id}" has no file in ${MANIFEST}: add it there`);
    }
    files[id] = assetFile(dir, path);
    used.set(id, path);
    return fileDigest(files[id], { digests });
  };
  const time = (t: number) => Math.round((t - from) * 1e6) / 1e6;
  const voice = voicePlan(film, table, beat);
  const source = voiceSource(film);
  const { music, mix, holds = [] } = film.sound;
  const effects = [];
  for (const ref of own) {
    for (const sfx of beats[ref.id]?.sfx ?? []) {
      const what = `beat ${ref.id} effect "${sfx.id}"`;
      const cue = table.cues.find(
        (c) => c.kind === "sfx" && c.beat === ref.id && c.name === sfx.id,
      );
      effects.push([
        await digest(sfx.asset, what),
        time(cue?.formats?.[format] ?? cue?.t ?? Number.NaN),
        sfx.align === "peak+1f" && "mark" in sfx.at ? (sfx.at.offset ?? 0) : 0,
        sfx.align ?? null,
        sfx.in ?? 0,
        sfx.dur ?? null,
        sfx.gainDb,
        sfx.pan ?? 0,
      ]);
    }
  }
  const made = {
    fps: film.fps,
    duration: beat === undefined ? filmSeconds(film) : (own[0]?.dur ?? 0),
    mix,
    holds: holds.map((h) => [time(h.from), time(h.to)]).filter(([, to]) => (to as number) > 0),
    voice:
      voice && source
        ? [await digest(source.take, "the voice take"), voice.clips, voice.words]
        : null,
    music: music ? [await digest(music.asset, "the music"), from] : null,
    sections: own.map((b) => [time(starts.get(b.id) ?? 0), b.dur]),
    effects,
  };
  return {
    hash: createHash("sha256").update(JSON.stringify(made)).digest("hex"),
    plan: {
      film,
      beats,
      table,
      assets: files,
      deliverable: "film",
      format,
      ...(beat === undefined ? {} : { beat }),
    },
    assets: [...used].map(([id, path]) => ({ id, path })),
  };
}
