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
