---
name: fv-film
description: "Joins the approved pieces into the whole video, repairs it with the user's notes and finishes it. Use when the tests are approved."
metadata:
  version: 1.0.0
---

# Film

## What it is

Most of the film exists already: the approved movements, frames and sounds. This step joins them, shows the whole early, and finishes only what the user has said yes to. The aim is a yes to the first whole version.

## The moves

1. **Share the work out.** Before the first call you MUST write `film/parts.md`: two or three parts, and for each its maker, its file, its exact seconds, and what its first and last picture hold. Two parts that meet name the same picture. Every brief says to read it first.
   - **From then on the seconds are fixed.** A maker changes things inside their own part only. If a second has to move, you decide it, once and for all parts, and write it there before you tell anybody.
   - **At most three makers, the Sound maker among them, all at the same time.** One may have two parts. Nobody waits for the part of somebody else: a neighbour that is missing is a grey picture at the join.
   - **The user watches the film grow.** It plays in the app from the start, as the sketches of the plan, and each scene takes the place of its sketch as soon as it is there. A scene is a moment of the plan, with its number and its seconds. The second line of a maker's brief names theirs in the order they make them: `Brings: scenes 3, 4`. Each one is filmed alone, as soon as it holds, into `film/scenes/3.mp4`: `framevise clip film/part-2.html film/scenes/3.mp4 --draft --from 6.67 --to 10.67`, from the maker's own page, which runs on the seconds of the film. Nobody keeps a finished scene back until the next one is ready.
   - **They may write on it while it grows,** also on a sketch. That goes to the maker of that scene alone, at once, and is done before their next scene; the others go on. Answer with `--now` in one line. A scene that is already in may still change when the whole is joined: say so once, when the first one comes.
   - **The sound is laid once on the fixed seconds,** while the parts are made, and once more on the joined film. Never for each part.
2. **Join at two thirds of the time,** after 30 of 45 minutes, or 40 of 60, **whatever is ready.** One animator puts the parts at their seconds on one page. A part that is missing is its approved picture or its sketch, held for its seconds. An approved piece goes in as it is; if a join needs a change, change its first or last moment only, never what the user liked, and tell them. See [joining](references/joining.md).
3. **First cut.** The rest of the time is one stranger, one round, and a second look at what is still weak. The whole film with its sound, as a draft (`--draft`), small and quick to render. Watch it as strips from start to end; one stranger (`fv-viewer`) watches it once; then one round of repairs of what is broken, not of what could be prettier.
   - **A showpiece gets more out of the first round.** Look at the draft yourself once, as a stranger who has read nothing, and write into `film/parts.md`, under `## The three weakest moments`, each with its seconds and what a stranger would say there. In the round of repairs their makers make these three better, together with what is broken, inside the same seconds. Is the time over before it, or in the middle? Then show what is there, and `weak` names the weakest of the three.
   - **Look before you say "repaired".** Put the new scene beside the old one as strips, from its first second to its last, in order: is the weak place better, and did nothing before or after it get worse? A repaired hit with a broken fall before it is not repaired. What the maker tells you is no proof, the pictures are.
   - **Time that is left goes into what is still weak.** Is one of the places you named still weak, and is a quarter of the time left? Then that scene, and no other, goes to its maker once more, with what you saw. Once, never a third time: what is weak after that stands in `weak`, in honest words. A film that is good goes to the user at once, whatever the clock says.
   - **Show it.** Then render it once in full size, a draft cannot be shown, as one clip from second 0 into `film/film.mp4`, so that the user sees how many of its seconds are ready, and show it **before any polish.** Good pieces can still make a weak film, and only the whole tells.
