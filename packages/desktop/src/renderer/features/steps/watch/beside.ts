/** How far apart two marks on the line of time stand at least: their width and a gap. */
const STEP = 32;

/**
 * Where each mark lies on the line of time, in the order of the seconds: on its own second, and
 * beside the one before where the two would lie on each other. The last ones stay on the line.
 */
export function beside(seconds: readonly number[], length: number): string[] {
  let last = "";
  return seconds.map((second, i) => {
    const at = `${Math.min(100, (second / length) * 100)}%`;
    // `max` and `min` take a sum without `calc` of its own.
    last = last ? `max(${at}, ${last} + ${STEP}px)` : at;
    const after = seconds.length - 1 - i;
    return after > 0 ? `min(${last}, 100% - ${after * STEP}px)` : `min(${last}, 100%)`;
  });
}
