/**
 * What the plan and the tests of a showpiece have to say before the user sees them. None of it is
 * about taste: only that something changes in the picture, and that the hardest parts were tried.
 */
import type { Miss, Sheet, SheetMoment } from "@framevise/spec";

/** So many moments in a row without anything new are one long shot. */
const STILL = 3;

const NEW =
  '"new": "We are down in the grass now, and it is evening.", "newIn": ["camera", "light"]';

const listed = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/** A moment by its number in the plan and its title. */
const called = (moments: readonly Pick<SheetMoment, "title">[], at: number) =>
  `${at + 1} "${moments[at]?.title}"`;

/** What is missing in the plan of a showpiece. */
export function planLacks({ moments = [] }: Sheet): Miss[] {
  const misses: Miss[] = [];
  const names = (ats: readonly number[]) => listed(ats.map((at) => called(moments, at)));
  // The first one has nothing before it, so all of it is new.
  const unsaid = moments.flatMap((one, i) => (i > 0 && !(one.new && one.newIn) ? [i] : []));
  if (unsaid.length > 0) {
    misses.push({
      message:
        "This film is a showpiece, so each moment after the first says in one line what is new in the picture, " +
        `compared with the moment before. Missing in ${names(unsaid)}. Write in each: ${NEW}. ` +
        '"newIn" holds one or more of place, material, camera, size and light, or is [] where nothing is new.',
    });
  }
  let run: number[] = [];
  for (let i = 1; i <= moments.length; i++) {
    if (moments[i]?.newIn?.length === 0) {
      run.push(i);
      continue;
    }
    if (run.length >= STILL) {
      misses.push({
        message: `The moments ${names(run)} bring nothing new in the picture, one after the other. Let something change in one of them at least: the place, the material, the camera, the size of things or the light.`,
      });
    }
    run = [];
  }
  const hard = moments.filter((one) => one.hard).length;
  if (hard < 2 || hard > 3) {
    misses.push({
      message: `Two or three moments, the hardest to make, have "hard": true: they are tried before the film is made. Here ${hard === 0 ? "none has" : hard === 1 ? "one has" : `${hard} have`} it.`,
    });
  }
  return misses;
}

/** A moment of the plan as the user left it, by its place there from 1. */
export type Tried = { n: number; title: string };

const triedNames = (moments: readonly Tried[]) =>
  listed(moments.map(({ n, title }) => `${n} "${title}"`));

/** What the clip of the hard moments has to hold, for the Director; `plan` marks those to try. */
export const hardLine = (hard: readonly Tried[]) =>
  `Try and show ${hard.length > 1 ? `the hardest moments of the plan, ${triedNames(hard)}` : "two or three moments, the hardest of the plan"}: ` +
  `one after the other in one clip, and "scenes" says where each stands: ${SCENES}`;

const SCENES =
  '"scenes": [{ "title": "The honey", "from": 0, "to": 5, "moment": 4 }, { "title": "The storm", "from": 5, "to": 11, "moment": 7 }]';

/**
 * What is missing among the hard moments of a showpiece. `late`: the time of the step is over, and
 * then it is shown as it is, with what is missing said in "weak".
 */
export function hardLacks(
  sheet: Sheet,
  plan: readonly Tried[],
  hard: readonly Tried[],
  late: boolean,
): Miss[] {
  const { scenes = [], weak, answers = [] } = sheet;
  const shown = new Set(scenes.flatMap(({ moment }) => moment ?? []));
  const unknown = [...shown].filter((n) => plan.length > 0 && n > plan.length);
  if (unknown.length > 0) {
    return [
      {
        message: `The plan has ${plan.length} moments, and "scenes" names moment ${unknown.join(", ")}.`,
      },
    ];
  }
  // A plan from before the film was a showpiece marks none, or the user took them out of it.
  const missing = hard.filter(({ n }) => !shown.has(n));
  const few = hard.length < 2 && shown.size < 2;
  if (missing.length === 0 && !few) return [];
  if (late && (weak || answers.some((one) => one.weak))) return [];
  return [
    {
      message:
        (few
          ? `This film is a showpiece, so two or three hard moments are shown before the film is made; here ${shown.size === 0 ? "none is named" : "is one"}.`
          : `This film is a showpiece, so all its hard moments are shown before the film is made. Missing: ${triedNames(missing)}.`) +
        ` They stand one after the other in one clip. Write where each one is: ${SCENES}.` +
        (late
          ? ' The time is over: show what is there now, and name in "weak" what is missing.'
          : ""),
    },
  ];
}
