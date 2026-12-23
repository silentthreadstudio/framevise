---
name: fv-techniques
description: A small library of film techniques, grouped by what the viewer needs from a beat, with three basics for every beat. Use when choosing how a beat or a concept explains, moves, sounds or joins the next one, and when building a beat that names a technique. Not for the look, the script or the engine's commands.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# Techniques

A technique is a mechanism, never a look: the look comes from the film's own stylesheet.

## How to choose

1. Write one sentence: what must the viewer get from this beat?
2. Find that job in the index and compare only the lines under it.
3. Pick one or two, or none. A plain statement often needs no technique.
4. Open only the files you picked, at most two for a beat. For a concept, at most one per option.
5. Give a reason for each choice, or for choosing none. If you cannot fill an entry's "Write first"
   sentence, drop it.

The index is a help, not a fence: you may name a technique of your own, with a reason.
The three basics apply to every beat, whatever you pick. "Start near" means a starting value: move
it when the frame asks.

Glow and depth blur go on one thing at a time, for a reason (a real light or the active item), and
never over anything to be read.

## The three basics

### Timing by role

Job: every beat
The viewer: can tell arriving, leaving and travelling apart.
Use when: anything moves.
Not when: it should jolt, like a break or a hit; then cut or snap.
Write first: "<thing> arrives, leaves or travels, because <cause>."

Rules
- Arrivals slow down into place. Exits speed up and take about half as long (start near).
- Travel eases at both ends. Constant speed is only for progress and steady rotation.
- Parts answering one cause overlap: the next starts 30 to 50 percent into the last (start near).
- Stagger a group by 40 to 120 ms and keep the whole spread under 0.6 s (start near).
- Overshoot only soft or physical things, once and slightly. Never charts, code or machines.

Build it: name one curve per role in one place; every value comes from the time alone.
Sound: its shape follows the speed: a soft tail on a long landing, a sharp edge on a hard stop.
Serves: a lift in a shaft; a ballot dropping into a box; a page of sheet music turning.

Fails when: one curve drives everything, or a whole group moves as one block.
Check: frames a few apart show an arrival slowing and an exit speeding up.

### Sound on contact

Job: every beat
The viewer: feels weight and knows that something really happened.
Use when: a visible event has a cause: a touch, a lock, a landing, a break.
Not when: something only fades in; the moment should be quiet.
Write first: "<thing> touches <thing>, and it sounds like <material and size>."

Rules
- Time the sound from the same moment value that moves the picture.
- Put the sharp start of the sound on the contact, not the start of the move.
- Match material and size: small and hard is high and short, large and soft is low and long.
- Alternate takes when an event repeats (start near 2 or 3). In a fast run, sound only some.
- Keep the biggest sound for the one payoff.

Build it: list the events with their times; draw and place sounds from that one list.
Sound: dry and close. A tail may cross into the next shot.
Serves: a bolt sliding home; a rubber stamp; a ball hitting a net.

Fails when: every entrance whooshes, or a sound claims a contact the picture does not show.
Check: each sound you hear points to one thing you can see.

### Voice leads the mix

Job: every beat
The viewer: hears every word without effort.
Use when: anyone speaks over music or effects.
Not when: there is no voice; then let the music or the effects lead.
Write first: "The line that matters most is <line>; around it, <what drops out>."

Rules
- The mix lowers the music under the voice from the word times. Do not bake a dip into the music.
- The film's `duck` depth is how far the music rises in pauses: start near 4 dB.
- Its ramps, `downMs` and `upMs`, set how early the dip begins and how slowly it ends: start near 150 and 400.
- Short gaps between words stay dipped. That is not a setting.
- Plan one silence that means something, between lines: start near 0.3 to 1 s. List it in `holds`.
- No looped room noise under narration.

Build it: put the dip in `sound.mix.duck` and the silences in `sound.holds` in film.json. A silence
cuts voice and music; effects ring on.
Sound: the music comes back in longer pauses, so write a pause where you want to hear it.
Serves: a museum guide; a referee's ruling; a recipe read aloud.

Fails when: a word is masked by a hit or by a swell in the music.
Check: play it once quietly; every word is still clear.

## Index

### Show how it works

- See that the picture is the real thing → [Let the model draw it](references/let-the-model-draw-it.md). Not: you have no data or rule to draw from.
- Put an idea together piece by piece → [Build it as it is said](references/build-it-as-it-is-said.md). Not: the whole must be seen at once.
- See what caused what → [Signal on the real path](references/signal-on-the-real-path.md). Not: there is no real connection to travel.

### Show what changed or differs

- Judge a difference correctly → [Fair comparison](references/fair-comparison.md). Not: the two share no scale.

### Show how much, when or where

- Feel how big a number is → [One unit you can count](references/one-unit-you-can-count.md). Not: the exact figure is all that matters.
- Keep a map of where things are → [One world, one camera](references/one-world-one-camera.md). Not: the items have no real place relative to each other.

### Point the eye, land the words

- Know where to look now → [Point at one thing](references/point-at-one-thing.md). Not: there is only one thing on screen.
- Feel the stress of a sentence → [Struck words](references/struck-words.md). Not: the viewer is busy reading a picture.

### Join two beats

- Never lose your place → [Carry the element](references/carry-the-element.md). Not: the two beats are unrelated.
- Accept a jump in time or scale → [Match cut](references/match-cut.md). Not: the likeness has to be forced.
- Feel speed and a change of place → [Whip pan](references/whip-pan.md). Not: the moment is calm or serious.
- Go into the screen we were watching → [Screen dive](references/screen-dive.md). Not: no screen is in the picture.
- Let a word open into what it names → [Text becomes the scene](references/text-becomes-the-scene.md). Not: the word does not name what follows.

## When drawing in SVG or WebGL

Read [SVG and drawing traps](references/svg-traps.md) before you draw strokes, morph shapes or plan a
fluid. It does not count toward the two files.
