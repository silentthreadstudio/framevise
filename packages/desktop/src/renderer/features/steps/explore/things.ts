/** What lies on the table of Explore, apart from how it is drawn. */
import type {
  FindKind,
  FindMark,
  RoomFile,
  RoomFilmResponse,
  RoomFind,
  RoomHelper,
  Sheet,
  ShownMedia,
} from "@framevise/spec";
import type { Icon } from "../../../shared/ui/index.ts";
import { areWays } from "../model.ts";

export type Sign = Parameters<typeof Icon>[0]["name"];

/** `yours` is what he brought: his idea, and the sketch he chose in Intent. */
export type Group = "yours" | FindKind;

export interface ThingFile extends RoomFile {
  w?: number | undefined;
  h?: number | undefined;
  seconds?: number | undefined;
}

export interface Thing {
  id: string;
  kind: Group;
  title: string;
  line?: string | undefined;
  /** All that is to say of it: he reads it when he opens the thing. */
  text?: string | undefined;
  by?: string | undefined;
  source?: string | undefined;
  licence?: string | undefined;
  who?: string | undefined;
  from?: string | undefined;
  use?: readonly [number, number] | undefined;
  failed?: string | undefined;
  files: readonly ThingFile[];
  /** What is seen is only its page's own picture: the thing itself is there. */
  elsewhere?: boolean | undefined;
  /** Changes with its files, which the team may still make better. */
  version: string;
  mark?: Exclude<FindMark, "none"> | undefined;
  /** The team saved it, so he can like it. */
  found: boolean;
  /** Its place is kept, and nothing is there any more. */
  gone?: boolean | undefined;
  /** What its place was made for. */
  first: RoomFind["first"] | { kind: "yours"; files: number; w?: number; h?: number };
}

/** The groups as he reads them, in the order of the list. */
export const GROUPS: readonly (readonly [group: FindKind, name: string, sign: Sign])[] = [
  ["inspiration", "Films that inspire", "star"],
  ["test", "Our own tests", "flask"],
  ["film", "Films like ours", "film"],
  ["picture", "Pictures", "picture"],
  ["song", "Songs", "song"],
  ["voice", "Voices", "voice"],
  ["fact", "Facts", "info"],
  ["font", "Letters", "letter"],
];
export const signOf = (group: Group): Sign => GROUPS.find(([id]) => id === group)?.[2] ?? "heart";
export const groupName = (group: Group): string =>
  group === "yours" ? "Yours" : (GROUPS.find(([id]) => id === group)?.[1] ?? "");

/** One of it, after "On". */
export const oneOf: Record<Group, string> = {
  yours: "your idea",
  film: "this film",
  inspiration: "this one",
  test: "this test",
  picture: "this picture",
  song: "this song",
  voice: "this voice",
  font: "these letters",
  fact: "this fact",
};

const ENDINGS: readonly (readonly [RegExp, RoomFile["kind"]])[] = [
  [/\.(png|jpe?g|webp|gif|svg)$/i, "image"],
  [/\.(mp4|mov|webm)$/i, "video"],
  [/\.(wav|mp3|m4a)$/i, "audio"],
];
const fileOf = ({ path, w, h, seconds }: ShownMedia): ThingFile => ({
  ...{ path, bytes: 1, w, h, seconds },
  kind: ENDINGS.find(([ending]) => ending.test(path))?.[1] ?? "other",
});

export const looksOf = ({ files }: Pick<Thing, "files">) =>
  files.filter(({ kind }) => kind === "image" || kind === "video");
export const soundOf = ({ files }: Pick<Thing, "files">) =>
  files.find(({ kind }) => kind === "audio");
export const fontOf = ({ files }: Pick<Thing, "files">) =>
  files.find(({ path }) => /\.(ttf|otf|woff2?)$/i.test(path));

function ofFind({ id, find, media, preview, at, first, mark, gone }: RoomFind): Thing {
  const { file, more, ...rest } = find;
  return {
    ...rest,
    ...{ id, first, mark, gone, found: true },
    ...(media.length === 0 && preview
      ? {
          ...{ files: [fileOf(preview)], version: `${at} ${preview.path}`, elsewhere: true },
          // The picture is the page's own, whatever may be done with the thing itself.
          licence: find.licence ?? "Only to look at",
        }
      : { files: media.map(fileOf), version: at }),
  };
}

