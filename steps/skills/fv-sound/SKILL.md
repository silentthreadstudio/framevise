---
name: fv-sound
description: "Gives a video its song, voice, effects and silence, and mixes them. Use when choosing music, placing effects, making a voice, or fixing late sound."
metadata:
  version: 1.0.0
---

# Sound

## What it is

Sound sets the seconds. People forgive a plain picture with good sound, and never the other way round. It also says what a thing weighs and what it is made of before the eye has decided.

**You cannot hear.** You can measure. Never say that something sounds good: say what you measured, send it alone, and ask the user to listen. Words that are right say nothing about a voice that is wrong.

## The order

1. **Decide who leads.** A voice leads the pictures and the song. Without a voice the song leads. Without both, the movement does.
2. **Write the silences into the plan,** before the sounds. Where, how long, what comes after.
3. **Choose the song together with the user:** three clips of 20 to 30 seconds, very different, starting at their best part. They choose in a minute what you could not choose in an hour.
4. **Make a rough mix before the final pictures.** The whole film, with its beats and silences, over plain text. The animation then lands on it.
5. **Effects, voice, mix, measure.** Then a clip of each new sound alone with a number, so that the user can say "11 is wrong".

## Song

- Find the beats with a tool, then check them against the loudest attacks. We were half a beat off once and only a second tool showed it.
- Fit the plan to the song: big moments on the first beat of a bar, small ones on any beat, and some on none. If everything hits the beat, it feels like a template.
- Cut on a bar line. If you make a silence that the song does not have, end it on a hit, stop the tail quickly, and come back on a strong beat.
- The last hit of the film is the last hit of the song.
- A song is the recording itself, not one you made to sound like it. What you made carries its own name and says "made here".
- A free song still has a licence. Read it at the source, save the page, and write the line the post must carry.

## Silence

- The strongest sound you have. 0.5 to 1 second before a hit, up to 2.5 seconds for the one big moment.
- Real silence: no room, no hum. The picture stands still too, or one small thing moves.
- Use it once or twice.

## Effects

- **Only for what is seen,** and exactly then. Read the time from the movement in the code, not from a picture. The exception is somebody we hear and do not see yet, steps on the stairs: that makes people wait.
- **The touch is recorded, the weight is made.** Cloth, paper, piles and rubbing are thousands of accidents: record them or take free ones. If you can do neither, noise through a moving resonance comes close: `resonance` in `scripts/made.py`. Bells, drops, clicks and low thumps are easy in code, and code can tune them to the song.
- **Same thing, same sound;** a little higher, lower, softer each time.
- **A sound on the beat hides behind the drum.** Move it an eighth, make it higher, or let the drum do it.
- Very short clicks need their own look: a level over a quarter of a second makes them all equally strong. Set `over` by what the thing weighs, then listen or compare peaks.
- Many small sounds for many small pieces, each at its own place from left to right. The large ones get a body.
- **Without a song, effects can be the music.** Things that come one after another climb one scale (`pluck`).

## Voice

Make it first; its words set the pictures. Give it short sentences and real pauses. The voice says less than the picture shows. How to make one, in which language, with which tool: [voices](references/voices.md). How to write what it says: `fv-plan`.

## How it goes wrong

| What people say | Why | Try |
|---|---|---|
| "it feels late" | the file has air before the hit | cut it at its first loud millisecond |
| "it sounds like a cartoon" | a spring, a boing, one sound too big | the material's own sound, quieter |
| "noisy" | everything is equally loud | three important ones, the others 6 dB lower |
| "I cannot hear it on the phone" | it lives in the bass | add something above 1,000 Hz |
| the song breathes in and out | it steps aside too much | at most 5 dB, and only for the important ones |
| "it sounds like a tiny girl" | the voice was only described by age | say pitch, texture, speed; make three, choose |

## Open next

| When | Read | Use |
|---|---|---|
| you put sounds and a song together | [mixing with ffmpeg](references/mixing.md) | `scripts/mix.py` |
| you need a voice | [voices](references/voices.md) | |
| you need a click, a thump, a bell, a drop, a gulp, a plucked note | | `scripts/made.py` |
