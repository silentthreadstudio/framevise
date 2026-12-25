/**
 * The polish rounds of a new film: `critique/rounds/<animatic|beat|film>/<n>.json`, judged before
 * its owner is shown the animatic, the motion test or the film, so that he never gets a first try.
 *
 * One real round, 0 and then 1 with its redoing, is enough at the animatic and at the motion test,
 * whatever the scores: what is still weak is told at the next place. The film goes on until every
 * part is at the measure, or two rounds in a row bring nothing more.
 *
 * What is proved is that scenes were scored, redone and compared, never that a score was honest.
 * A scene counts as redone when framevise has since drawn it as it never had: each render's row in
 * the journal names the picture it drew, a hash of the scene's files, so any change in its folder
 * counts, one that nobody sees too. It is counted from version 0: the videos the critique was
 * submitted on, else the first ones assembled at the step. There, a mend drawn after that video and
 * before round 0 counts as round 1's. The journal holds the same rows either way, and the time of
 * the round's file would not tell them apart: mending a typing error in round 0 moves it.
 *
 * An accepted submit journals how many rounds and jobs it stood on, under a key that is no gate's.
 * After an approval, and at each place after a step that was submitted again, a round is wanted
 * that is newer than the last there was. The owner's "changes" frees the gate it was given at, until
 * an earlier step is submitted again. Where he has approved before, his own words are enough for the
 * change he asked for (`asked`), also when it goes through an earlier step; not after a new
 * storyboard or a new pick, which make anew what he approved.
 */
import { createHash } from "node:crypto";
import {
  Drew,
  type Job,
  type Miss,
  POLISH_MEASURE,
  POLISH_PARTS,
  POLISH_WEAKEST,
  type PolishPart,
  PolishPlace,
  PolishRound,
} from "@framevise/spec";
import type { Journal } from "../journal/index.ts";
import { type Inputs, ROUNDS } from "../process/inputs.ts";
import { absence } from "../process/sketches.ts";
import { ANIMATIC, DELIVERABLE_RENDERS } from "./fingerprint.ts";
import { readFilmFile, readFilmJson } from "./read.ts";

/** The most of a round's file that is read. */
const ROUND_MAX_BYTES = 2 ** 20;
/** The most faults of one file a refusal lists. */
const LISTED = 6;

/** By step, what its rounds polish. The critique's submit asks for the film's round 0 alone. */
const PLACES: Record<string, PolishPlace> = {
  script: "animatic",
  beat: "beat",
  critique: "film",
  film: "film",
};
const GATES: Record<PolishPlace, string> = { animatic: "animatic", beat: "beat", film: "film" };
const SAID: Record<PolishPlace, string> = {
  animatic: "the animatic",
  beat: "the motion test",
  film: "the film",
};

/** The steps before each place's own that have a gate: submitted again, they make anew what was judged there. */
const STEPS_BEFORE: Record<PolishPlace, readonly string[]> = {
  animatic: ["research", "concept"],
  beat: ["research", "concept", "script", "styleframes"],
  film: ["research", "concept", "script", "styleframes", "beat"],
};

interface Of {
  slug: string;
  dir: string;
}
type Weak = PolishRound["weakest"][number];

export const polishes = (step: string) => Object.hasOwn(PLACES, step);
const roundFile = (place: PolishPlace, n: number) => `${ROUNDS}${place}/${n}.json`;
const refused = (path: string, message: string): Miss => ({ path, message });