/** What an earlier Director showed with the directions, and nobody saved as a find. */
const KIND_OF: Partial<Record<RoomFile["kind"], FindKind>> = {
  audio: "song",
  image: "picture",
  video: "test",
};
function ofSheet(sheet: Sheet, media: readonly ShownMedia[]): Thing[] {
  return (sheet.found ?? []).map((one, i) => {
    const file = media.find(({ path }) => path === one.file);
    const files = file ? [fileOf(file)] : [];
    const kind = fontOf({ files }) ? "font" : (files[0] && KIND_OF[files[0].kind]) || "fact";
    const { w, h } = file ?? {};
    return {
      ...{ id: `shown-${i + 1}`, kind, title: one.title, line: one.line, files, found: false },
      ...{ source: one.source, licence: one.licence, version: "0" },
      first: { kind, files: files.length, ...(w && h ? { w, h } : {}) },
    };
  });
}

/**
 * What he brought from Intent: his words, and every picture he approved there. The first is of the
 * way he chose, where he chose one.
 */
function yours(detail: RoomFilmResponse): Thing[] {
  const intent = detail.gates.find(({ gate }) => gate.stage === "intent");
  const shown = intent?.submission?.shown;
  const { answers = [], pictures = [], title, say } = shown?.sheet ?? {};
  const pick = intent?.gate.status === "decided" ? intent.gate.decision.pick : undefined;
  const way = shown && areWays(shown.sheet) ? answers.find(({ id }) => id === pick) : undefined;
  const all = [
    ...(way?.file ? [{ file: way.file, title: way.title }] : []),
    ...pictures.filter(({ file }) => file !== way?.file),
  ].flatMap((one) => {
    const media = shown?.media.find(({ path }) => path === one.file);
    return media ? [{ title: one.title, media }] : [];
  });
  const words = detail.work?.idea ?? say;
  if (!words && all.length === 0) return [];
  const own = (i: number, name: string, media?: ShownMedia): Thing => {
    const { w, h } = media ?? {};
    return {
      ...{ id: i === 0 ? "yours" : `yours-${i + 1}`, kind: "yours", title: name },
      ...{ files: media ? [fileOf(media)] : [], version: "0", found: false },
      ...(i === 0 ? { line: words } : {}),
      first: { kind: "yours", files: media ? 1 : 0, ...(w && h ? { w, h } : {}) },
    };
  };
  const first = way?.title ?? title ?? "Your idea";
  return all.length === 0
    ? [own(0, first)]
    : all.map((one, i) => own(i, i === 0 ? first : one.title, one.media));
}

/** Everything that has a place on the table, in the order it came. */
export function thingsOf(detail: RoomFilmResponse): Thing[] {
  const shown = detail.gates.find(({ gate }) => gate.stage === "explore")?.submission?.shown;
  return [
    ...yours(detail),
    ...(detail.table?.finds ?? []).map(ofFind),
    ...(shown ? ofSheet(shown.sheet, shown.media) : []),
  ];
}

/** How many a group holds: of the films like ours, one find may stand for several. */
export const countOf = (things: readonly Thing[]) =>
  things.reduce(
    (sum, one) => sum + (one.kind === "film" ? Math.max(1, looksOf(one).length) : 1),
    0,
  );

/** Those that keep a place on the table: also the refused and the ones that did not open. */
export const isOn = ({ gone, mark }: Thing) => !gone && mark !== "leave";
/** Those on the table that opened and are not left. */
export const isThere = ({ gone, mark, failed }: Thing) => !gone && mark !== "leave" && !failed;
/** What a group counts: what he said no to is counted by itself. */
export const inGroup = (things: readonly Thing[], group: Group) =>
  things.filter((one) => one.kind === group && isThere(one) && one.mark !== "no");

const NAMES: Record<string, string> = {
  "fv-scout": "The scout",
  "fv-researcher": "The researcher",
  "fv-animator": "The animator",
  "fv-art-director": "The art director",
  "fv-sound-maker": "The sound designer",
  "fv-viewer": "The viewer",
  "fv-director": "The Director",
};
/** Who of the team that is; an agent of another name is told as it is called. */
export function teamName(agent: string): string {
  const known = NAMES[agent] ?? NAMES[`fv-${agent}`];
  if (known) return known;
  const words = agent.replace(/^fv-/, "").replace(/[-_]+/g, " ").trim();
  return words ? `The ${words}` : "A helper";
}

/** Those who are at work now: nobody else has a place on the table. */
export const atWork = (helpers: readonly RoomHelper[] = []) =>
  // Listed with the last one called first; on the table each keeps the place it came to.
  helpers.filter(({ state }) => state === "working").toReversed();
