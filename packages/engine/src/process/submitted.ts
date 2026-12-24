/**
 * Where small text is seen and not read in what a step submitted, told to the owner before he
 * approves: the gate page and the room both ask here.
 *
 * A submit records only a hash of each scene's areas (`hashes.ts`), so the areas are read from
 * `beat.json` now and a scene's are listed only when they hash to what was recorded. One whose
 * areas do not is named and nothing of it is listed. So is one with an area that cannot be placed:
 * every scene with areas is listed whole or named, never passed over.
 */
import { createHash } from "node:crypto";
import { posix } from "node:path";
import {
  Box,
  EXCUSED_MAX,
  type ExcusedArea,
  FormatId,
  type RoomExcused,
  Slug,
  type StyleframeMoment,
  type Submission,
} from "@framevise/spec";
import { placedAreas } from "../checks/reading.ts";
import { printable } from "../client/registry.ts";
import { toFrame } from "../cues/index.ts";
import { type FilmFolder, readFilm, readFilmJson } from "../film/read.ts";
import type { Journal } from "../journal/index.ts";
import { approvalsOf, type Inputs } from "./inputs.ts";

/** The steps whose approval records the areas; `AREAS_READ_BY` in `hashes.ts` names them too. */
const WITH_AREAS = new Set(["styleframes", "beat", "film"]);

/** The name a scene's areas are recorded under, up to the command that reads them. */
const recordedAs = (scene: string) => `scene ${scene}'s areas, `;
const ANY_RECORDED = /^scene (\S+)'s areas, /;

/** As `hashes.ts` hashes a scene's areas; a test holds the two to each other. */
const hashOf = (areas: unknown) =>
  createHash("sha256")
    .update(
      JSON.stringify(areas, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
          : v,
      ),
    )
    .digest("hex");

/** The most areas the engine's rule is asked about: past it, they are wide without measuring. */
const MEASURED_MAX = 200;

const REASON_MAX = 160;
const NAME_MAX = 80;

/** One printable line of at most `max` characters. */
function line(value: string, max: number): string {
  const all = [...printable(value.replace(/\s+/g, " ").trim())];
  return all.length > max ? `${all.slice(0, max - 1).join("")}…` : all.join("");
}

const nameOf = (id: string, title: unknown) => {
  if (typeof title === "string" && title.trim()) return line(title, NAME_MAX);
  const spaced = id.replace(/[-_]+/g, " ").trim();
  return line(spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : id, NAME_MAX);
};

interface Size {
  w: number;
  h: number;
}

/** A box in the words the owner would use: which part of the picture, and about how much. */
export function whereWords(box: Box, { w, h }: Size): string {
  const [x0, y0] = [Math.min(w, box.x), Math.min(h, box.y)];
  const [x1, y1] = [Math.min(w, box.x + box.w), Math.min(h, box.y + box.h)];
  const share = ((x1 - x0) * (y1 - y0)) / (w * h);
  if (share >= 0.97) return "the whole picture";
  if (share >= 0.85) return "almost the whole picture";
  const much =
    share >= 0.7
      ? "about three quarters of the picture"
      : share >= 0.58
        ? "about two thirds of the picture"
        : share >= 0.42
          ? "about half of the picture"
          : share >= 0.29
            ? "about a third of the picture"
            : share >= 0.18
              ? "about a quarter of the picture"
              : share >= 0.14
                ? "about a sixth of the picture"
                : share >= 0.07
                  ? "about a tenth of the picture"
                  : "a small part of the picture";
  // Where its centre lies: the middle is the fifth around the picture's own.
  const third = (at: number, of: number) => (at < of * 0.4 ? 0 : at > of * 0.6 ? 2 : 1);
  const across = third((x0 + x1) / 2, w);
  const down = third((y0 + y1) / 2, h);
  const vertical = ["top", "middle", "bottom"][down] as string;
  const horizontal = ["left", "", "right"][across] as string;
  const place =
    down === 1
      ? horizontal
        ? `${horizontal} side`
        : "middle"
      : horizontal
        ? `${down === 0 ? "upper" : "lower"} ${horizontal}`
        : vertical;
  return `${place}, ${much}`;
}

