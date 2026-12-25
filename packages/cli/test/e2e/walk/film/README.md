# The walk's film

Two scenes of 2 s in 9x16 and 1x1: an amber dot grows (`grow`), then two mint pieces part
(`split`). Each folder holds what the agent writes at that step, by its path in the film:

| Folder          | Step            | Writes                                                           |
| --------------- | --------------- | ---------------------------------------------------------------- |
| `idea.md`       | `framevise new` | the owner's words                                                |
| `1-research`    | research        | the three notes and one measurement                              |
| `2-concept`     | concept         | the two options, and the storyboard of the first                 |
| `3-grey`        | script          | the words, `film.json`, the animatic's scenes                    |
| `4-styleframes` | styleframes     | the paint of two looks of one moment, and the plan of the stills |
| `5-look`        | look            | the stylesheet of each look; the picked one's is copied          |
| `6-beat`        | beat            | the hardest scene's drawing                                      |
| `7-build`       | build           | the other scene's paint and drawing                              |

They are copied in that order into one folder, so a later one overwrites an earlier one: `6-beat`
and `7-build` replace the plain paint of `3-grey` in each scene's `look/`. Nothing else in a scene
may change after the animatic.

Three things are done by the script itself, as they would be by hand: each look starts as a copy of
the scene `grow`, so `4-styleframes` holds only its paint; the picked look's `look/` is copied into
that scene; and `world.tokens` is set in `film.json`.

The walk goes back a step twice: from the animatic, still waiting for its approval, to the
storyboard, whose story is told and drawn again, and from the motion test, which the owner turns
down, to the style frames, where the other look is picked. Once every scene is built the owner looks
at the style frames again and keeps his pick: the look, the motion test and the build are asked
again.

The script writes the polish rounds too, in `critique/rounds/`. Each step the owner judges gets
round 0, then round 1 after a scene was drawn another way; and one more
each time an earlier step is taken again.

A measurement is a folder with what was run (`measurement.json`), the script (`count.sh`) and its
output (`count.txt`). The research step asks for that folder; the film quotes no number, so
nothing cites this one, and the walk does not run the script.

## Running the walk

It needs `ffmpeg` and `uv` on the PATH, and downloads nothing itself. Once, in the checkout:

```sh
bun install
uv sync --project workers/audio --locked
bunx hyperframes@0.10.52 browser ensure   # fetches HyperFrames and its Chrome
```

Then `bun run test:walk`. The version is the one `film.json` pins in `runners`.

As measured on an Apple silicon Mac: about 4 minutes and 40 MiB of disk. Most of it goes to
the renders: while something else renders on the same machine it takes two or three times as long. It
stops at 15 minutes.