/** The rounds there are from `from` on, up to the first that is missing or cannot be used. */
function readRounds(dir: string, place: PolishPlace, from = 0) {
  const rounds: PolishRound[] = [];
  for (let n = from; ; n++) {
    const path = roundFile(place, n);
    const why = absence(dir, path);
    if (why === "is missing") return { rounds };
    if (why !== undefined) return { rounds, miss: refused(path, `${path} ${why}: write it again`) };
    let value: unknown;
    try {
      value = readFilmJson(dir, path, ROUND_MAX_BYTES);
    } catch (e) {
      const message = `${(e as Error).message}: write it again as one JSON object`;
      return { rounds, miss: refused(path, message) };
    }
    const parsed = PolishRound.safeParse(value);
    const faults = parsed.success
      ? oddities(parsed.data, n)
      : parsed.error.issues.map((i) => `${where(i.path)}${i.message}`);
    if (!parsed.success || faults.length > 0) {
      const more = faults.length - LISTED;
      const all = faults.slice(0, LISTED).join("; ") + (more > 0 ? `; and ${more} more` : "");
      const message = `${path} cannot be used: ${all}. Next: mend that. A round is written like this, with an entry for each part and each weak moment: ${SHAPE}`;
      return { rounds, miss: refused(path, message) };
    }
    rounds.push(parsed.data);
  }
}

/** `scores[2].at: ` */
const where = (path: readonly PropertyKey[]) =>
  path.length === 0
    ? ""
    : `${path.map((p, i) => (typeof p === "number" ? `[${p}]` : `${i ? "." : ""}${String(p)}`)).join("")}: `;

/** What the schema cannot say of a round. */
function oddities(round: PolishRound, n: number): string[] {
  const twice = (all: readonly string[], what: string) =>
    [...new Set(all.filter((name, i) => all.indexOf(name) !== i))].map(
      (name) => `${what} "${name}" stands there twice`,
    );
  return [
    ...(round.round === n ? [] : [`"round" is ${round.round}, and this file is round ${n}`]),
    ...twice(
      round.scores.map((s) => s.part),
      "the part",
    ),
    ...twice(
      round.weakest.map((w) => w.id),
      "the weak moment",
    ),
    ...round.weakest.flatMap((w) =>
      w.from < w.to ? [] : [`"${w.id}" ends at ${w.to} s, before it starts at ${w.from} s`],
    ),
  ];
}

/**
 * A round as it is written. Its scenes are of no film: a session that copies it whole is refused
 * for that.
 */
const EXAMPLE = {
  round: 0,
  by: "viewer",
  beside: null,
  scores: [
    { part: "transitions", score: 5, at: 12, why: "the door is gone and nothing takes its place" },
  ],
  weakest: [
    {
      id: "door-to-street",
      scenes: ["example-door", "example-street"],
      from: 11.5,
      to: 13,
      part: "transitions",
      why: "the door is gone and nothing takes its place",
    },
  ],
  redone: [],
  stop: null,
} satisfies PolishRound;
const SHAPE = JSON.stringify(EXAMPLE);

/** A round written because the owner asked for a change. Its scene is of no film either. */
const askedLike = (n: number) =>
  JSON.stringify({
    ...EXAMPLE,
    round: n,
    by: "maker",
    scores: [],
    weakest: [{ ...EXAMPLE.weakest[0], scenes: ["example-street"] }],
    stop: "asked",
    cause: { why: "make the street a little darker" },
  });

/** A filled `redone` entry for a weak moment. */
const redoneLike = (id: string) =>
  JSON.stringify({
    id,
    change: "the light in the door stays and becomes the street lamp",
    kept: "new",
    why: "one thing now lives through the cut",
  });

/** `a`, `a and b`, `a, b and c`. */
const listed = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** `"turn" (scene b1, 1 to 2.5 s: it slides)` */
const told = (w: Weak) =>
  `"${w.id}" (scene${w.scenes.length > 1 ? "s" : ""} ${listed(w.scenes)}, ${w.from} to ${w.to} s: ${w.why})`;

/** The commands that make what is judged, once `scenes` have changed. */
const make = (place: PolishPlace, scenes: readonly string[]) => {
  const render = `framevise render ${scenes.length === 1 ? scenes[0] : "all"}`;
  const only = place === "beat" ? ` --beat ${scenes[0]}` : "";
  return `${render}, framevise mix${only} when it has sound, framevise assemble${only}`;
};

/** How the next round comes to be, from the weak moments of `last`. */
const nextRound = (place: PolishPlace, last: PolishRound) => {
  const scenes = [...new Set(last.weakest.flatMap((w) => w.scenes))];
  return (
    `redo ${listed(last.weakest.map(told))}; run ${make(place, scenes)}; let a new viewer compare ` +
    `old and new and score it again; then write ${roundFile(place, last.round + 1)} with the new ` +
    `scores, the new weakest moments and a "redone" entry for each moment you redid, such as ` +
    redoneLike(last.weakest[0]?.id ?? "")
  );
};

