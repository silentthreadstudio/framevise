---
name: fv-films
description: Holds a whole finished framevise film to read, run and learn from, with its storyboard, animatic, two looks, sources, sound made from the movement and its real polish rounds. Use before the first animatic of a session, when several scenes must show one drawing without a jump, when a true thing is drawn from its numbers, or when a film needs sound without a music file. Not for one single join (fv-connect) or for choosing the idea (fv-idea).
license: Apache-2.0
metadata:
  version: 0.1.0
---

# A whole film to learn from

`examples/venus/`: 31 seconds, 16:9 and 9:16, five scenes, no cut that shows. One line is drawn from
Earth to Venus, then one each four days. In about eight years they are a rose. Seen from Earth, the
same lines are five loops.

**Read** `concepts.md`, `script.md`, `beats/turn/move.js`, `critique/rounds/`. In this order you see
what was wanted, planned, built, and what was wrong with it.

**Three things to notice**

1. **One thing, five jobs.** The line is drawn, becomes many, opens into another flower, shows Venus
   turning back, and runs in both figures at the end. No scene brings a new thing.
2. **The answer never comes before the question.** Each loop is seen first when Venus draws it, and
   only then counted.
3. **It was not good at first.** Some redone moments lost against the old ones, chosen blind, and the
   old stayed. Film rounds 0 to 2 are older than the animatic and motion test beside them.

**Run it** in a folder that `{{profile.cli.name}} new` made:

```sh
sh <this skill>/examples/venus/share.sh into <film folder>
```

Then as [the film, file by file](references/venus.md) says. It also tells how to change the subject.

**For your own film take the way of building:** the folders, `share.sh`, one drawing for all scenes,
the times in `beat.json`, the sound made from the movement.

**Never take over** (must):

- **`critique/`.** These rounds judge this film. `into` leaves them out; write your own.
- **The story.** Rose, loops and "where you stand" belong to Venus. Yours comes from your subject.
- **The look.** Thin light on night is made for these lines. Offer the user looks made for theirs.
