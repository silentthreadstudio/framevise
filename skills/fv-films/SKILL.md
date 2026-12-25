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

**Read** `concepts.md`, `script.md`, `beats/turn/move.js`, `critique/rounds/`: what was wanted, planned,
built, and what was wrong with it.

**Three things to notice**

1. **One line, five jobs.** It is drawn, becomes many, turns into another flower, shows Venus going
   back, and runs in both figures at the end. No scene brings a new thing.
2. **The answer never comes before the question.** A loop is seen first when Venus draws it.
3. **It was not good at first.** In `film/`, three redone moments lost against the old ones, chosen
   blind (rounds 1, 3, 5). Round 3 sent the film back to its animatic. The last scores are 6 and 7: try
   to beat them. `first-film/` is older than any animatic here.

**Run it** in a folder that `{{profile.cli.name}} new` made:

```sh
sh <this skill>/examples/venus/share.sh into <film folder>
```

Then follow [the film, file by file](references/venus.md). It also says how to change the subject.

**For your film take the way of building:** the folders, `share.sh`, one drawing for all scenes, times
in `beat.json`, sound made from the movement.

**Never take over** (must):

- **`critique/`.** It judges this film. `into` leaves it out; write your own.
- **The story.** Rose, loops and "where you stand" are Venus's. Yours comes from your subject.
- **The look.** Thin light on night is made for these lines. Offer looks made for yours.
