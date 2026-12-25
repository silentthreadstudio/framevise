---
name: fv-story
description: Gives the beats of a framevise film their seconds, with slow teaching, efforts that speed up, real stops and uneven lengths. Use when writing the plan and the times of the grey film, once the beats exist, or when a film feels even, rushed or flat. Not for finding the story and its turns, or for how one thing moves.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Give the beats their seconds

`fv-plot` says what happens and roughly when. This skill makes the time uneven. It cannot repair a
missing story: if nothing changes, slower or faster will not help.

**Marks.** These rules come from one person's films. CONFIRMED: he said it. PROPOSED: films he
approved do it, and the rule is our reading of why. TO TEST: no approved film proves it. *Craft*:
use it for anyone. *Taste*: offer it, and let the user choose. Advice with no mark is ours and
untested. A number is one case that worked, in a picture 1080 px wide: take the reason, and work out
your own number.

## Rules

1. **Teach once, slowly; then speed up.** PROPOSED, craft. The viewer reads the first cases, learns
   the pattern, and after that only feels it. Fast from the start, nobody learns; slow to the end,
   they are ahead of you. Slow is for the first of a kind only. Worked, with nine short lines to
   read: gaps of 3.5, 1.2, 1.2, 1.9, 1.9, 0.9, 0.6 and 0.4 s. Then 38 more in 1.45 s, which nobody
   needed to read.
2. **Each repeat is shorter, until a stop.** PROPOSED, craft. Shortening promises that something is
   coming. Equal repeats promise nothing. Worked, for an effort of 47 steps: the first took 0.72 s,
   each next one a fixed ratio less, never under 0.095 s.
3. **Put real rest before the important moment.** PROPOSED, craft. Loud is only loud after quiet.
   Stop movement and sound together: one full stop of 0.4 to 1 s just before the peak or just before
   the last picture, or both. Count it from the moment the last thing has come to rest, not from its
   cue: a move that began at the cue eats the rest. Not after every beat: many stops make a film
   slow.
4. **Let the character fail or hesitate first.** PROPOSED, craft. A false start shows fear without a
   face, and makes the later success cost something. Worked, for a shy pointer: forward 0.14 s, back
   0.10 s, still 0.46 s, a jump back in 0.25 s, still 0.9 s.
5. **When there is a voice, the picture takes its times from the measured words.** PROPOSED, craft.
   A guess is early or late on every word, and the film feels dubbed.
6. **Dress the first second first.** PROPOSED, craft. It decides if anyone stays. This is about
   paint: the grey film comes first, whole.
7. **The ending answers the first picture.** PROPOSED, craft. How to find that pair: `fv-plot` 3.
   Hold the last picture long enough to be compared.

**Dread** has a shape too. One small sign, 1.15 s of nothing, three more within 0.24 s, 1 s of
nothing, then hundreds in 1.8 s. The empty seconds do the work. **Typing** by a person has uneven
gaps, 0.05 to 0.13 s, with pauses to 0.17 s. Even gaps are a machine.

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| Many changes, each with its own logic | crazy, without sense | one rule for the whole part, so each change follows from the last |
| Several things happening at once | chaos | one at a time, and fewer things on screen |
| Good-looking shots with nothing at stake | nothing at all | **no cure found** by editing. Go back to `fv-plot` |
| A moment stretched to fill the length | pretty, then empty | shorten it, or go back to `fv-plot` |
| An effort that keeps pausing on its way | the pull is lost | one effort, always faster, then one stop |
| Dialogue where every line is complete | scripted | unfinished lines, interruptions, wrong answers. Never proven in a finished film |

## Do this

Write the times of the whole film before any page. Below is one stretch of it, the effort: a run, a
stop, the peak. A film of 40 s has other beats before and after.

```js
// Letters drop through a door. Early ones can be read; later ones are only felt.
function run({ start, first, ratio, floor, count, settle, rest }) {
  const at = [start];
  for (let i = 1, gap = first; i < count; i += 1) {
    at.push(at[i - 1] + gap);
    gap = Math.max(floor, gap * ratio);
  }
  const calm = at[count - 1] + settle;                 // when the last letter has stopped moving
  return { at, quiet: [calm, calm + rest], peak: calm + rest };
}
const letters = run({ start: 0.6, first: 1.6, ratio: 0.72, floor: 0.12, count: 12, settle: 0.4, rest: 0.8 });
// Turn them into cues, and draw one line of the film's time to look at.
const line = (r, end) => Array.from({ length: Math.ceil(end * 10) }, (_, i) => {
  const hit = (t) => Math.floor(t * 10 + 1e-6) === i;
  return hit(r.peak) ? "#" : r.at.some(hit) ? "|" : i / 10 >= r.quiet[0] && i / 10 < r.quiet[1] ? "_" : ".";
}).join("");
console.log(line(letters, 9));
```

How to choose for your film: `first` is the time to read one item, with a breath. `floor` is where
you still want them counted; below about 0.1 s they become one thing. `ratio` follows from how long
the run may last. `rest` must be longer than the last gaps of the run, or nobody notices the stop.

1. Print such a line for the **whole** film: every beat, event and stop, and both turns.
2. Mark each beat slow, fast or rest. No two neighbours of the same length.
3. Play it as plain grey boxes, before you draw anything.

## How to see that it went wrong

- **Print the gaps between events.** Equal gaps: a slide show.
- **Find the longest stretch with no movement and no sound.** It should stand just before the peak
  or just before the last picture. None: there is no peak, only a loudest part.
- **For each text, compare the time shown with the time to read it.** Too short, and the moment is
  lost.
- **Look for 5 s with nothing new.** Shorter will not cure it; the beat needs something to say.

**Show the user** the grey boxes moving, never the numbers: "I cannot feel if a pause is too long.
Where did you want it to go on?"
