---
name: fv-concept
description: Writes a framevise film's concept options as concepts.md and concept.json, after checking that the bar, the medium and the limits can hold together. Use on the concept step, or when the owner asks to rework a concept. It has a critic judge each option before the gate. Not for research, the look or the script.
license: Apache-2.0
metadata:
  version: 0.4.0
---

# Concept

Read `idea.md` and the research files, `research/references.md` among them. If the user gave a
picture, link or film that has no note there, write one first, as `fv-research` says.

- If `idea.md` brings a subject, keep it, and keep the user's words.
- If it brings only references or a technique, propose fresh subjects where the technique means
  something. Never fall back on the user's own brand or past films.

## First: can this film be made?

Before writing anything, put side by side, from the user's words:

- **bar:** the reference or quality level the film is held to;
- **medium:** what each part of the film is made with;
- **limits:** what may and may not be shown, named or used.

Propose any bar or limits the user did not name, starting each with `proposed:`.

They clash when the bar needs what no part of the medium can make (flat vector art has no real
light), when the limits hide the subject, or when two of the user's lines rule each other out.

On a clash, ask the owner one question with AskUserQuestion and write nothing until they answer.
Name both sides and offer two or three ways out, your pick first. If delegated, return the question.
Never settle it yourself by lowering the bar, changing the medium or inventing a subject.

## Then: write the options

Write one to three options that differ in what carries the film, not in colour.

Each option has:

- a point of view: a take, a finding or a lesson, not a list of facts;
- a feeling: what the viewer should feel, in one plain sentence. Any feeling; none is preferred;
- a world grounded in the real subject;
- what stays on screen, what changes it, and why. "Nothing stays, because …" is a full answer;
- a technique and why it carries this subject, from the `fv-techniques` index (open one file at
  most) or your own. A reference lends a technique, never a template;
- real material first: real screens, runs, data and places. No invented facts, products or quotes,
  unless the user asks for fiction: then `concepts.md` and `limits` say it is fiction;
- for each part of the film, the simplest medium that explains it. One film may mix several.

In a picture 1080 px wide (9:16, 1:1, 4:5), code must fit about 28 characters a line: show a short
part or wrap it, never shrink it.

`concepts.md` tells each option in a short paragraph: its feeling, its technique and why. If an option
needs a fact that research did not save, add `Flagged: fact: <what is missing>`.

`concept.json` is `{ "options": [ … ] }`, at least one. Every field is one filled line, except `id`,
`material` and `critic` (below). `feeling` is required in new options:

| Field       | Holds                                                               |
| ----------- | ------------------------------------------------------------------- |
| `id`        | the option's id: lowercase words joined by `-`                      |
| `sentence`  | the film in one sentence                                            |
| `feeling`   | what the viewer should feel, in one plain sentence                  |
| `tension`   | the two things that pull against each other                         |
| `carrier`   | what stays, what changes it, and why; or "nothing stays, because …" |
| `grammar`   | how one beat becomes the next, and the pace                         |
| `music`     | the plan, or "none" and why                                         |
| `material`  | a list of `{ "what", "path" }` or `{ "what", "url" }`: the real material used |
| `technique` | its name and why it carries the subject                             |
| `medium`    | what each part is made with, and why that is the simplest           |
| `bar`       | the reference the film is held to                                   |
| `limits`    | what may and may not be shown                                       |
| `drivenBy`  | the real data, run or recording behind the picture, or "none" and what replaces it |

`material` is real footage, images, data or recordings the film shows; `[]` when none.

A `path` names a file in the film folder. Research notes are not material: name the real thing.
Submit refuses the film's own working files. Reread each option's `bar`, `medium` and `limits`
together; a clash there gets the same question.

## Critic

1. Before submitting, launch one subagent with the whole text of
   [the concept critic](references/critic.md), the film folder and no opinion of yours. If you
   cannot, answer its questions yourself.
2. Rewrite or drop each option that fails, and replace one of each `same` pair. Run the critic once
   more. After that, edit wording only: not technique, tension, carrier, grammar, medium or
   `drivenBy`.
3. Drop or keep an option that fails the second run or stays in a `same` pair. Give each kept
   option `critic`: `{ "by", "failed" }`. `by`: `critic`, or `author` if you answered. `failed`:
   the last run's `{ "question", "why" }` per failure, `question` by name, `[]` on a pass. Never
   soften it. With the gate url, tell the owner what you dropped or flagged.
4. When the critic names a part under `feeling`, add `{ "question": "feeling", "why" }` to that
   option's `failed`, on a passing option too. It is a flag for the owner, not a failure: never drop
   or rewrite an option for it. The owner decides whether to cut.

## A moving sketch of each option

After the critic, write one page for each option: `sketches/<id>/<format>.html`, `<format>` being the
first key of `film.json` `formats`.

```html
<!doctype html>
<html lang="en">
  <body style="margin: 0">
    <div id="root" data-composition-id="main" data-no-timeline data-start="0" data-duration="6"
         data-width="1080" data-height="1920" style="position: relative; width: 1080px;
         height: 1920px; overflow: hidden; background: #16181d">
      <div id="a" style="position: absolute; left: 340px; top: 200px; width: 400px;
           height: 400px; background: #e8a33d"></div>
    </div>
    <script>
      const draw = (t) => {
        document.getElementById("a").style.top = `${200 + 200 * Math.min(t, 5)}px`;
      };
      window.addEventListener("hf-seek", (e) => draw(e.detail.time));
      draw(0);
    </script>
  </body>
</html>
```

- `data-width` and `data-height` are the format's `w` and `h`; another size is refused. `data-duration` is 5 to 8.
- Show one thing: the option's main change (its `carrier`).
- Plain shapes in `#3a3f47`, `#8b929c` and `#eceef1`, and one accent, `#e8a33d`. No words, pictures,
  files or sound.
- Draw what changes large: at least 150 by 150 px.
- Move things from `t` alone: no CSS animation, timer, clock or random.
- The last frame stays on screen, so it must read by itself.

Then run `{{profile.cli.name}} render sketches/<id> --json`, again while it is `pending`. Open
`sketches/<id>/strip.png`, eight frames from first to last. If the change does not show, fix the
page and render again. If it `failed`, fix what the miss says. An option whose sketch still fails is
submitted all the same.

Draw the sketch again when the option's `sentence` or `carrier` changes: the old one shows the old
idea.

A sketch is never picture of the film. The picked one's page may start its scene.

## Submit

Offer every `concept.json` option once, by its `id` and `sentence`:
`{{profile.cli.name}} submit <step> --option <id>=<sentence> --json`

`notes` in the answer names each option with no sketch: make it, then submit again.