4. **Repair.** What the user's comments ask, as a round of changes (`fv-directing`). Nothing else is touched.
5. **Finish.** Light, small details, final mix. Only when they said that the whole holds. Say on the sheet of the first cut what is still missing: a yes there ends the film, "good, now finish it" is a change.
6. **Deliver.** Check the file before you show it, not the project: a yes ends the film. After it framevise itself puts the film, a much smaller file to publish and a small one to send into `finished/`. The user exports them in the app; if they ask you, run `framevise export --to <folder>`, with `--as original` or `--as send` for the other two. A small watermark of framevise and its outro after the film are switches on that page and the user's own choice: never switch them on or off, nor speak for or against them. See [the last check](references/last-check.md).

## One film, not pieces

Read the first cut for these seven before anything else:

- **Is it the same thing all through?** The hand, the light, the size and the colours at each join, one picture before and one after, side by side.
- **Does the energy go where the plan drew it?** The big moment is the biggest. Is there a rest before it?
- **Where is the weakest stretch?** There always is one, mostly between two approved pieces, because nobody tested it. Name it to the user with its seconds.
- **Is it only good?** If it is clear and solid and you would not send it to anybody, ask: What looks like a stand-in for the real thing? Which action has no consequence we can see? What is only an effect or a number, without a meaning? Can two of these become one idea? Tell the user when you show it. The new idea is for the next round, if they want it.
- **Does it only slide and appear?** Go through the changes of scene and the camera with `fv-transitions` and `fv-camera` open. If things mostly shift, fade or pop up, the film is not joined yet.
- **Is every wish of the intent in it?** Go down the list in the plan.
- **Does the picture keep what the sentence promises?** A voice that says "all my rats" over a picture of one is a broken promise. Go line by line: numbers, names, "every", "now".
- **Is every doubt of an earlier step settled?** What a test left open, because it was not part of that clip, is checked here.

## Notes from the user

- Write each one down with its second and their words. Ask only if two readings make two different repairs.
- The sheet of the next round says in `came` what came of every one. "Not done" always has a reason they can judge: what you tried, and what was worse. Never leave one out.
- A changed line of the voice or on screen is read again with the two before it and the two after it: does one still follow from the other?
- The same place refused twice: stop repairing and change what it is.
- The whole refused: do not polish. Go back to the plan, or to the direction.
- "Good" to the whole film means that the film is fixed. After that you mend only what is broken, and tell the user what it was.

## What you send

The film in full size. Beside it, in `say`, two short sentences, at most 160 letters: what it is, first cut or finished, and what to judge. `weak` is the one weakest place with its second. The rest belongs in the chat: how long it is, what you like, and what you could not check yourself. One question.

So that the user can hear, mute and point at one sound or one scene, the sheet of a film with sound always has the first two:

- `"sounds": { "voice": "film/voice.wav", "music": "film/music.wav", "effects": "film/effects.wav" }`, the parts that the film has, each as long as the film. Keep the three apart to the end.
- `"scenes": [{ "title": "Night street", "from": 0, "to": 6.5 }]`, titles of one or two words. Without them the moments of the plan are taken, where their seconds still fit.
- `"takes": [{ "id": "deep", "title": "Deep and slow", "file": "tried/deep.wav", "part": "voice" }]` when two or three voices or songs are to choose from.

## What you save

`film/` with the scene and the one command that films it, always into `film/film.mp4`: framevise keeps every version that was shown. The line that must be published with the song stands in `credit` on the sheet. `finished/` is framevise's own: put nothing there. In `plan.md`: what was approved, in the user's words. For the next film: what they liked, what they refused, and why.

## How it goes wrong

| What happens | What it costs |
|---|---|
| The whole is shown late, already polished | a no costs days |
| Scenes are kept back until all are ready | the user looks at sketches for half an hour, and says too late what bothers them |
| "While I was there, I also improved" | something they liked is gone |
| The makers start before the seconds are fixed | each move of a second makes everybody begin again, the sound first |
| Each piece starts from standing still | the film stops at every join |
| Checked in the project, not in the file | a missing font, a black second, no sound on a phone |
| The ending gets the last tired hour | the film is weakest where people decide |
