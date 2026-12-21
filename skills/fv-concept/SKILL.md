---
name: fv-concept
description: Writes a framevise film's concept options as concepts.md and concept.json, after checking that the bar, the medium and the limits can hold together. Use on the concept step, or when the owner asks to rework a concept. Not for research, the look or the script.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# Concept

Read `idea.md` and the research files. Keep the subject and the words the user gave you.

## First: can this film be made?

Do this before you write any option or file. Put three things side by side, from the user's own words:

- **bar:** the reference or quality level the film is held to;
- **medium:** what it is made with (2D, 3D, screencast, footage, kinetic type);
- **limits:** what may and may not be shown, named or used.

They clash when the bar's look depends on something the medium cannot produce (depth of field, real
light and a moving camera are not reachable in flat vector art), when the limits hide what the film
is about, or when two of the user's own lines rule each other out.

On a clash, ask the owner one question with AskUserQuestion, then stop: write no option and no file
until they answer. Name the two things that clash, and offer two or three ways out, your pick first.
If you were delegated this step, return that question instead of asking it. Never settle a clash
yourself, by lowering the bar, changing the medium or inventing a stand-in subject.

## Then: write the options

Write one to three options that differ in what carries the film, not in colour. Each one has:

- a point of view: a take, a finding or a lesson, not a list of facts;
- a feeling, in a world grounded in the real subject (a coding film favours plain code);
- real material first: real screens, runs, data and places. No invented facts, products or quotes;
- the simplest medium that explains the subject, not the most impressive one.

`concepts.md` tells each option in a short paragraph. `concept.json` sits beside it:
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
| `medium`    | its kind and why it is the simplest that explains                   |
| `bar`       | the reference the film is held to                                   |
| `limits`    | what may and may not be shown                                       |
| `drivenBy`  | the real data, run or recording behind the picture, or "none" and what replaces it |

A `path` names a file that is in the film folder. Research notes are notes, not material: name the
real screen, run, data or place itself. Before you finish, read each option's `bar`,
`medium` and `limits` together once more; a clash there is the same one question.

## Submit

Offer each option at the gate by its `id` and `sentence`:
`{{profile.cli.name}} submit <step> --option <id>=<sentence> --json`