/** What a round leaves out: a part, a weak moment, or a scene the film has. */
function gaps(
  place: PolishPlace,
  round: PolishRound,
  scenes: ReadonlySet<string> | undefined,
  drawn: ReadonlySet<string>,
): Miss[] {
  const path = roundFile(place, round.round);
  const misses: Miss[] = [];
  const parts = POLISH_PARTS[place].filter((p) => !round.scores.some((s) => s.part === p));
  if (parts.length > 0) {
    const entry = { ...EXAMPLE.scores[0], part: parts[0] };
    const message =
      `${path} has no score for ${listed(parts)}. Next: add to "scores" an entry for each, with ` +
      `the second and the reason, such as ${JSON.stringify(entry)}`;
    misses.push(refused(path, message));
  }
  if (round.weakest.length !== POLISH_WEAKEST) {
    const message =
      `${path} names ${round.weakest.length} weak moments, and a round names the three weakest. ` +
      `Next: write three in "weakest", each such as ${JSON.stringify(EXAMPLE.weakest[0])}`;
    misses.push(refused(path, message));
  }
  return [...misses, ...strangers(place, round, scenes, drawn)];
}

/** Whether a round scores every part and names three weak moments: one of his words alone does not. */
const whole = (place: PolishPlace, round: PolishRound) =>
  gaps(place, round, undefined, new Set()).length === 0;

/** The scenes a round names that the film never had. */
function strangers(
  place: PolishPlace,
  round: PolishRound,
  scenes: ReadonlySet<string> | undefined,
  drawn: ReadonlySet<string>,
): Miss[] {
  // One the film once had and has no more was taken out since: that is not a wrong name.
  const unknown = scenes
    ? [...new Set(round.weakest.flatMap((w) => w.scenes))].filter(
        (id) => !scenes.has(id) && !drawn.has(id),
      )
    : [];
  if (!scenes || unknown.length === 0) return [];
  const path = roundFile(place, round.round);
  const message =
    `${path} names ${listed(unknown.map((id) => `"${id}"`))} in "weakest", and the film has no ` +
    `such scene. Next: write the scene's id from film.json: ${[...scenes].join(", ")}. For ` +
    `example "scenes": ["${[...scenes][0]}"]`;
  return [refused(path, message)];
}

/** What the score of a part must reach: the fixed measure, or a better film's score beside it. */
const measureOf = (round: PolishRound, score: PolishRound["scores"][number]) =>
  Math.max(POLISH_MEASURE, (round.beside ? score.beside : undefined) ?? 0);

/** The scores of a round that count at `place`. */
const counting = (place: PolishPlace, round: PolishRound) =>
  round.scores.filter((s) => s.part === "other" || POLISH_PARTS[place].includes(s.part));

const belowMeasure = (place: PolishPlace, round: PolishRound) =>
  counting(place, round).flatMap((s) =>
    s.score < measureOf(round, s) ? [`${s.part} has ${s.score} of ${measureOf(round, s)}`] : [],
  );

/** The parts the last two rounds brought above their best score before both. */
function raised(place: PolishPlace, rounds: readonly PolishRound[]): PolishPart[] | undefined {
  if (rounds.length < 3) return undefined;
  const best = (of: readonly PolishRound[]) => {
    const scores = new Map<PolishPart, number>();
    for (const { part, score } of of.flatMap((round) => counting(place, round))) {
      scores.set(part, Math.max(score, scores.get(part) ?? 0));
    }
    return scores;
  };
  const now = best(rounds.slice(-2));
  return [...best(rounds.slice(0, -2))].flatMap(([part, before]) =>
    (now.get(part) ?? 0) > before ? [part] : [],
  );
}

