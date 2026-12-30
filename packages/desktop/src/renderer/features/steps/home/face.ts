/**
 * The picture that stands for a film: what he chose in the step nearest to the finished film, else
 * what was shown there last. The list of films tells none, so each film is read once, and again when
 * it has come further.
 */
import type { RoomFilmResponse, Sheet, ShownMedia, StepId } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import { type Connection, useConnection } from "../../../shared/engine/index.ts";
import { chosenIn } from "../chosen.ts";
import { ratioOfFormat } from "../page/shown.ts";
import type { Listed } from "./listed.ts";

export interface Face {
  /** None while nothing of it can be seen. */
  src?: string;
  /** It is a clip: a frame from its middle stands for it. */
  clip?: true;
  /** Width by height. */
  ratio: number;
  /** How many he can choose from in the step that waits for him. */
  choices?: number;
}

/** The step nearest to the finished film says best how it looks. */
const NEAREST: readonly StepId[] = ["cut", "moment", "looks", "plan", "intent", "explore"];
/** The most read at once. */
const AT_ONCE = 3;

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
  const shown = NEAREST.flatMap((step) => {
    const one = detail.gates.find(({ gate }) => gate.stage === step)?.submission?.shown;
    return one ? [{ step, one }] : [];
  });
  const format = shown.find(({ one }) => one.sheet.format)?.one.sheet.format;
  const waits = detail.gates.find(({ gate }) => gate.status === "pending");
  const choices = waits?.submission?.shown?.sheet.answers?.length ?? 0;
  const more = choices > 1 ? { choices } : {};
  const face = (path: string, rev: string, size?: ShownMedia): Face => ({
    src: url(path, rev),
    ...(CLIP.test(path) ? { clip: true } : {}),
    ratio: size?.w && size.h ? size.w / size.h : ratioOfFormat(format),
    ...more,
  });

  for (const { step, one } of shown) {
    const chosen = chosenIn(detail, step)?.media;
    const media =
      chosen ??
      pathsOf(one.sheet)
        .map((path) => one.media.find((made) => made.path === path))
        .find((made) => made !== undefined && (CLIP.test(made.path) || PICTURE.test(made.path)));
    if (media) return face(media.path, String(one.round), media);
  }
  // Nothing was shown yet: what the team saved last, or what an older film submitted.
  const files = [
    ...(detail.work?.files ?? []),
    ...detail.gates.flatMap(({ submission }) => submission?.files ?? []).reverse(),
  ];
  const file =
    files.find(({ path }) => PICTURE.test(path)) ?? files.find(({ path }) => CLIP.test(path));
  return file ? face(file.path, "0") : { ratio: ratioOfFormat(format), ...more };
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
        // Its first letter stands for it until it can be read.
        if (!gone)
          setFaces((all) => (all.has(one.key) ? all : new Map(all).set(one.key, { ratio: 1 })));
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
