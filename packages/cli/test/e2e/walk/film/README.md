# The walk's film

Two scenes of 2 s in 9x16 and 1x1: an amber dot grows (`grow`), then two mint pieces part
(`split`). Each folder holds what the agent writes at that step, by its path in the film:

| Folder          | Step            | Writes                                                              |
| --------------- | --------------- | ------------------------------------------------------------------- |
| `idea.md`       | `framevise new` | the owner's words                                                   |
| `1-research`    | research        | the three notes and one measurement                                 |
| `2-concept`     | concept         | the two options                                                     |
| `3-grey`        | script          | the words, `film.json`, the scenes in grey                          |
| `4-look`        | look            | the stylesheet (the script also sets `world.tokens` in `film.json`) |
| `5-styleframes` | styleframes     | the plan of the stills, and each scene's paint                      |
| `6-beat`        | beat            | the hardest scene's drawing                                         |
| `7-build`       | build           | the other scene's drawing                                           |

They are copied in that order into one folder, so a later one overwrites an earlier one:
`5-styleframes` replaces the grey `look/look.css` of `3-grey`, and `6-beat` and `7-build`
replace its empty `look/look.js`. Nothing else in a scene may change after the grey film.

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

As measured on an Apple silicon Mac: about 2 minutes and 40 MiB of disk when it is otherwise
idle, and over 6 minutes under a load of 18.