const STEP_SAID: Record<string, string> = {
  research: "research (the idea)",
  concept: "concept (the storyboard)",
  script: "script (the animatic)",
  styleframes: "styleframes (the look)",
  beat: "beat (the motion test)",
};
/** The steps the cause may lie in at `place`, and one written out. */
const causeAt = (place: PolishPlace) => {
  const cause =
    place === "animatic"
      ? { step: "concept", why: "the storyboard never says what the door is for" }
      : { step: "script", why: "nothing lives through the cuts, so no join holds" };
  const steps = STEPS_BEFORE[place].map((step) => STEP_SAID[step]).join(", ");
  return (
    `the step where the cause lies, one of ${steps}, such as "cause": ${JSON.stringify(cause)}. ` +
    "Then ask the owner whether to go back there"
  );
};
const HIS_WORDS = '"cause": {"why": "show me now, I have ten minutes"}';

/** Why the rounds may not end at the last one; `rounds` are those since the last approval. */
function ending(place: PolishPlace, rounds: readonly PolishRound[]): Miss[] {
  const last = rounds.at(-1) as PolishRound;
  const path = roundFile(place, last.round);
  const say = (message: string) => [refused(path, message)];
  if (last.stop === "asked" && !last.cause) {
    return say(
      `${path} stops because the owner asked, without his words. Next: add them, such as ` +
        `${HIS_WORDS}. If he did not ask, write "stop": null`,
    );
  }
  const step = last.cause?.step;
  if (last.stop === "no gain" && !(step && STEPS_BEFORE[place].includes(step))) {
    const which = step ? `names ${step}, which does not come before ${SAID[place]}` : "has no step";
    return say(
      `${path} stops with "no gain", and its "cause" ${which}. Next: write ${causeAt(place)}`,
    );
  }
  if (place !== "film" || last.stop === "asked") return [];

  const below = belowMeasure(place, last);
  const up = raised(place, rounds);
  const goOn = `go on: ${nextRound(place, last)}`;
  if (!last.stop) {
    const what = `${path} has no "stop", so polishing the film is not finished`;
    if (below.length === 0) {
      return say(
        `${what}. Every part is at the measure. Next: write in it "stop": "at the measure"`,
      );
    }
    const now = `. Or, if the owner asked to see it now: "stop": "asked" with his words, ${HIS_WORDS}`;
    if (up?.length === 0) {
      return say(
        `${what}. The last two rounds raised no part. Next: write in it "stop": "no gain" and ` +
          causeAt(place) +
          now,
      );
    }
    return say(`${what}: ${below.join(", ")}. Next: ${goOn}${now}`);
  }
  if (last.stop === "at the measure") {
    if (below.length === 0) return [];
    return say(`${path} stops "at the measure", but ${below.join(", ")}. Next: ${goOn}`);
  }
  if (!up) {
    return say(
      `${path} stops with "no gain" too early: that takes two rounds in a row that raise ` +
        `nothing. Next: take the "stop" out and ${goOn}`,
    );
  }
  if (up.length > 0) {
    return say(
      `${path} stops with "no gain", but the last two rounds raised ${listed(up)} above the best ` +
        `score before them. Next: take the "stop" out and ${goOn}`,
    );
  }
  return [];
}

/** Whether a video framevise made is one that `place` judges. */
const judges = (place: PolishPlace, path: string) =>
  path.endsWith(".mp4") &&
  (place === "beat"
    ? /(?:^|\/)renders\/[^/]+$/.test(path) && !path.startsWith(`${DELIVERABLE_RENDERS}/`)
    : path.startsWith(`${place === "film" ? DELIVERABLE_RENDERS : ANIMATIC}/`));

/**
 * Reads the film's jobs in order, and tells of each which scene it was the first to draw so, or
 * that it was the first to sound so. One change drawn in each format is one version: once a round
 * is `closed`, a format that did not follow in it only catches up with its next drawing.
 */
