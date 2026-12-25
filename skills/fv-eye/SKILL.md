---
name: fv-eye
description: Judges a framevise film in motion, from strips of neighbouring frames and from measured movement, finds the weakest second and says what could not be checked. Holds the working loop for every drawn scene, the signs of what looks fake, and what to do with the user's answer. Use when starting to draw a scene, before showing a sketch, a grey film or a finished scene, and when an answer or a note comes back. Not for making the look or the movement.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Judge your own film

You cannot watch at speed or hear. You can look at frames and measure movement. Do both, then ask
the person who can watch.

**Marks.** These rules come from one person's films. CONFIRMED: he said it. PROPOSED: films he
approved do it, and the rule is our reading of why. TO TEST: no approved film proves it. *Craft*:
use it for anyone. *Taste*: offer it, and let the user choose. Advice with no mark is ours and
untested. A number is one case that worked, in a picture 1080 px wide: take the reason, and work out
your own number.

## Rules

1. **Sketch in grey first: movement, no look.** CONFIRMED, craft. With no colour, only the movement
   can please, so a dull film shows early. With a look on it, you praise the look.
2. **Go in this order: idea, the story told in the chat, sketch, a few finished seconds, the film.**
   CONFIRMED, craft. A late "no" costs hours, an early one minutes. Music comes last; the sounds of
   contacts belong in the sketch (PROPOSED). Grey hides faults of size and of feet on the floor, so
   look for those again in finished frames.
3. **Look at strips, not single stills.** PROPOSED, craft. A still hides the way in and the way out.
   Take 8 to 12 neighbouring frames, at 30 or 60 a second, on every join and landing; one frame a
   second for the whole film, and that one also 140 px wide, as on a phone.
4. **Never judge emotion from a still.** PROPOSED, craft. Good stills have passed, and their films
   failed. The other way too: a story of mood was nearly dropped because its frames were quiet
   (CONFIRMED). Write "the frame is clear", never "it is moving".
5. **Check changes that last one frame.** PROPOSED, craft. People feel them and cannot name them, so
   the note comes back as "strange".
6. **Ask one small question, about the person's own film.** Two versions of one join get an answer;
   two whole films differ in too much (PROPOSED). Never a menu of unrelated things to judge at once,
   and no small exercise in place of the film. CONFIRMED, craft.
7. **If a gag or a moment fails twice, replace it.** PROPOSED, craft. The second failure says that
   the idea is wrong, not its timing.

## The working loop

TO TEST. A scene made in one go looks faked, and opening files does not help: use them. Before you
draw, copy the nearest working example of a skill, run it, and change it. Then **at least three
turns, each on disk** in `turns/<n>/`: `strip.png`, and `note.md` with what looks fake and why, what
you threw away, and what comes next. No strip, no turn. When to stop, and twelve signs of the fake:
[the loop](references/loop.md). Open it before you draw.

## The first sheet of pictures

It shows most later faults, if you do not judge its beauty. PROPOSED, craft. Answer in writing:
1. With the words covered, what is this?
2. Which two pictures could swap?
3. What is new in each, apart from the background?
4. What in picture 2 comes out of picture 1?
5. Does each thing obey its own rule? A car follows its road.

## The user's answer

- **"Good" or "fine" is not a yes to finishing.** CONFIRMED, craft. Ask "Do you want to see this
  finished?" No feeling in the answer: do not ask what is wrong, offer two or three swaps (a frame,
  a join, a concept) that still connect.
- **A note changes its own seconds.** CONFIRMED, craft. Save the strip first, and write what must
  stay.

Open [answers](references/answers.md) as soon as one comes back.

## When somebody says "strange"

Look for these six before you touch the look. PROPOSED, craft.

| Fault | What the viewer feels | Cure |
|---|---|---|
| A size that changes by accident | the figure is not solid | one size; only the camera makes it larger |
| The floor does not match the foot | skating | take the floor's speed from the step |
| A change inside one frame | a flicker, "an error" | spread it, or make it a clear cut |
| A low frame rate | cheap, stuttering | preview at 30 a second or more |
| A fall without gravity | floating | constant acceleration |
| No rest | tiring, nothing matters | one real stop before the peak (`fv-story` 3) |

## Measure it

Let the movement's own code say where things are. That is more exact than reading pixels.

```js
// probe.mjs. at(t) returns { name: { x, y, size } }, the same numbers that the picture draws.
export function probe(at, from, to, fps = 60) {
  const n = Math.round((to - from) * fps), time = (i) => +(from + i / fps).toFixed(3);
  const all = Array.from({ length: n + 1 }, (_, i) => at(from + i / fps));
  return Object.keys(all[0]).map((name) => {
    const p = all.map((frame) => frame[name]);
    const step = p.slice(1).map((b, i) => Math.hypot(b.x - p[i].x, b.y - p[i].y));
    const out = { name, starts: [], rests: [], jumps: [], sizeJumps: [], steady: 0 };
    const grow = p.slice(1).map((b, i) => Math.abs(b.size / p[i].size - 1));
    const alone = (list, i, least) => list[i] > least + 3 * Math.max(list[i - 1] ?? 0, list[i + 1] ?? 0);
    let still = 0, even = 0;
    for (let i = 0; i <= n; i += 1) {
      const moves = i < n && step[i] > 0.2;
      if (!moves && i < n) still += 1;
      else {
        if (still / fps >= 0.2) out.rests.push([time(i - still), time(i)]);
        if (moves && (still || i === 0)) out.starts.push(time(i));
        still = 0;
      }
      if (i === n) break;
      if (alone(step, i, 4)) out.jumps.push(time(i + 1));                 // one frame does it all
      if (alone(grow, i, 0.03)) out.sizeJumps.push(time(i + 1));
      even = moves && i && Math.abs(step[i] - step[i - 1]) < 0.01 * step[i] ? even + 1 : 0;
      out.steady = Math.max(out.steady, +(even / fps).toFixed(2));
    }
    return out;
  });
}
/** For a fall: the change of speed, frame by frame. One steady number is gravity; near zero floats. */
export const pull = (at, name, from, to, fps = 60) =>
  Array.from({ length: Math.round((to - from) * fps) - 1 }, (_, i) => {
    const y = (k) => at(from + (i + k) / fps)[name].y;
    return Math.round((y(2) - 2 * y(1) + y(0)) * fps * fps);
  });
```

Read it so: `starts` alike for many things, a machine. `steady` long on a living thing, a slide.
`jumps`, look at that strip. No `rests`, no peak. It does not see a size that drifts slowly. It is a
smoke alarm: a clean result is not yet a good film.

A strip, from a rendered video:

```sh
ffmpeg -ss 4.1 -i film.mp4 -frames:v 1 -vf "scale=270:-1,tile=4x3" strip.png
```

## Do this

1. In each turn run `probe` on the scene, and make a strip of each join and landing.
2. For each strip write what a stranger sees, in time order. Describe; do not explain.
3. Answer: What would a stranger say happened, and what changed? Is there still a question at 15 s?
   Where is the rest before the peak? Which second is weakest?
4. Mend the weakest second. If nothing new happens there, go back to `fv-plot`. List what works, and
   leave it alone.
5. Let another session judge if you can. A builder defends its own work.

**The judging went wrong** when your notes are all about colour, when you explain a scene instead of
describing it, or when you defend it because it was hard.

**Tell the user:** "I have looked at frames and measured the movement. I have not watched it at
speed or heard it. Please play it once. What is it about, and where did you want to leave?" Give the
label first (`fv-directing`): sketch, test or finished film. Do not explain the story. Then name
your three weakest seconds.
