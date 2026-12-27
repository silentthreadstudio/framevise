/**
 * A screened gate as the room reads it: the film's detail, with what `film.json` declares added to
 * the gate's files. The decision is checked against the same reading (`send`), so a render or a
 * format that changed since it was shown refuses the decision.
 */
import type { RoomFile, RoomFilmResponse, RoomGate } from "@framevise/spec";
import { NO_ANSWER, type RoomClient } from "../../shared/engine/index.ts";
import { fileSize } from "../../shared/engine/size.ts";
import { scenesOf } from "../../shared/player/scenes.ts";
import { readFilmShape } from "../../shared/review/film-json.ts";
import { type Film, filmDeliverable, formatsIn, type Screened } from "./model.ts";

export function readFilm(text: string): Film {
  const { formats } = readFilmShape(text);
  const { fps } = JSON.parse(text) as { fps?: unknown };
  if (typeof fps !== "number" || !(fps > 0)) throw new Error("film.json gives no frame rate");
  const scenes = scenesOf(text, fps);
  return { fps, formats, ...(scenes.length ? { scenes } : {}) };
}

/** A number that changes with the text, for the stamp, which compares a file's bytes. */
function hashed(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return text.length * 2 ** 32 + (hash >>> 0);
}

export interface Reading {
  detail: RoomFilmResponse;
  film: Film | "unreadable";
  /** The engine did not answer when film.json was read. */
  silent?: boolean;
}

export async function readScreening(
  client: RoomClient,
  film: string,
  gateId: string,
  gate: Screened,
  size: typeof fileSize = fileSize,
  /** film.json has been read before: silence about it now is no answer, and that reading stays. */
  kept = false,
): Promise<Reading> {
  const detail = await client.film(film);
  let text: string;
  let shape: Film;
  try {
    ({ text } = await client.text(film, "film.json"));
    shape = readFilm(text);
  } catch (e) {
    const silent = e instanceof Error && e.message === NO_ANSWER;
    if (silent && kept) throw e;
    return { detail, film: "unreadable", ...(silent ? { silent } : {}) };
  }
  // Never shown as a size: `bytes` is where the stamp looks for a change.
  const added: RoomFile[] = [{ path: "film.json", kind: "document", bytes: hashed(text) }];
  if (gate === "film" && detail.mode === "lab") {
    const found = await Promise.all(
      formatsIn(shape).map(async (format): Promise<RoomFile[]> => {
        const path = filmDeliverable(film, format);
        const bytes = await size(client.mediaUrl(film, path));
        return bytes === undefined ? [] : [{ path, kind: "video", bytes }];
      }),
    );
    added.push(...found.flat());
  }
  const augment = (row: RoomGate): RoomGate => {
    if (row.gate.gate_id !== gateId) return row;
    const listed = row.submission ?? { files: [], truncated: false };
    const fresh = new Set(added.map((f) => f.path));
    const files = [...listed.files.filter((f) => !fresh.has(f.path)), ...added];
    return { ...row, submission: { ...listed, files } };
  };
  return { detail: { ...detail, gates: detail.gates.map(augment) }, film: shape };
}