function history(place: PolishPlace) {
  /** By what is made (a scene, or the sound) and by format, each version there was. */
  const known = new Map<string, Map<string, Set<string>>>();
  /** What was made anew since the last closed round, and in which formats. */
  let since = new Map<string, Set<string>>();
  const behind = new Set<string>();
  const anew = (what: string, format: string, version: string) => {
    const formats = known.get(what) ?? new Map<string, Set<string>>();
    known.set(what, formats);
    const versions = formats.get(format) ?? new Set();
    formats.set(format, versions);
    const fresh = versions.size > 0 && !versions.has(version);
    versions.add(version);
    if (!fresh) return false;
    since.set(what, (since.get(what) ?? new Set()).add(format));
    return !behind.delete(`${what} ${format}`);
  };
  return {
    read: (job: Job): { scene?: string; sound: boolean } => {
      if (job.status !== "done") return { sound: false };
      const of = Drew.safeParse(job.drew).data?.of;
      const drew = of && anew(of.beat, of.format, of.picture);
      const heard = (job.made ?? []).filter(
        // No scene has an empty id.
        ({ path, from }) => from?.sound && judges(place, path) && anew("", path, from.sound),
      );
      return { ...(of && drew ? { scene: of.beat } : {}), sound: heard.length > 0 };
    },
    /** Version 0 is there, in every format it is judged in. */
    started: () => {
      since = new Map();
    },
    closed: () => {
      for (const [what, formats] of since) {
        for (const format of known.get(what)?.keys() ?? []) {
          if (!formats.has(format)) behind.add(`${what} ${format}`);
        }
      }
      since = new Map();
    },
  };
}

/** The parts a new sound alone can mend: what is heard, and what a voice says. */
const HEARD = new Set<PolishPart>(["sound", "argument"]);

/** What each round calls redone and framevise never drew in another way since the one before it. */
function undrawn(
  journal: Journal,
  slug: string,
  place: PolishPlace,
  rounds: readonly PolishRound[],
  scenes: ReadonlySet<string> | undefined,
): Miss[] {
  const jobs = journal.jobs(slug);
  const { read, started, closed } = history(place);
  let at = 0;
  const start = version0(journal, slug, place, jobs);
  for (; at < Math.min(start, jobs.length); at++) read(jobs[at] as Job);
  started();
  for (const [i, round] of rounds.entries()) {
    const before = rounds[i - 1];
    if (!before) continue;
    const claimed = new Set(round.redone?.map((r) => r.id));
    let left = before.weakest.filter(
      (w) => claimed.has(w.id) && w.scenes.every((id) => scenes?.has(id) !== false),
    );
    for (; left.length > 0 && at < jobs.length; at++) {
      const { scene, sound } = read(jobs[at] as Job);
      left = left.filter(
        (w) => !(scene && w.scenes.includes(scene)) && !(sound && HEARD.has(w.part)),
      );
    }
    if (left.length === 0) {
      closed();
      continue;
    }
    const path = roundFile(place, round.round);
    const ids = [...new Set(left.flatMap((w) => w.scenes))];
    const since =
      before.round === 0 && place !== "film"
        ? `since ${SAID[place]} was first assembled, which is what round 0 judges`
        : `since round ${before.round}`;
    const message =
      `${path} says that ${listed(left.map(told))} ${left.length > 1 ? "were" : "was"} redone, but ` +
      `framevise has drawn ${ids.length > 1 ? "scenes" : "scene"} ${listed(ids)} in no other way ` +
      `${since}. Next: change ${left.length > 1 ? "them" : "it"}; run ${make(place, ids)}; compare ` +
      `old and new, and write in "redone" what you changed and which one stays, such as ` +
      redoneLike(left[0]?.id ?? "");
    return [refused(path, message)];
  }
  return [];
}

/** The key under which a submit's rounds are journaled: no gate has it. */
const keyOf = (slug: string, step: string) => `${slug}.${step}-polish`;

interface Stood {
  seq: number;
  /** The number of its last round; none when it had none. */
  round?: number;
  /** How many jobs the film had. */
  jobs: number;
  /** Round 0 of the film as the critique was submitted with it. */
  judged?: string;
}

/** What each accepted submit of a step kept, oldest first. */
const kept = (journal: Journal, slug: string, steps: readonly string[]) =>
  journal
    .approvals(slug)
    .flatMap(({ seq, record }) =>
      record.what === "submitted" && steps.some((step) => record.gate_id === keyOf(slug, step))
        ? [{ seq, inputs: record.inputs }]
        : [],
    );

