---
name: fv-tests
description: "Answers the doubts of a plan with frames, motion tests and sound tests. Use when the plan is approved, before the whole video is made."
metadata:
  version: 1.0.0
---

# Tests

## What it is

A test is the smallest real thing that answers one doubt. "Real" because everything the user approves here **is a piece of the video**: its code, its colours, its movement go in as they are. Nothing is a sketch that gets thrown away. When the tests are done, the film is mostly the joining of what was approved.

It is also the cheapest place to hear a no.

## The order

1. **The doubt that would sink the video,** first. Even when it is ugly, grey and without a sound. A beautiful picture of an idea that does not work is the dearest thing you can make.
2. **The look:** one moment, in two or three looks that are really different, side by side. The user picks. Never skip it, and never let it slip in with another test: the room in which a character or a movement was tried is not the look of the film until it has stood beside another. Then 4 to 8 pictures of the film in that look, the most important moments.
3. **The hard movements,** one by one, 3 to 6 seconds each. One to three in most films. The question to the user is never only "does it work?" or "is it still him?", but **"does this movement impress you?"** The easy ones are made later, when the film is joined.
4. **The sound,** if the film lives on it: the song cut to the plan with the main sounds, nothing to see. A silence can only be judged this way.

5. **The surprise,** if the plan has one: that moment alone, and show it **without telling what happens.** Ask only whether it surprised them. If you were not surprised yourself while making it, change the idea, not the details.

Leave out what has no doubt. If the plan has only one, make one test.

**The versions are made at the same time.** First the movement that they share, plain, in one file; then all of them at once, each in a file of its own. What else is on this list is made beside them or not at all: the user never waits for it. A version that is not there at two thirds of the time is left out, but two looks there must be.

Which piece answers which doubt, and how to make it: [pieces](references/pieces.md).

## One world for all pieces

When the first piece works, and before the second is started, write `world.md`: the size of the picture, what one unit is, where the big things stand, the colours, the fonts, how the hand looks and moves, the light, which way the camera looks. Code that more than one piece needs goes into `shared/`. Each maker starts from both, and changes it only there. Pieces from different worlds do not join, and nobody sees it until the end. See [world](references/world.md).

A picture in the middle of a movement also says how things move at that moment: where they come from, how fast. Otherwise each piece starts from standing still, and the film stops at every join.

## Before the user sees it

Look at it yourself, as strips and in full size, with the doubt in one hand and the intent in the other. Is this the strongest you can bring? Repair the weakest thing once, then show it and say what is still weak. If you would explain it with "imagine that", it is not ready.

If the user refuses the same thing twice, stop repairing. What it **is** is wrong: go back to the plan and change that.

## Show it

One thing at a time, with a label: what it is, what to judge, what to ignore, and where you think it is weak, with the second. See [showing](references/showing.md).

**The look** goes on the sheet as two or three clips of the same seconds: they play together. Each has a short `title`, one `line`, its `colours` (two to eight, the ground first, as `"#1f35f2"`) and `letters`, a picture twice as wide as high with a word of the film in its letters. Mark the one you would take with `"suggested": true`; the user still picks. What you doubt about one of them is its own `weak`, one short line in that answer. `say` is one line: "The same seconds, three ways. Click the one you like." The answer may be a mix: one look, with the movement, the letters or the colours of another. Then write it back as one look before the big moment is made in it.

**The big moment** goes on the sheet as one or two clips with their sound, never three. `title` is the name of the moment ("The honey lands"), `say` one line with what one should feel there ("You should want to touch it."), `weak` what you are not sure of, as a question. With two clips each has its own `weak` in its answer, one short line. `sounds`, `scenes` and `takes` as in `fv-film`.

**A showpiece shows its two or three hard moments,** the ones marked `hard` in the plan, not only the big one; `framevise next` names them.

- Each has a maker of its own, all at the same time, in the look the user chose, and a file of its own that goes into the film as it is.
- Then one of them puts the moments one after the other into **one clip**, with half a second of black between, and that clip is the `file` of the one answer. `scenes` says where each stands, with its number in the plan: `{ "title": "The honey", "from": 0, "to": 5, "moment": 4 }`. `title` names them together, and `ask` is about all of them: "Do these three carry the film?"
- The user writes on the second they mean. Change only that moment, and show the clip again with all of them.
- Two versions only where one of them really can go two ways; the other moments are the same in both clips.

## After the answer

| Answer | Then |
|---|---|
| yes | write it in `plan.md` with their words; it is now fixed. A yes to a still picture is a yes to that picture, not to the idea behind it: say what the idea means for the whole film, and test it moving |
| yes, but | change only that. Compare with the version they liked, and keep the old one wherever the new one is not clearly better |
| no | which doubt is it really? The piece, the moment, or the direction? Go back one step, not to the beginning |
| they talk about something you told them to ignore | it matters to them. It is a new doubt |

You are done when no doubt is left that could sink the film. Perfect pieces are not the goal: good pieces can still make a weak film, so the first whole version has to come soon.

## What you save

`tests/<name>/` for each piece: its code, the clip, and a few lines: what it answered, how it was made, how long one picture takes, what is weak. The next maker reads only that.

## How it goes wrong

| What happens | What it costs |
|---|---|
| The easy tests first | the big no comes at the end |
| Three looks that are one look in three colours | nothing to choose |
| A test that grows into half a film | hours, and it is hard to refuse |
| Every test asks "does it work?", none "does it surprise?" | a clear, solid film that nobody sends to a friend |
| Everything approved by silence | a surprise in the whole film |
| Polishing in small steps what was liked | it loses what was liked |
