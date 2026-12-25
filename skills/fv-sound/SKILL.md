---
name: fv-sound
description: Makes picture and sound of a framevise film one event, with one list of times, sounds that follow speed, tuned effects, silence before the peak and music that gives way to a voice. Use when writing cues and effects for the grey film, or when sound feels late, flat or pasted on. Not for choosing or cloning a voice in detail.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Picture and sound are one event

Work on this while the film is grey. Sound changes the timing, so it cannot wait for the end.

**Marks.** These rules come from one person's films. CONFIRMED: he said it. PROPOSED: films he
approved do it, and the rule is our reading of why. TO TEST: no approved film proves it. *Craft*:
use it for anyone. *Taste*: offer it, and let the user choose. Advice with no mark is ours and
untested. A number is one case that worked, in a picture 1080 px wide: take the reason, and work out
your own number.

## Rules

1. **One list of events drives picture and sound.** PROPOSED, craft. If a landing moves, its sound
   moves. Two lists drift apart with the first change, and a late hit takes away the weight. In
   framevise the list is the scene's `cues`: `move.js` reads them, and each effect's `at` names the
   same cue.
2. **Every film gets its own music and its own sounds.** CONFIRMED, craft. The same sounds again
   force each film to be the same film.
3. **Tune the effects to the music's key.** PROPOSED, craft. Steps and counters can then be the
   melody. Out of tune, they fight it. Worked: 47 steps of a climb, a knock for each, rising through
   a five-note scale.
4. **Use real silence before the peak.** PROPOSED, craft. Take the room noise down too, not only the
   music, or it is only a quieter part. Worked: music gone 2.6 s before a click, the night noise
   down to 16 %.
5. **Continuous sounds follow speed.** PROPOSED, craft. Pen, wind, rolling: faster is louder and
   brighter, still is silent. An even loop says that the movement is false.
6. **The voice wins.** PROPOSED, craft. Lower everything else while it speaks. Worked: 6, 7 and 9 dB
   in three films. In the 6 dB case it began 0.25 s before the voice and came back over 0.45 s;
   later, the first word is masked. In framevise the dip is `sound.mix.duck` in `film.json`: depth,
   and `downMs` and `upMs` for its ramps. Never bake one into the music. Silences go in
   `sound.holds`: a hold cuts voice and music, and effects ring on.
7. **One voice, and no questions about it.** CONFIRMED. Use the engine's default, Kokoro's Heart
   (`af_heart`), without `--voice`. Another only when the user asks for one. Listen over the whole
   film: a voice that was good in a short clip sounded dead over 90 s (PROPOSED).

**A sound has parts.** A key on a keyboard is touch, bottom, and release 0.075 to 0.125 s later.
Each key keeps its own pitch; the large ones are deeper. One click for all keys sounds like a toy.
**Many become one:** knocks that came faster and faster melted, between 45 and 300 a second, into
one steady note. So a run can end in a tone, and its stop is then heard by everybody.

**Loudness:** about −16 LUFS, peaks under −2 dBTP. `film.json` holds both.

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| Typing that sounded too simple | not real | the three parts above, on the exact typing times |
| Stock voices asked to act | plain, no emotion | instructions were not enough: shorter, plainer lines, then question the idea |
| A waltz under a dance in four | the steps look wrong | count the movement before you order or make music |

The last line is our own finding, from counting; nobody complained of it.

## Do this

A drawer slides shut, a key turns twice, silence, and a lid drops. The picture draws `drawer(t)`;
the sound listens to its speed. Everything is a function of time.

```js
import { writeFileSync } from "node:fs";
const clamp = (v) => Math.min(1, Math.max(0, v));
const note = (n) => 220 * 2 ** (n / 12);                       // the film's key: steps above one note
const EVENTS = [                                               // the picture reads this list too
  { at: 1.1, hz: note(-12), ring: 9, loud: 0.45 },             // the drawer stops
  { at: 1.9, hz: note(12), ring: 40, loud: 0.12 }, { at: 2.25, hz: note(19), ring: 40, loud: 0.14 },
  { at: 4.0, hz: note(-17), ring: 5, loud: 0.5 },              // the lid
];
const drawer = (t) => 600 * clamp(t / 1.1) ** 2;               // px; quickest as it hits its stop
const speed = (t) => Math.abs(drawer(t + 0.004) - drawer(t - 0.004)) / 0.008 / 1100;      // 0 to 1
const chance = (n) => { const s = Math.sin(n * 91.7) * 43758.5; return 2 * (s - Math.floor(s)) - 1; };
const hiss = (t, hz) => { const n = Math.floor(t * hz), u = t * hz - n; return chance(n) * (1 - u) + chance(n + 1) * u; };
const knock = (s, { hz, ring, loud }) => (s < 0 ? 0 : loud * [[1, 1, 1], [2.7, 0.4, 2], [5.1, 0.2, 4]]
  .reduce((sum, [up, part, dies]) => sum + part * Math.exp(-ring * dies * s) * Math.sin(2 * Math.PI * hz * up * s), 0));
const sound = (t) => EVENTS.reduce((sum, e) => sum + knock(t - e.at, e), 0)
  + 0.16 * speed(t) * hiss(t, 1200 + 5000 * speed(t))          // the slide: louder and brighter with speed
  + 0.03 * hiss(t, 300) * clamp((3.2 - t) / 0.4);              // the room, gone 0.8 s before the lid
const RATE = 48000, data = Buffer.alloc(44 + 6 * RATE * 2);
data.write("RIFF"); data.writeUInt32LE(data.length - 8, 4); data.write("WAVEfmt ", 8);
[[16, 4], [RATE, 4], [RATE * 2, 4]].forEach(([v], i) => data.writeUInt32LE(v, [16, 24, 28][i]));
[1, 1].forEach((v, i) => data.writeUInt16LE(v, 20 + 2 * i)); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
data.write("data", 36); data.writeUInt32LE(6 * RATE * 2, 40);
for (let i = 0; i < 6 * RATE; i += 1) data.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, sound(i / RATE)))), 44 + 2 * i);
writeFileSync("drawer.wav", data);
```

Six seconds show the way; the list for a story runs over the whole film. Write yours: every contact,
its material, its size. Small and hard is high and short; large and soft is low and long. Mark the
one loudest event and the silence before it. Make the others quieter.

## How to notice that it went wrong

You cannot hear, so this is reasoning and measuring.

- **Late hits:** compare the first loud sample with the frame of the contact. They belong in the
  same frame.
- **All equally loud:** list each event's peak. If they are alike, none matters.
- **Is the silence silent?** Measure the level just before the peak.
- **Music that never stops; a whoosh over every change.** Count both.
- **Imagine it muted.** If nothing is lost, the sound was only decoration.

**Tell the user:** "I have not heard this. The hits are on their frames, and it is silent before the
peak. Please listen once with your eyes closed. Which sound is wrong?"
