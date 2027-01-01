---
name: fv-plan
description: "Plans the whole video as moments: a grey sketch, its seconds, what one sees and hears, on the time of the song. Use when a direction is chosen, before making any test."
metadata:
  version: 1.0.0
---

# Film Plan

## What it is

The plan is the whole video as moments: a quick grey sketch for each, its seconds, and what one sees and hears. In the app the sketches play on their real seconds, with the song. Whoever looks at it sees the film from the first second to the last. It is the last place where a change costs one press.

It also says what we do not know yet. The next step, Tests, answers exactly those doubts and nothing else.

## Before the moments

Answer these four for yourself. If one is hard to answer, the moments will not save it.

1. **In one line:** what happens in this video, with a beginning and an end.
2. **The big moment:** the one people will tell others about. Everything before it prepares it, and nothing before it is as strong. Write down the sentence a viewer would tell a friend, "it is the one where ...", and the second at which one sees it. If the sentence only names the subject or the style, there is nothing to tell yet.
3. **The ending:** the last picture, and what it gives back from the beginning.

4. **What will nobody expect?** One moment, better two, that a viewer could not have guessed from the first ten seconds, and understands at once when it comes. A plan can be clear, true to every wish, and still leave people cold. For each such moment write five ideas, throw away the first ones, and take the one that uses something already in the film (a word on the page, a thing left lying there). If the answer is weak, do not go on to the tests; go back to the direction.

## The moments

Five to nine, never more than twenty. One moment is one thing that happens.

- **`see`** is what a camera would see. "The page feels alive" is a wish; "the price ticks up, the door swings" is a picture. Words on the screen stand in it exactly as they will be read. One or two sentences: `see`, `hear` and `becomes` have at most 300 letters each, a `title` 40. What is longer is cut short in the app.
- **`becomes`** is how one moment turns into the next: what stays on screen, what carries the movement over. Read them with "so" between them: this, *so* this. Where only "and then" fits, the join is missing. Find a cause, or change the order. More in `fv-transitions`, if it is there.
- **`hear`** is the sound that matters there, or the silence.
- A film about bad and good, old and new, before and after: the two must be told apart **in one look, by somebody who read nothing.** And the bad one is a real one, found or made by whatever really makes it. An invented bad example looks invented.
- One thing to look at in each moment. Two things at once are two moments, or one of them waits.

**Then look only at the sketches, one after the other.** What fills the frame, how near, from where? If the same arrangement stands in more than three of them, the film looks like one long shot: change the place, the size or the point of view where the story gives a cause.

**A showpiece MUST also say in each moment, after the first, what is new in the picture** compared with the moment before. The user reads it in the plan, and `show plan` refuses one without it:

```json
"new": "The street is a paper model now, seen from above.", "newIn": ["material", "camera"]
```

- `newIn` is one or more of `place`, `material`, `camera`, `size` (of things) and `light`. A moment may rest: say so in `new`, and `newIn` is `[]`. Three rests in a row are refused.
- New means that a stranger sees it with the sound off. New words, or one more thing of the same kind, are not new.
- **Two or three moments have `"hard": true`:** the ones most likely to fail or to look cheap, the big one nearly always among them. They are made and shown before the film is made.

How long things need, how music carries them, where to rest: [rhythm](references/rhythm.md). Ways to build a whole film, if the direction leaves it open: [ways to build](references/build.md).

## What you save and show

One file, `show/plan.json`. Write it **whole, before the first sketch exists:** the user sees each moment at once, and its sketch as soon as it is saved.

```json
{ "say": "You bring a mess, the logo turns it into a page, and the page is the logo.",
  "rows": [{ "name": "Length", "value": "42 seconds" },
    { "name": "Song", "kind": "sound", "value": "No Frills Cumbia", "line": "Dry drums, a lazy accordion", "file": "tried/cumbia-cut.wav", "others": [{ "value": "Night Bus", "line": "Slow bass, no drums", "file": "tried/bus-cut.wav" }] },
    { "name": "Voice", "value": "None" }],
  "moments": [
    { "title": "A heap falls", "name": "The heap", "seconds": 5, "file": "tried/plan-1.svg", "see": "Pieces of a page fall into a heap.", "hear": "A quiet start.", "becomes": "The heap falls away and leaves the logo." },
    { "title": "The honey lands", "name": "Honey", "seconds": 5, "file": "tried/plan-2.svg", "see": "The O lands as real honey, and the page shakes.", "hear": "One beat of silence, then a wet hit.", "becomes": "Chrome, then fur.", "big": true }],
  "sound": "tried/song-cut.wav",
  "weak": "Is the silence at 0:27 brave, or does it feel broken?" }
```

