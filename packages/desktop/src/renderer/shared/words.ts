/** Every name the owner reads for a step, a format, a file or a critic's question. */
import { STEP_IDS, STEP_NAMES } from "@framevise/spec";

const STEPS: Record<string, readonly [name: string, title: string]> = {
  research: ["Research", "Approve the research"],
  concept: ["Storyboard", "Choose the storyboard"],
  // The step, and the gate that it ends in.
  script: ["Animatic", "Approve the animatic"],
  animatic: ["Animatic", "Approve the animatic"],
  look: ["Look", "Approve the look"],
  styleframes: ["Style frames", "Approve the style frames"],
  beat: ["Motion test", "Approve the motion test"],
  film: ["Film", "Approve the finished film"],
  voice: ["Voice", "Approve the voice"],
  package: ["Package", "Approve the package"],
  publish: ["Publish", "Approve publishing"],
  // A new film's six steps have one name each, wherever they are read.
  ...Object.fromEntries(STEP_IDS.map((id) => [id, [STEP_NAMES[id], STEP_NAMES[id]] as const])),
};

/** A slug as words. A name the app does not know is shown as it is written, never hidden. */
export function words(slug: string): string {
  const spaced = slug.replace(/[-_]+/g, " ").trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : slug;
}

/** A film that nobody has named yet is called by its folder, and read as a name all the same. */
export const named = <T extends { film: string; title: string }>(one: T): T =>
  one.title === one.film ? { ...one, title: words(one.film) } : one;

export const stepName = (step: string) => STEPS[step]?.[0] ?? words(step);

export const stepTitle = (step: string) => STEPS[step]?.[1] ?? `Approve: ${words(step)}`;

const FORMATS: Record<string, string> = {
  "16x9": "Wide 16:9",
  "9x16": "Tall 9:16",
  "1x1": "Square 1:1",
  "4x5": "Upright 4:5",
};

export const formatName = (format: string) => FORMATS[format] ?? format;

/** An id that only counts, such as `a` or `option-2`, names nothing: the number says it. */
export function ideaTitle(id: string, number: number): string {
  return /^(?:(?:idea|option|concept)[-_]?)?(?:\d+|[a-z])?$/i.test(id)
    ? `Idea ${number}`
    : words(id);
}

const FILES: Record<string, string> = {
  "concepts.md": "The ideas in full",
  "concept.json": "The details as written",
  "stylesheet.md": "The style",
  "film.json": "Film settings",
  "script.md": "The script",
  "research/inspiration.md": "References",
  "research/subject.md": "The subject",
  "research/audience.md": "The audience",
};

/** A file's heading: what it is, or its own name without folder, ending and dashes. */
export function fileTitle(path: string): string {
  const [name = path, folder] = path.split("/").reverse();
  const stem = name.replace(/(?<=.)\.[^.]+$/, "");
  // A still is named for its format, in a folder named for its picture.
  if (folder && FORMATS[stem]) return `${words(folder)}, ${FORMATS[stem]}`;
  if (FILES[path]) return FILES[path];
  const [, what, format] = /^(.+)[-_](\d+x\d+)$/.exec(stem) ?? [];
  return what && format && FORMATS[format] ? `${words(what)}, ${FORMATS[format]}` : words(stem);
}

/** What the critic doubts, after "The critic doubts". */
const DOUBTS: Record<string, string> = {
  technique: "the technique",
  tension: "the tension",
  bar: "that it can reach its bar",
  real: "that it is real",
  "only this subject": "that only this subject could have it",
  "whose subject": "whose subject it is",
  same: "that it differs from the others",
};

export const doubt = (question: string) => `The critic doubts ${DOUBTS[question] ?? question}`;

/** A time in the film as minutes and seconds. */
export function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * `7 seconds`: how long a clip is, in words. Never rounded up, so that it says what the clock of its
 * player says.
 */
export function lasts(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${whole} ${whole === 1 ? "second" : "seconds"}`;
}

/** `0:17`, and `0:17.5` where he stands between two seconds. */
export const second = (seconds: number): string =>
  Math.abs(seconds - Math.round(seconds)) < 0.05 ? clock(Math.round(seconds)) : moment(seconds, 1);

/** `0:17.00`: minutes and seconds, to `digits` of a second. Never rounded up into the next one. */
export function moment(seconds: number, digits = 2): string {
  const unit = 10 ** digits;
  const whole = Math.floor(Math.max(seconds, 0) * unit + 1e-6);
  const rest = ((whole % (60 * unit)) / unit).toFixed(digits);
  const [second = "0", part] = rest.split(".");
  const written = `${Math.floor(whole / (60 * unit))}:${second.padStart(2, "0")}`;
  return part ? `${written}.${part}` : written;
}