/** What each accepted submit of `step` stood on, oldest first. */
const stood = (journal: Journal, slug: string, step: string): Stood[] =>
  kept(journal, slug, [step]).map(({ seq, inputs }) => {
    const { round, jobs, judged } = inputs;
    return {
      seq,
      jobs: Number(jobs),
      ...(round === undefined ? {} : { round: Number(round) }),
      ...(judged === undefined ? {} : { judged }),
    };
  });

const stepOf = (place: PolishPlace) => (place === "animatic" ? "script" : place);

/** When the gate of `place` was last approved; 0 when it never was. */
const approvedAt = (journal: Journal, slug: string, place: PolishPlace): number =>
  journal
    .decisions(slug)
    .findLast((d) => d.gate_id === `${slug}.${GATES[place]}` && d.decision.verdict === "approve")
    ?.seq ?? 0;

/** What the submit behind the last approval of `place` stood on. */
const approvedOn = (journal: Journal, slug: string, place: PolishPlace): Stood | undefined =>
  stood(journal, slug, stepOf(place)).findLast((s) => s.seq < approvedAt(journal, slug, place));

/**
 * The number of the round the next one of `place` answers: the last its approval stood on, or the
 * last there was when an earlier step was submitted again. Undefined while its first loop runs.
 */
function answers(journal: Journal, slug: string, place: PolishPlace) {
  const own = approvedOn(journal, slug, place);
  const back = kept(journal, slug, STEPS_BEFORE[place]).findLast(
    ({ inputs }) => inputs[place] !== undefined,
  );
  if (back && back.seq > (own?.seq ?? 0)) return Number(back.inputs[place]);
  return own?.round;
}

/**
 * Whether the owner's words alone are a round of `place`: he approved it before, and what he saw
 * there was not made anew since, by another storyboard or, where the look is worn, another pick.
 */
function wordsDo(journal: Journal, slug: string, place: PolishPlace): boolean {
  const at = approvedAt(journal, slug, place);
  if (at === 0) return false;
  const retold = journal.submissions(slug).some((s) => s.seq > at && s.stage.id === "concept");
  const repicked =
    STEPS_BEFORE[place].includes("styleframes") &&
    journal
      .decisions(slug)
      .some(
        (d) =>
          d.seq > at && d.gate_id === `${slug}.styleframes` && d.decision.verdict === "approve",
      );
  return !retold && !repicked;
}

/**
 * How many of the jobs came before anything of `place` was redone. A step back moves it nowhere: a
 * new animatic is drawn before it is submitted, and what it drew anew counts.
 */
function version0(
  journal: Journal,
  slug: string,
  place: PolishPlace,
  jobs: readonly Job[],
): number {
  const own =
    approvedOn(journal, slug, place) ??
    (place === "film" ? stood(journal, slug, "critique").at(-1) : undefined);
  if (own) return own.jobs;
  // A scene's own video of the animatic is no motion test.
  const from = place === "beat" ? (stood(journal, slug, "script")[0]?.jobs ?? 0) : 0;
  const first = jobs.findIndex(
    (j, i) => i >= from && j.status === "done" && j.made?.some((f) => judges(place, f.path)),
  );
  return first < 0 ? jobs.length : first + 1;
}

/** Whether the owner sent this gate back, and no earlier step was submitted again since. */
function sentBack(journal: Journal, slug: string, place: PolishPlace): boolean {
  const answer = journal.decisions(slug).findLast((d) => d.gate_id === `${slug}.${GATES[place]}`);
  if (answer?.decision.verdict !== "changes") return false;
  return !journal
    .submissions(slug)
    .some(({ seq, stage }) => seq > answer.seq && STEPS_BEFORE[place].includes(stage.id));
}

/** The ids of the film's scenes; undefined when `film.json` does not say them. */
function scenesOf(dir: string): ReadonlySet<string> | undefined {
  try {
    const { beats } = readFilmJson(dir, "film.json") as { beats: { id: string }[] };
    return new Set(beats.map((b) => b.id));
  } catch {
    return undefined;
  }
}

