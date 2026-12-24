/**
 * Frames as a render leaves them kept, for films whose submit asks for them: every frame of a
 * scene (empty files), the record that their pages were asked about their fonts, and the stamp of
 * the picture they are of.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { FormatId } from "@framevise/spec";
import {
  beatRoots,
  engineWritten,
  framesFolder,
  framesStamp,
  hashInputs,
  parts,
  pictureInputs,
} from "../../src/film/picture.ts";
import { readFilm } from "../../src/film/read.ts";
import { FONTS_ASKED } from "../../src/jobs/fonts/record.ts";
import { frameFile, RENDER_STAMP } from "../../src/jobs/hyperframes.ts";
import type { Journal } from "../../src/journal/index.ts";

export async function keepFrames(
  journal: Journal,
  film: { slug: string; dir: string },
  beat: string,
  formats?: readonly FormatId[],
): Promise<void> {
  const { dir, film: spec } = readFilm(film.dir);
  const part = parts(spec).find((p) => p.id === beat);
  assert.ok(part);
  const own = { ...part, roots: beatRoots(dir, part) };
  for (const format of formats ?? (Object.keys(spec.formats) as FormatId[])) {
    const folder = join(dir, framesFolder(beat, format));
    mkdirSync(folder, { recursive: true });
    for (let f = 0; f < part.count; f++) writeFileSync(join(folder, frameFile(part.first + f)), "");
    writeFileSync(join(folder, RENDER_STAMP), JSON.stringify({ fonts: FONTS_ASKED }));
    const written = engineWritten(journal, film, new Set());
    const hash = await hashInputs(pictureInputs(dir, spec, own, format), written, new Map());
    const stamp = join(dir, framesStamp(beat, format));
    mkdirSync(dirname(stamp), { recursive: true });
    writeFileSync(stamp, hash);
  }
}
