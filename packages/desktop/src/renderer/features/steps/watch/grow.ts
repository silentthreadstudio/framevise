/**
 * The film while it is being made: sketches, and the finished scenes in their place. What the page
 * says of each scene, and which of them came with a new video.
 */
import type { RoomFilmResponse, RoomWork } from "@framevise/spec";
import type { Scene } from "../../../shared/player/scenes.ts";

export type Growing = NonNullable<RoomWork["growing"]>;
export type GrowingScene = Growing["scenes"][number];

/** Nothing of it is there before the sketches are, nor once a whole film was shown. */
export function growingOf({
  stage,
  work,
  gates,
}: Pick<RoomFilmResponse, "stage" | "work" | "gates">): Growing | undefined {
  if (stage !== "cut") return undefined;
  const row = gates.find(({ gate }) => gate.stage === "cut");
  const shown = row?.submission?.shown ?? row?.earlier?.some((one) => one.shown);
  return shown ? undefined : work?.growing;
}

/** What he reads beside the picture of a scene. */
export const SAYS: Record<GrowingScene["state"], string> = {
  sketch: "Sketch",
  making: "Sketch, being made now",
  ready: "Ready",
  again: "Being changed now",
};

/** How many of them are ready. One that is being changed is not, until it comes again. */
export function readyWords({ scenes }: Growing): string {
  const ready = scenes.filter(({ state }) => state === "ready").length;
  return `${ready} of ${scenes.length} ready`;
}

const idOf = (i: number) => `scene-${i + 1}`;
export const scenesIn = (scenes: readonly GrowingScene[]): Scene[] =>
  scenes.map(({ title, name, from, to }, i) => ({
    id: idOf(i),
    name: title,
    short: name,
    from,
    dur: to - from,
  }));

const isNew = (now: GrowingScene | undefined, was: GrowingScene | undefined) =>
  now?.at !== undefined && now.at !== was?.at;

/** Those that the video `now` has and the one before did not. */
export const cameWith = (now: Growing, was: Growing): string[] =>
  now.scenes.flatMap((scene, i) => (isNew(scene, was.scenes[i]) ? [idOf(i)] : []));

/**
 * How each scene stands, as far as he can see it: one that is finished and not yet in the video on
 * screen is still being made.
 */
export const seenOf = (now: Growing, onScreen: Growing): GrowingScene[] =>
  onScreen.scenes.map((was, i) => {
    const scene = now.scenes[i];
    if (!scene) return was;
    if (isNew(scene, was)) return { ...was, state: was.at ? "again" : "making" };
    return { ...scene, from: was.from, to: was.to };
  });

/** What came is told once, by its name, with how many are ready. */
export function toldOf(came: readonly string[], growing: Growing): string {
  const names = growing.scenes.flatMap(({ title }, i) => (came.includes(idOf(i)) ? [title] : []));
  if (names.length === 0) return "";
  const all = names.map((name) => `“${name}”`).join(" and ");
  return `${all} ${names.length === 1 ? "is" : "are"} ready. ${readyWords(growing)}.`;
}

/** The finished scene that took his comment along: it was made after he had sent it. */
export function cameAfter(
  { scenes }: Growing,
  second: number | undefined,
  sent: string | undefined,
): GrowingScene | undefined {
  if (second === undefined || sent === undefined) return undefined;
  const scene = scenes.findLast(({ from }) => second >= from - 1e-6);
  return scene?.state === "ready" && scene.at && Date.parse(scene.at) > Date.parse(sent)
    ? scene
    : undefined;
}