/** What the polish rounds lack for `step` to be submitted; nothing for a step without rounds. */
export function polishMisses(journal: Journal, { slug, dir }: Of, step: string): Miss[] {
  const place = PLACES[step];
  if (!place) return [];
  const first = step === "critique";
  if (!first && sentBack(journal, slug, place)) return [];
  const before = first ? undefined : answers(journal, slug, place);
  const words = before !== undefined && wordsDo(journal, slug, place);
  const from = before ?? 0;
  const { rounds: all, miss } = readRounds(dir, place, from);
  const rounds = first ? all.slice(0, 1) : all;
  if (miss && !(first && rounds.length > 0)) return [miss];
  const start = rounds[0];
  if (!start) return [noRound(dir, place, from, first)];

  const scenes = scenesOf(dir);
  const drawn = new Set(
    journal.jobs(slug).flatMap((j) => Drew.safeParse(j.drew).data?.of?.beat ?? []),
  );
  const last = rounds.at(-1) as PolishRound;
  // The change he asked for once he had approved: his words are its round.
  if (words && rounds.length > 1 && last.stop === "asked" && last.cause) {
    return strangers(place, last, scenes, drawn);
  }
  // The round an accepted submit stood on is done with, and may hold his words alone.
  const lacking = rounds
    .slice(before === undefined ? 0 : 1)
    .flatMap((r) => gaps(place, r, scenes, drawn));
  if (lacking.length > 0 || first) return lacking;
  const { judged } =
    (step === "film" && from === 0 && stood(journal, slug, "critique").at(-1)) || {};
  if (judged !== undefined && judged !== JSON.stringify(start)) {
    const path = roundFile(place, 0);
    const message =
      `${path} changed since the critique was submitted with it. Next: put it back as it was, ` +
      `and write what was found since in ${roundFile(place, 1)}. It was: ${judged}`;
    return [refused(path, message)];
  }
  const wish = before !== undefined && !whole(place, start);
  if (rounds.length === 1) {
    const path = roundFile(place, from + 1);
    if (wish) return [refused(path, afterWords(place, from + 1, words))];
    const why = before === undefined ? "a first try" : "it again without a new round";
    const message =
      `${path} is missing: the weakest moments of round ${from} were not redone, and the owner is ` +
      `never shown ${why}. Next: ${nextRound(place, start)}` +
      (words
        ? `. Or, if he asked for the change himself, write only his words: ${askedLike(from + 1)}`
        : start.stop === "asked"
          ? ". If he wants to see it now, tell him where the video lies; the gate opens after one round"
          : "");
    return [refused(path, message)];
  }
  const untold = rounds.slice(1).flatMap((round, i) => {
    // What he asked for was done before his words were written.
    if (wish && i === 0) return [];
    const claimed = new Set(round.redone?.map((r) => r.id));
    const left = (rounds[i] as PolishRound).weakest.filter((w) => !claimed.has(w.id));
    if (left.length === 0) return [];
    const path = roundFile(place, round.round);
    const message =
      `${path} says nothing of ${listed(left.map(told))}, which round ${round.round - 1} named ` +
      `weak. Next: redo ${left.length > 1 ? "each" : "it"} if you did not, and add to "redone" an ` +
      `entry for ${left.length > 1 ? "each" : "it"}, such as ${redoneLike(left[0]?.id ?? "")}`;
    return [refused(path, message)];
  });
  const undone = [...untold, ...undrawn(journal, slug, place, rounds, scenes)];
  // What to do after the last round is told once that round was really done.
  return undone.length > 0 ? undone : ending(place, wish ? rounds.slice(1) : rounds);
}

/** How a round `n` is judged whole. */
const judge = (place: PolishPlace, n: number) =>
  `with ${SAID[place]} assembled, let a new viewer score it and write round ${n}: for each part (` +
  `${POLISH_PARTS[place].join(", ")}) a score from 1 to 10, the second and the reason, and the ` +
  "three weakest moments";

