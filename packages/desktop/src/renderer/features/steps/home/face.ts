/**
 * The picture that stands for a film, and the few words about it. The list of films tells neither,
 * so each film is read once, and again when it has come further.
 */
import type { FormatId, RoomFilmResponse, Sheet, Shown } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import { type Connection, useConnection } from "../../../shared/engine/index.ts";
import { ratioOfFormat } from "../page/shown.ts";
import { REST_AT } from "../use-clips.tsx";
import type { Listed } from "./listed.ts";

export interface Face {
  src?: string;
  /** It is a clip: the second that stands for it. */
  video?: number;
  /** Width by height. */
  ratio: number;
  /** What the film is, in a sentence or two. */
  say?: string;
  /** "42 seconds, for phones." */
  shape?: string;
}

/** The step nearest to the finished film says best how it looks. */
const NEAREST = ["cut", "moment", "looks", "plan", "intent", "explore"];
/** The most read at once. */
const AT_ONCE = 3;
const SAY_MAX = 150;

const SHAPES: Record<FormatId, string> = {
  "16x9": "wide",
  "9x16": "for phones",
  "1x1": "square",
  "4x5": "upright",
};

/** Markdown as one plain line, cut after a sentence where it is long. */
export function plainly(text: string, max = SAY_MAX): string {
  const [first = ""] = text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>|[-*])\s+/gm, "")
    .replace(/[*_`]/g, "")
    .trim()
    .split(/\n\s*\n/);
  const line = first.replace(/\s+/g, " ");
  if (line.length <= max) return line;
  const end = line.slice(0, max).lastIndexOf(". ");
  if (end > 40) return line.slice(0, end + 1);
  return `${line.slice(0, line.lastIndexOf(" ", max))}…`;
}

const pathsOf = (sheet: Sheet): (string | undefined)[] => [
  sheet.file,
  sheet.moments?.find(({ big }) => big)?.file,
  ...(sheet.moments ?? []).map(({ file }) => file),
  sheet.answers?.find(({ suggested }) => suggested)?.file,
  ...(sheet.answers ?? []).map(({ file }) => file),
  ...(sheet.pictures ?? []).map(({ file }) => file),
];

const CLIP = /\.(mp4|webm|mov)$/i;
const PICTURE = /\.(png|jpe?g|webp|gif|svg|avif)$/i;

export function faceOf(detail: RoomFilmResponse, url: (path: string, rev: string) => string): Face {
  const shown: { step: string; shown: Shown }[] = NEAREST.flatMap((step) => {
    const one = detail.gates.find(({ gate }) => gate.stage === step)?.submission?.shown;
    return one ? [{ step, shown: one }] : [];
  });
  const sheets = shown.map((one) => one.shown.sheet);
  const intent = detail.gates.find(({ gate }) => gate.stage === "intent")?.submission?.shown;
  const format = sheets.find((sheet) => sheet.format)?.format;
  const length = sheets
    .flatMap((sheet) => sheet.rows ?? [])
    .find((row) => row.kind === "length" || /^length$/i.test(row.name))?.value;
  const said = intent?.sheet.say ?? detail.work?.idea ?? sheets[0]?.say;
  const shape = [length, format && SHAPES[format]].filter(Boolean).join(", ");

  let src: string | undefined;
  let video: number | undefined;
  let ratio = ratioOfFormat(format);
  const take = (path: string, rev: string, seconds?: number, w?: number, h?: number) => {
    src = url(path, rev);
    if (CLIP.test(path)) video = (seconds ?? 0) * REST_AT;
    if (w && h) ratio = w / h;
  };
  for (const { shown: one } of shown) {
    const media = pathsOf(one.sheet)
      .map((path) => one.media.find((made) => made.path === path))
      .find((made) => made !== undefined);
    if (!media) continue;
    take(media.path, String(one.round), media.seconds, media.w, media.h);
    break;
  }
  if (!src) {
    // Nothing was shown yet: what the team saved last, or what an older film submitted.
    const files = [
      ...(detail.work?.files ?? []),
      ...detail.gates.flatMap(({ submission }) => submission?.files ?? []).reverse(),
    ];
    const file =
      files.find(({ path }) => PICTURE.test(path)) ?? files.find(({ path }) => CLIP.test(path));
    if (file) take(file.path, "0");
  }
  return {
    ...(src ? { src } : {}),
    ...(video === undefined ? {} : { video }),
    ratio,
    ...(said ? { say: plainly(said) } : {}),
    ...(shape ? { shape: `${shape.charAt(0).toUpperCase()}${shape.slice(1)}.` } : {}),
  };
}

/** What has to change for a film to be read again. */
const stamp = ({ film }: Listed) =>
  JSON.stringify([film?.stage, film?.gate?.gate_id, film?.approvals.done, film?.who?.since]);

/** The faces of `films`, read a few at a time in the order given. */
export function useFaces(connection: Connection, films: readonly Listed[]) {
  const state = useConnection(connection);
  const client = state.status === "online" ? state.client : undefined;
  const [faces, setFaces] = useState<ReadonlyMap<string, Face>>(new Map());
  const read = useRef(new Map<string, string>());
  const wanted = useRef(films);
  wanted.current = films;
  const key = films.map((one) => `${one.key} ${stamp(one)}`).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says when to look again
  useEffect(() => {
    if (!client) return;
    let gone = false;
    const due = wanted.current.filter(
      (one) => one.film && read.current.get(one.key) !== stamp(one),
    );
    const next = async (): Promise<void> => {
      const one = due.shift();
      if (!one || gone) return;
      try {
        const detail = await client.film(one.key);
        const face = faceOf(detail, (path, rev) => client.mediaUrl(one.key, path, rev));
        read.current.set(one.key, stamp(one));
        if (!gone) setFaces((all) => new Map(all).set(one.key, face));
      } catch {
        // Its name stands for it until it can be read.
      }
      return next();
    };
    for (let i = 0; i < AT_ONCE; i++) void next();
    return () => {
      gone = true;
    };
  }, [client, key]);
  return faces;
}