interface Scene {
  id: string;
  dir: string;
  title?: unknown;
}

/** A read that may fail: a film being edited, or a hostile one, must not break the page. */
function read(dir: string, path: string): Record<string, unknown> | undefined {
  try {
    const value = readFilmJson(dir, path);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** What the owner's decision on the gate is, or will be, held to. */
function heldTo(journal: Journal, slug: string, gate: string): { inputs?: Inputs; open: boolean } {
  const found = journal.gates(slug).find((g) => g.gate_id === gate);
  const approved = found?.status === "decided" && found.decision.verdict === "approve";
  const { recorded, submitted } = approvalsOf(journal, slug, gate);
  const inputs = approved ? recorded : submitted?.inputs;
  return { ...(inputs ? { inputs } : {}), open: found?.status === "pending" };
}

/**
 * What `stage` submitted that no one has to read, or undefined when there is nothing to say.
 * `moments` are the styleframe plan's, to say which stills an area is up in.
 */
export function excusedIn(
  journal: Journal,
  film: { slug: string; dir: string },
  stage: Submission,
  moments?: readonly StyleframeMoment[],
): RoomExcused | undefined {
  if (!WITH_AREAS.has(stage.id) || !stage.gate) return undefined;
  const spec = read(film.dir, "film.json");
  const beats: unknown[] = Array.isArray(spec?.beats) ? spec.beats : [];
  const scenes = beats.filter((ref): ref is Scene => {
    const { id, dir } = (ref ?? {}) as Partial<Scene>;
    return Slug.safeParse(id).success && typeof dir === "string";
  });
  const sizes = sizesOf(spec?.formats);
  const { inputs, open } = heldTo(journal, film.slug, `${film.slug}.${stage.gate}`);
  // A record that names no area at all was made before areas were: an approval of then says
  // nothing of them, and a gate that waits was not submitted with any.
  const aware = Object.keys(inputs ?? {}).some((name) => ANY_RECORDED.test(name));
  if (!aware && !open) return undefined;

  const none = hashOf([]);
  const changed: string[] = [];
  const listed: { scene: Scene; areas: unknown[] }[] = [];
  for (const scene of scenes) {
    const beat = read(film.dir, posix.join(scene.dir, "beat.json"));
    const areas = beat?.glanceAreas ?? [];
    const prefix = recordedAs(scene.id);
    const was = Object.entries(inputs ?? {}).find(([name]) => name.startsWith(prefix))?.[1];
    const same = beat !== undefined && was === hashOf(areas);
    const list: unknown[] | undefined = Array.isArray(areas) ? areas : undefined;
    if (same && list?.every((area) => placeable(area, sizes))) {
      if (list.length > 0) listed.push({ scene, areas: list });
    }
    // With no record of a scene, one that names no area has nothing to tell.
    else if (was !== undefined || (beat !== undefined && list?.length !== 0)) {
      changed.push(nameOf(scene.id, scene.title));
    }
  }
  // A scene the record gave areas and the film no longer names.
  for (const [name, hash] of Object.entries(inputs ?? {})) {
    const id = ANY_RECORDED.exec(name)?.[1];
    if (id && hash !== none && !scenes.some((s) => s.id === id))
      changed.push(nameOf(id, undefined));
  }
  const told: Pick<RoomExcused, "changed" | "uncompared"> =
    changed.length > 0 ? { changed, ...(aware ? {} : { uncompared: true }) } : {};
  if (listed.length === 0) return changed.length > 0 ? { areas: [], ...told } : undefined;

  let folder: FilmFolder | undefined;
  // A film another made may name thousands, and the rule compares each with every other.
  if (listed.reduce((sum, s) => sum + s.areas.length, 0) <= MEASURED_MAX) {
    try {
      folder = readFilm(film.dir);
    } catch {
      folder = undefined;
    }
  }
  const { areas, wide } = measured(folder, { sizes, fps: spec?.fps }, scenes, listed, moments);
  // Wide ones first, so that none of them is among those past the most listed.
  areas.sort((a, b) => Number(b.wide) - Number(a.wide));
  if (areas.length === 0 && changed.length === 0) return undefined;
  return {
    areas: areas.slice(0, EXCUSED_MAX),
    ...(areas.length > EXCUSED_MAX ? { more: areas.length - EXCUSED_MAX } : {}),
    ...(wide ? { wide: true as const } : {}),
    ...told,
  };
}

/** The formats of the film with a size to place a box in: a film file being edited may lack it. */
function sizesOf(formats: unknown): Map<FormatId, Size> {
  return new Map(
    Object.entries(Object(formats) as Record<string, Partial<Size> | null>).flatMap(
      ([format, size]): [FormatId, Size][] => {
        const { w, h } = size ?? {};
        const sized = Number.isFinite(w) && Number.isFinite(h) && Number(w) > 0 && Number(h) > 0;
        const id = FormatId.safeParse(format);
        return id.success && sized ? [[id.data, { w, h } as Size]] : [];
      },
    ),
  );
}

/** Whether each box the area names, one at least, can be told in its format. */
function placeable(area: unknown, sizes: Map<FormatId, Size>): boolean {
  const boxes = Object.entries(Object((area as { box?: unknown } | null)?.box));
  return (
    boxes.length > 0 &&
    boxes.every(([format, box]) => sizes.has(format as FormatId) && Box.safeParse(box).success)
  );
}

/** Whether the engine's own rule calls the areas of `folder` wide in `format`. */
const isWide = (folder: FilmFolder, format: FormatId) =>
  placedAreas(folder, format).said.some((f) => f.note === "much is left out");

/** `folder` with the areas of `scene` alone, its times still those of the whole film. */
function only(folder: FilmFolder, scene: string): FilmFolder {
  const beats = Object.fromEntries(
    Object.entries(folder.beats).map(([id, beat]) => {
      if (id === scene) return [id, beat];
      const { glanceAreas: _, ...rest } = beat;
      return [id, rest];
    }),
  );
  return { ...folder, beats };
}

/**
 * Each listed area in each format it has a box for. Where the film cannot be read as a whole, or
 * is not asked about, how much is left out is not told, so it counts as wide.
 */
function measured(
  folder: FilmFolder | undefined,
  film: { sizes: Map<FormatId, Size>; fps: unknown },
  scenes: readonly Scene[],
  listed: readonly { scene: Scene; areas: unknown[] }[],
  moments: readonly StyleframeMoment[] | undefined,
): { areas: ExcusedArea[]; wide: boolean } {
  const out: ExcusedArea[] = [];
  let wide = false;
  const fps = typeof film.fps === "number" ? film.fps : 0;
  for (const [format, size] of film.sizes) {
    const whole = folder ? isWide(folder, format) : true;
    const placed = folder && moments ? placedAreas(folder, format).areas : [];
    for (const { scene, areas } of listed) {
      const own = folder ? isWide(only(folder, scene.id), format) : true;
      const before = scenes.slice(0, scenes.indexOf(scene));
      const start = before.reduce((sum, s) => sum + Number((s as { dur?: unknown }).dur), 0);
      for (const [index, area] of areas.entries()) {
        const { box, glance } = (area ?? {}) as { box?: unknown; glance?: unknown };
        const parsed = Box.safeParse((box as Record<string, unknown> | undefined)?.[format]);
        if (!parsed.success) continue;
        const at = parsed.data;
        const up = placed.find((p) => p.beat === scene.id && p.index === index);
        const seen = up
          ? (moments ?? []).filter((m) => {
              const frame = toFrame(start, fps) + toFrame(m.t, fps);
              return m.beat === scene.id && up.from <= frame && frame < up.to;
            })
          : [];
        out.push({
          scene: scene.id,
          name: nameOf(scene.id, scene.title),
          format,
          where: whereWords(at, size),
          reason: line(typeof glance === "string" ? glance : "", REASON_MAX),
          wide: own,
          box: at,
          ...(seen.length > 0 ? { moments: seen.map((m) => m.id) } : {}),
        });
        wide ||= own || whole;
      }
    }
  }
  return { areas: out, wide };
}