1. **`say`** is the film in one sentence, with a beginning and an end. The seconds of the moments together are the length. Each moment has its `title`, and a `name` of one or two words, at most 12 letters, for the film's time line: "The heap", never a piece of the title such as "A heap".
2. **A sketch for every moment, in minutes.** One brief to the Art Director: all moments with their `see` and the names of their files, in the film's shape, **grey, flat, thick lines, no look.** They write each one straight as an `.svg` with a `viewBox`, one after the other, and save it at once: nothing is rendered or converted. A sketch shows who is in the frame, how near, and what happens; its words are the film's own.
3. **The song on the film's time,** if there is one: `fv-sound-maker` cuts it to the moments into one file that begins with the film, and says where a hit or a rest falls beside a moment's start. Then move the seconds to the song, not the song to the seconds. A voice goes the same way. **Let the user choose between two or three songs,** each cut to the film: in the row of the song `value` is its name alone, `line` what kind of song it is, in a few words, and `file` its sound. Cannot be cut now? Then `"sound"` is the song as it is, and `weak` says that it is not cut yet. Agents cannot hear: the user judges.
4. **`weak`** is the one thing you are least sure of, in one line. **`ask`** with two or three `answers`, one of them `"suggested": true`, only if the answer changes the film.
5. When every sketch is there: `framevise show plan`. Look at each one first. A sketch that nobody understands without its title is drawn again.

The user may move, remove, add and shorten moments there. `wait` prints each change with the old and the new, and `show/plan.json` has them already: that is the plan now. After it the song has to be cut again, and a new moment needs its sketch. With the yes framevise writes `plan.md` from it, which the makers read. You do not write that page.

For yourself, keep the doubts, biggest first, each with the smallest test that answers it: the next step begins with them. See [doubts](references/doubts.md). A voice has its own script, line by line: [voice](references/voice.md). Two or three voices to choose from go on the sheet as `takes`, as in `fv-film`.

## Read it against three things

1. **The intent.** Take what the user said, wish by wish, and write behind each one the second where it happens. A wish without a second is either forgotten or left out on purpose. If on purpose, tell the user in one line. This is the most expensive thing to discover at the end.
2. **The first two seconds.** Is something already happening? Is the thing from the intent that must be clear, clear?
3. **The energy.** Draw it as a line: low, rising, a rest, the big moment, a calm end. A line that only rises is tiring, and a flat one is a list.

4. **One thing, one role.** Write who is who: the one who acts, the thing that is made, the thing that is shown. If one object plays two of them it may be clever, and people still ask who that is. Keep them apart unless the mix is the whole idea.
5. **What was there before.** Everything used late (a button, a gap, a tool) must have been seen earlier. Go through the last three moments and look for it in the first ones.

Then take something out. Most plans have one moment too many.

## How it goes wrong

| What happens | What people see |
|---|---|
| Moments without a sketch, or all sketches at the very end | text to read, and a long wait |
| A sketch with a look in it: colours, light, a finished drawing | they judge the look, and it is not chosen yet |
| A list of nice moments | nice, nice, nice, over |
| The ending came last, when time was short | the film gets weaker where it should be strongest |
| The biggest effect is at second 5 | everything after it is smaller |
| A plan of effects ("zoom, glitch, morph") | movement without a reason |
| All doubts are small ones | the big one was not said aloud |
| Every step was approved, and nothing in it surprises | "it is good, but ..." |
| A product that is shown working runs on a fixed path | it feels scripted; build a small one that really works, and film somebody using it |
| The direction slowly became another film | "it is good, but I thought it would be ..." |