/** Why round `n` is wanted after one of the owner's words alone, which named nothing to redo. */
function afterWords(place: PolishPlace, n: number, words: boolean): string {
  const why =
    `${roundFile(place, n)} is missing: round ${n - 1} was sent on already, and what changed ` +
    "since needs a round of its own. Next: ";
  return words
    ? `${why}change what the owner asked for; run ${make(place, ["<scene>"])}; then write only his ` +
        `words: ${askedLike(n)}. If he asked for nothing, then ${judge(place, n)}`
    : `${why}${judge(place, n)}. One entry of each, filled in: ` +
        JSON.stringify({ ...EXAMPLE, round: n });
}

/** What the last scored round of the place before `place` named weak, for the next one to look at. */
function stillWeak(dir: string, place: PolishPlace): string {
  const before = PolishPlace.options[PolishPlace.options.indexOf(place) - 1];
  if (!before) return "";
  const weak = readRounds(dir, before).rounds.findLast((r) => whole(before, r))?.weakest ?? [];
  if (weak.length === 0) return "";
  return `Still weak in the last round of ${SAID[before]}, so look there too: ${listed(weak.map(told))}. `;
}

/** The refusal where the first round wanted is not there. */
function noRound(dir: string, place: PolishPlace, n: number, first: boolean): Miss {
  const path = roundFile(place, n);
  if (n > 0) {
    const message =
      `${path} is missing: ${SAID[place]} was sent on with it, and the next round ` +
      `answers it. Next: put it back, then write ${roundFile(place, n + 1)}`;
    return refused(path, message);
  }
  const then = first
    ? "The three are redone at the film step"
    : `Then redo those three and write ${roundFile(place, 1)}: the owner is never shown a first try`;
  const message =
    `${path} is missing: nobody has judged ${SAID[place]} yet. Next: ${judge(place, 0)}. ` +
    `${then}. ${stillWeak(dir, place)}One entry of each, filled in: ${SHAPE}`;
  return refused(path, message);
}

/**
 * Journals what a submit just taken stood on, and the rounds of later steps that judged what it now
 * makes anew. A film whose engine stopped before it has none.
 */
export function keepPolish(journal: Journal, { slug, dir }: Of, step: string): void {
  const place = PLACES[step];
  const inputs: Inputs = {};
  if (place) {
    const { rounds } = readRounds(dir, place, answers(journal, slug, place) ?? 0);
    const last = rounds.at(-1);
    if (last) inputs.round = String(last.round);
    if (step === "critique" && rounds[0]) inputs.judged = JSON.stringify(rounds[0]);
  }
  for (const later of PolishPlace.options) {
    if (!STEPS_BEFORE[later].includes(step)) continue;
    const last = readRounds(dir, later).rounds.at(-1);
    if (last) inputs[later] = String(last.round);
  }
  if (!place && Object.keys(inputs).length === 0) return;
  inputs.jobs = String(journal.jobs(slug).length);
  journal.appendApproval(slug, { gate_id: keyOf(slug, step), what: "submitted", inputs });
}

/** Why a round of `step` cannot be used, which lets nothing it names move. */
export const roundFault = (dir: string, step: "beat" | "film"): Miss[] => {
  const { miss } = readRounds(dir, step);
  return miss ? [miss] : [];
};

/** The scenes a round of `step` names as weak, which may move there. */
export function polishedScenes(dir: string, step: "beat" | "film"): ReadonlySet<string> {
  return new Set(readRounds(dir, step).rounds.flatMap((r) => r.weakest.flatMap((w) => w.scenes)));
}

/** Each round of `step` by its bytes, so that one edited while its gate waits is noticed. */
export function roundInputs(dir: string, step: string): Inputs {
  const place = PLACES[step];
  const inputs: Inputs = {};
  for (let n = 0; place; n++) {
    const path = roundFile(place, n);
    if (absence(dir, path) !== undefined) break;
    try {
      const bytes = readFilmFile(dir, path, ROUND_MAX_BYTES);
      inputs[path] = createHash("sha256").update(bytes).digest("hex");
    } catch {
      // What may not be read is as good as missing.
      break;
    }
  }
  return inputs;
}
