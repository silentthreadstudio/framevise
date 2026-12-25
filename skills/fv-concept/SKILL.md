---
name: fv-concept
description: Runs a framevise film's concept step - checks that the bar, the medium and the limits can hold together, has the idea and then the story told in the chat until the user says yes, writes concepts.md and concept.json, has a critic judge them, and renders a short moving sketch. Use on the concept step, or when the owner asks to rework a concept. Not for research, the look or the script.
license: Apache-2.0
metadata:
  version: 0.5.0
---

# Concept

Read `idea.md` and the research files, `research/references.md` among them. If the user gave a
picture, link or film that has no note there, write one first, as `fv-research` says.

If `idea.md` brings a subject, keep it, and keep the user's words. If it brings only references or a
technique, propose fresh subjects where the technique means something. Never fall back on the user's
own brand or past films.

## First: can this film be made?

Before writing anything, put side by side, from the user's words:

**bar**, the reference or quality level the film is held to; **medium**, what each part of the film
is made with; **limits**, what may and may not be shown, named or used.

Propose what the user did not name, starting with `proposed:`. They clash when the bar needs what no
part of the medium can make (flat vector art has no real light), when the limits hide the subject,
or when two of the user's lines rule each other out.

On a clash, ask the owner one question with AskUserQuestion (delegated: return it) and write nothing
until they answer. Name both sides and two or three ways out, your pick first. Never settle it
yourself.

## Then: ideas, and the story, in the chat

Only the main session talks to the user. If you were delegated, return the text for it, and go on
with their answer. That the story is told and improved until they say yes is CONFIRMED (`fv-plot`).

1. **Two or three ideas** with `fv-idea`: two sentences each, and which one you would take. They
   differ in what happens, not in colour. One is enough when the user has given the story.
2. **The chosen one as a story,** grown and tested with `fv-plot`, then told beat by beat in the
   chat. Make it better with them until they say yes. Write no `concept.json` and draw nothing
   before that.
3. **Save it in `concepts.md`:** the sentence of feeling, the table of beats, their yes in their
   words, and what you invented. Seconds are free there; in `script.md` each number needs a fact.

A yes in the chat is not the approval: that is given at the gate, when they have seen it move.

## The files

`concepts.md` also tells each option in a short paragraph: its feeling, its technique and why. If an
option needs a fact that research did not save, add `Flagged: fact: <what is missing>`.

An option has a point of view, a world grounded in the real subject, and real material first: real
screens, runs, data and places. No invented facts, products or quotes; an invented scene is said to
be invented. If the user asks for fiction, `concepts.md` and `limits` say it is fiction. Its
technique may come from `fv-connect`, `fv-shapes`, `fv-techniques` or be your own. In a picture 1080
px wide, code fits about 28 characters a line.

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
| `medium`    | what each part is made with, and why this one shows it best         |
| `bar`       | the reference the film is held to                                   |
| `limits`    | what may and may not be shown                                       |
| `drivenBy`  | the real data, run or recording behind the picture, or "none" and what replaces it |

`material` is real footage, images, data or recordings the film shows; `[]` when none.
A `path` names a file in the film folder: the real thing, not a research note. Submit refuses the
film's own working files. Reread `bar`, `medium` and `limits` together: a clash gets the same
question.

## Critic

1. When the files stand, the main session launches one subagent with the whole text of [the concept
   critic](references/critic.md), the film folder and no opinion. An author who was delegated the
   step cannot: return, and say that the critic is next. If nobody can, answer it yourself.
2. Rewrite or drop each option that fails, and replace one of each `same` pair. Run the critic once
   more. After that, edit wording only: not technique, tension, carrier, grammar, medium or
   `drivenBy`. If it changes what happens, tell the user that beat again.
3. Drop or keep an option that fails the second run or stays in a `same` pair. Give each kept option
   `critic`: `{ "by", "failed" }`. `by`: `critic`, or `author` if you answered. `failed`: the last
   run's `{ "question", "why" }` per failure, `question` by name, `[]` on a pass. Never soften it.
   With the gate url, tell the owner what you dropped or flagged.
4. When the critic names a part under `feeling`, add `{ "question": "feeling", "why" }` to that
   option's `failed`, on a passing option too. It is a flag for the owner, not a failure: never drop
   or rewrite an option for it. The owner decides whether to cut.

## A moving sketch of each option

What it is for and how it is drawn: `fv-plot`, [the sketch](../fv-plot/references/sketch.md). After
the critic, write one page for each option: `sketches/<id>/<format>.html`, `<format>` being the
first key of `film.json` `formats`.

```html
<!doctype html>
<html lang="en">
  <body style="margin: 0">
    <div id="root" data-composition-id="main" data-no-timeline data-start="0" data-duration="6"
         data-width="1080" data-height="1920" style="position: relative; width: 1080px;
         height: 1920px; overflow: hidden; background: #ffffff">
      <div id="a" style="position: absolute; left: 340px; top: 200px; width: 400px;
           height: 400px; background: #111111"></div>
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
- `data-width` and `data-height` are the format's `w` and `h`; another size is refused.
  `data-duration` is 5 to 8.
- Show the seconds that carry the idea, mostly a turn, at the speed they will have in the film.
- Black on white, few lines, one grey, one colour only if the story hangs on it. Words only where
  the film has them. No sound: this render is silent.
- A sheet of still drawings for the whole film may be a page of its own, `sketches/<id>-sheet/`.
- Draw what changes large: at least 150 by 150 px. The last frame stays on screen: it must read by
  itself.
- Move things from `t` alone: no CSS animation, timer, clock or random.

Then run `{{profile.cli.name}} render sketches/<id> --json`, again while it is `pending`. Open
`sketches/<id>/strip.png`, eight frames from first to last. If the change does not show, or it
`failed`, fix the page and render again. An option whose sketch still fails is submitted all the
same.

Draw the sketch again when the option's `sentence` or `carrier` changes. A sketch is never picture
of the film; the picked one's page may start its scene.

## Submit

First let a stranger look (`fv-viewer`), and mend what it missed. Then offer every `concept.json`
option once, by its `id` and `sentence`:
`{{profile.cli.name}} submit <step> --option <id>=<sentence> --json`

`notes` in the answer names each option with no sketch: make it, then submit again.
