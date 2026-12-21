export const BRIEF: readonly string[] = [
  "Write script.md from the approved concept: open on the hook, short lines, one idea at a time.",
  "Say only what the picture can show. Keep the user's words where they are good.",
  "Every number in script.md and world.text needs a fact, or submit refuses it (D57).",
  "research/facts.json is a list of {claim, where, source | measurement | notAClaim}.",
  'claim is the exact phrase that holds the number. where is "script.md" or "world.text.<key>".',
  "source is {url, title, retrieved: YYYY-MM-DD}. measurement is a research/measurements/ id.",
  'notAClaim is {reason}, only for a number that states no fact, such as "step 2".',
  "A changed phrase loses its fact: update claim with it.",
  "With no source and no measurement, cut the number.",
];
