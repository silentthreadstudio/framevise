# The seconds

## A plan for 40 s, to bend and not to fill in

| s | Job |
|---|---|
| 0-3 | the thing, already doing something; the belief is planted. No title, no greeting |
| 3-15 | what it wants, what is in the way; how this world works, slowly, once |
| 15-17 | **turn 1** |
| 17-26 | the effort, each beat from the one before, faster and closer |
| 26-29 | the quiet |
| 29-34 | **turn 2, the peak:** the largest movement; the price comes back |
| 34-40 | what it means; then the first picture, changed, and one last small act. Hold it |

Never three beats of one length in a row. For 30 s: fewer beats, not shorter ones. The first 3 s decide if anyone stays: when
the look comes, paint them first.

## Numbers from films that worked

- **Reading, then rush.** Nine short lines, with gaps of 3.5, 1.2, 1.2, 1.9, 1.9, 0.9, 0.6 and 0.4 s; then 38 more in 1.45 s,
  which nobody had to read.
- **An effort of 47 steps:** the first 0.72 s, each a fixed ratio less, never under 0.095 s. It does not pause on its way.
- **Shy:** forward 0.14 s, back 0.10, still 0.46, a jump back in 0.25, still 0.9.
- **Dread:** one small sign, 1.15 s of nothing, three more within 0.24 s, 1 s of nothing, then hundreds in 1.8 s.
- **A person typing:** gaps of 0.05 to 0.13 s, uneven, with pauses to 0.17. Even gaps are a machine.

## Print the film as a line

Write all times before any page. This is one stretch: a run, the quiet, the peak. Save it as `line.mjs`, run it with `node`.

```js
// Letters drop through a door. Early ones can be read; later ones are only felt.
function run({ start, first, ratio, floor, count, settle, rest }) {
  const at = [start];
  for (let i = 1, gap = first; i < count; i += 1) {
    at.push(at[i - 1] + gap);
    gap = Math.max(floor, gap * ratio);
  }
  const calm = at[count - 1] + settle; // the last letter has stopped moving
  return { at, quiet: [calm, calm + rest], peak: calm + rest };
}
const letters = run({ start: 0.6, first: 1.6, ratio: 0.72, floor: 0.12, count: 12, settle: 0.4, rest: 2.8 });
const line = (r, end) => Array.from({ length: Math.ceil(end * 10) }, (_, i) => {
  const hit = (t) => Math.floor(t * 10 + 1e-6) === i;
  return hit(r.peak) ? "#" : r.at.some(hit) ? "|" : i / 10 >= r.quiet[0] && i / 10 < r.quiet[1] ? "_" : ".";
}).join("");
console.log(line(letters, 11));
```

`first` is the time to read one item, with a breath. `floor`: below about 0.1 s they become one thing. `rest`: 1 s before a
hit, 2.8 before what they should feel.

## It went wrong

| You see | Mend |
|---|---|
| equal gaps | shorten each repeat, then stop |
| no longest rest, just before or after the peak | there is no peak, only a loudest part: write the quiet |
| 5 s with nothing new | shorter does not help; the beat needs something to say |
| several changes at once, each with its own logic | one at a time, one rule for all |
| good pictures, nothing at stake | no cut helps: back to the story |
