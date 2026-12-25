---
name: fv-films
description: Holds a whole finished framevise film to read, run and learn from, with its storyboard, animatic, two looks, sources, sound made from the movement and its real polish rounds. Use before the first animatic of a session, when several scenes must show one drawing without a jump, when a true thing is drawn from its numbers, or when a film needs sound without a music file. Not for one single join (fv-connect) or for choosing the idea (fv-idea).
license: Apache-2.0
metadata:
  version: 0.1.0
---

# A whole film to learn from

`examples/venus/`: 31 seconds, 16:9 and 9:16, five scenes, no cut that shows. A line goes from Earth
to Venus, one more each four days. In about eight years they are a rose. Seen from Earth, Venus makes
five loops.

**Read** `concepts.md`, `script.md`, `beats/turn/move.js`, then of `critique/rounds/` only `film/3.json`
and `film/5.json`: what was wanted, planned, built, and what was wrong with it.

**Four things to notice**

1. **One line, five jobs.** It is drawn, becomes many, turns into another flower, shows Venus going
   back, and runs in both figures at the end. No scene brings a new thing.
2. **The answer never comes before the question.** A loop is drawn first when Venus makes it.
3. **A new version often loses.** In rounds 1, 3 and 5 one lost against the old, chosen blind, and the
   old stayed. Round 4 kept two new versions that had not won. Do not copy that: the old one stays.
4. **Polish cannot lift the idea.** The argument stood at 6 in all six rounds, because the end compares
   unlike things, a path and lines, and did so in the concept already. Judge that at the storyboard.

**Run it** in a new, empty film that `{{profile.cli.name}} new` made (it refuses one that has begun):

```sh
sh <this skill>/examples/venus/share.sh into <film folder>
```

Then follow [the film, file by file](references/venus.md). It also says how to change the subject.

**For your film take the way of building:** the folders, `share.sh`, one drawing for all scenes, times
in `beat.json`, sound made from the movement.

**Never take over** (must):

- **`critique/` and `idea.md`.** They are this film's. `into` leaves them out; yours holds your user's words.
- **`"asked"` in `film/5.json`.** Those are the words of the person who ordered this example. Write
  `asked` only when your user asked to see it now, or asked for a change, in the chat or in a note, with
  their exact words. Without them, go on, or stop with `no gain`.
- **The story.** Rose, loops and "where you stand" are Venus's. Yours comes from your subject.
- **The look.** Thin light on night is made for these lines. Offer looks made for yours.
