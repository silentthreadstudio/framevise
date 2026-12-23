/**
 * `POST /v0/asset/add`, and what a film's assets warn a check of. The add takes any step of the
 * film. The warnings are of an added file that is no longer the one added, and of a sound that is
 * also in another registered film; neither is a finding, so neither changes a verdict or an exit.
 */
import { realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import type {
  Asset,
  AssetAddRequest,
  AssetAddResponse,
  CheckAnswer,
  CheckResponse,
} from "@framevise/spec";
import { assetFiles, find } from "../checks/run.ts";
import { printable, readFilmId, registeredDirs, said } from "../client/registry.ts";
import { fileDigest } from "../film/fingerprint.ts";
import { addAsset } from "../manifest/add.ts";
import { readManifest } from "../manifest/index.ts";
import type { Film } from "./films.ts";

export async function addToFilm(
  film: Film,
  request: AssetAddRequest,
  home: string,
): Promise<AssetAddResponse> {
  return { film: film.slug, asset: await addAsset(film.dir, film.slug, request, home) };
}

/** The latest row of each id that names a file, the manifest held to what a check reads of it. */
function rowsOf(dir: string): Asset[] {
  assetFiles(dir);
  return [...new Map(readManifest(dir).map((row) => [row.id, row])).values()];
}

const realOf = (dir: string) => {
  try {
    return realpathSync.native(dir);
  } catch {
    return dir;
  }
};

/** Each sound of the other registered films, by its hash; a film that cannot be read is passed. */
function otherSounds(dir: string, home: string): Map<string, string[]> {
  const sounds = new Map<string, string[]>();
  const own = realOf(dir);
  for (const other of registeredDirs(home)) {
    if (realOf(other) === own) continue;
    try {
      if (!statSync(join(other, "film.json"), { throwIfNoEntry: false })) continue;
      const { id } = readFilmId(other);
      const name = typeof id === "string" ? said(id) : other;
      for (const row of rowsOf(other)) {
        const file = row.files[0];
        if (row.kind !== "audio" || !file) continue;
        const where = `film ${name}, as "${said(row.id)}" (${said(file.path)})`;
        sounds.set(file.sha256, [...(sounds.get(file.sha256) ?? []), where]);
      }
    } catch {}
  }
  return sounds;
}

/** What the film at `dir` should be told about its assets. */
export async function assetWarnings(dir: string, film: string, home: string): Promise<string[]> {
  const warnings: string[] = [];
  const others = otherSounds(dir, home);
  for (const row of rowsOf(dir)) {
    const added = row.source?.read !== undefined;
    const sound = row.kind === "audio";
    const file = row.files[0];
    if (!file || !(added || sound)) continue;
    const found = find(dir, file.path);
    if (!found || "why" in found) {
      if (added) warnings.push(`${file.path} (asset "${row.id}") ${found?.why ?? "is missing"}`);
      continue;
    }
    const sha256 = await fileDigest(found.file);
    if (added && sha256 !== file.sha256) {
      warnings.push(
        `${file.path} (asset "${row.id}") is not the file that was added: its sha256 is now ` +
          `${sha256}, and the manifest records ${file.sha256}`,
      );
    }
    for (const where of sound ? (others.get(sha256) ?? []) : []) {
      warnings.push(`the sound "${row.id}" (${file.path}) of film ${film} is also in ${where}`);
    }
  }
  // Not cut: a warning ends in the other film's name or a hash. What others wrote is cut above.
  return warnings.map(printable);
}

/** A check's answer with the warnings, when it is done and there are any. */
export async function withAssetWarnings(
  answer: CheckResponse,
  film: Film,
  home: string,
): Promise<CheckAnswer> {
  if (answer.status !== "done") return answer;
  let warnings: string[];
  try {
    warnings = await assetWarnings(film.dir, film.slug, home);
  } catch (e) {
    warnings = [said(`the assets could not be looked at: ${e instanceof Error ? e.message : e}`)];
  }
  return warnings.length > 0 ? { ...answer, warnings } : answer;
}
