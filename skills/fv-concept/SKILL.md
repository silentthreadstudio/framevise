---
name: fv-concept
description: Writes a framevise film's concept options as concepts.md and concept.json, after checking that the bar, the medium and the limits can hold together. Use on the concept step, or when the owner asks to rework a concept. It has a critic judge each option before the gate. Not for research, the look or the script.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Concept

Read `idea.md` and the research files.

- If `idea.md` brings a subject, keep it, and keep the user's words.
- If it brings only references or a technique, propose fresh subjects where the technique means
  something. Never fall back on the user's own brand or past films.

## First: can this film be made?

Do this before you write any option or file. Put three things side by side, from the user's own words:

- **bar:** the reference or quality level the film is held to;
- **medium:** what each part of the film is made with;
- **limits:** what may and may not be shown, named or used.

They clash when the bar's look depends on something that no part of the medium can produce (depth of field, real
light and a moving camera are not reachable in flat vector art), when the limits hide what the film
is about, or when two of the user's own lines rule each other out.

On a clash, ask the owner one question with AskUserQuestion, then stop: write no option and no file
until they answer. Name the two things that clash, and offer two or three ways out, your pick first.
If you were delegated this step, return that question instead of asking it. Never settle a clash
yourself, by lowering the bar, changing the medium or inventing a stand-in subject.

## Then: write the options

Write one to three options that differ in what carries the film, not in colour.

For the technique, open the `fv-techniques` skill and use its index. Open at most one file for an
option. You may name a technique of your own, with a reason.

Each option has:

- a point of view: a take, a finding or a lesson, not a list of facts;
- a feeling, in a world grounded in the real subject;
- a technique, and why it carries this subject. A reference lends a technique, never a template;
- real material first: real screens, runs, data and places. No invented facts, products or quotes;
- for each part of the film, the simplest medium that explains it, not the most impressive one. One
  film may mix several.

In a vertical film, code must fit the width: about 28 characters a line. Show a short part of longer
code, or wrap it. Never shrink it.

`concepts.md` tells each option in a short paragraph that names its technique and why. `concept.json` sits beside it:
`{ "options": [ … ] }`, at least one. Every field is filled, with one line of text except `id` and
`material`:

| Field       | Holds                                                               |
| ----------- | ------------------------------------------------------------------- |
| `id`        | the option's id: lowercase words joined by `-`                      |
| `sentence`  | the film in one sentence                                            |
| `tension`   | the two things that pull against each other                         |
| `carrier`   | the element that carries the film                                   |
| `grammar`   | how one beat becomes the next, and the pace                         |
| `music`     | the plan, or "none" and why                                         |
| `material`  | a list of `{ "what", "path" }` or `{ "what", "url" }`: the real material used |
| `technique` | its name and why it carries the subject                             |
| `medium`    | what each part is made with, and why that is the simplest           |
| `bar`       | the reference the film is held to                                   |
| `limits`    | what may and may not be shown                                       |
| `drivenBy`  | the real data, run or recording behind the picture, or "none" and what replaces it |

`material` is real footage, images, data or recordings that the film shows. When it shows none, write
`[]`.

A `path` names a file that is in the film folder. Research notes are notes, not material: name the
real screen, run, data or place itself. Submit refuses the film's own working files. Before you finish, read each option's `bar`,
`medium` and `limits` together once more; a clash there is the same one question.

## Critic

Do this before you submit.

1. Launch one subagent. Give it the whole text of [the concept critic](references/critic.md) and the
   film folder, and no opinion of yours. If you cannot launch one, answer its questions yourself.
2. Rewrite or drop each option that fails. Then run the critic once more.
3. If an option still fails and you keep it, add a line to its paragraph in `concepts.md`:
   `Flagged: <question>: <reason>`. Tell the owner about each flag when you give them the gate url.

Do not argue with a fail or soften a flag.

## Submit

Offer each option at the gate by its `id` and `sentence`:
`{{profile.cli.name}} submit <step> --option <id>=<sentence> --json`
