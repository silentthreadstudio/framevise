---
name: fv-concept
description: Makes a framevise film's storyboard on the concept step - checks that the wished film can be made, saves the story the user said yes to in the chat, draws it as 4 to 8 simple still pictures, one a second, writes concepts.md and concept.json, has a critic judge them, and shows the board. Use on the concept step, or when the user refuses the storyboard, the animatic's story or the idea. Not for research, for movement or for the look.
license: Apache-2.0
metadata:
  version: 0.6.0
---

# The storyboard

The story, seen for the first time: 4 to 8 simple still pictures. A wrong story costs minutes here and
hours later. Read `idea.md` and the research. A picture, link or film from the user without a note in
`research/references.md`: write it first (`fv-research`).

## 1. Can this film be made?

Put three things side by side, in the user's words; what they did not name, you propose, starting with
`proposed:`.

- **bar:** the film or quality it is held to;
- **medium:** what each part is made with;
- **limits:** what may and may not be shown, named or used.

They clash when the bar needs what the medium cannot make (flat drawing has no real light), or when the
limits hide the subject. Then ask one question, with both sides and two or three ways out, your pick
first, and write nothing before the answer.

## 2. The story, in the chat

1. **Three tiny stories, one pick, one question:** `fv-idea`. Did they bring the story themselves? Then
   that one only.
2. **The one they take, second by second,** better with their words until they say yes: `fv-plot`. Before
   that yes there is no drawing and no `concept.json`.
3. **Save it in `concepts.md`:** the sentence of feeling, the table of beats, what is invented, and their yes
   in their own words. A fact that the research lacks: `Flagged: fact: <what is missing>`.

If you were delegated the step, return the text; the main session tells it and brings the answer.

**Their subject stays theirs.** Real material first: real screens, data, places. You may invent a product, a
brand or a scene: call it invented in the chat, in `concepts.md` and in `limits`, and put `A fictional
company` in the film. Never invent a fact, a number or a quote, and nothing about their real brand but a
scene that you call invented.

## 3. Draw it

Draw now, before the forms below: they should see a picture about 5 minutes after their yes. Which
pictures, and how to test them on a stranger: `fv-plot`, [the pictures](../fv-plot/references/sketch.md).

1. Copy [the storyboard page](scripts/storyboard.html) to `sketches/<id>/<format>.html`: the option's id, and
   the first key of `formats` in `film.json`.
2. `{{profile.cli.name}} render sketches/<id> --json`, again while `pending` (about half a minute). Open
   `sketches/<id>/strip.png`: one picture for each second.
3. Now make it yours: `THINGS` first, each alone until it is good; then `PICTURES`. Render, look, mend.

- **4 to 8 s, one held picture a second,** and nothing moves: `data-duration` is the number of pictures.
  Another length or size than the format's is refused.
- **Plain flat shapes,** black on white, one grey, one colour only if the story hangs on it. No light, no
  texture, no dark boxes, no box with a name on it: they would judge that in place of the story.
- What changes is drawn **large.** Words only where the film has them.
- Draw each thing once, near its real outline: the animatic moves these same shapes.

## 4. `concept.json`

`{ "options": [ … ] }`, most often the one story. One filled line in each field:

| Field | Holds |
|---|---|
| `id` | lowercase words joined by `-` |
| `sentence` | the film in one sentence |
| `feeling` | what the viewer should feel |
| `tension` | the two things that pull against each other |
| `carrier` | what stays, what changes it, and why; or "nothing stays, because …" |
| `grammar` | how one beat becomes the next, and the pace |
| `music` | the plan, or "none" and why |
| `material` | a list of `{ "what", "path" }` or `{ "what", "url" }`: real things the film shows, never a note; `[]` for none |
| `technique` | from `fv-connect`, `fv-shapes`, `fv-techniques` or your own, and why it carries this subject |
| `medium` | what each part is made with, and why that shows it best |
| `bar`, `limits` | as in 1 |
| `drivenBy` | the real data or recording behind the picture, or "none" and what replaces it |
| `critic` | `{ "by": "critic", "failed": [] }`, below |

**The critic.** The main session gives one new subagent the whole text of [the critic](references/critic.md)
and the film folder, and no opinion. Mend what fails and run it once more; if that changes what happens,
tell the user that beat again. Write the last answer down as it is: `failed` holds `{ "question", "why" }`
for each failure and for a part it names under `feeling`. No subagents: answer it yourself, `"by":
"author"`.

## 5. Show it

Look at the strip once more: nothing can be drawn while the gate waits. Then
`{{profile.cli.name}} submit concept --option <id>=<sentence> --json`, each option once, word for word, and
`{{profile.cli.name}} gate open concept --json`. Send `sketch.mp4` with the message of `fv-directing`, label
SKETCH. Never explain the story in it.

**They say no.** A picture is unclear: redraw it. The story leaves them cold: **go back to the idea.** Write
in `concepts.md` why this one failed, offer another in the chat (`fv-idea`, "Hear the answer"), and draw
that. After a changed `sentence` or `carrier` the board is always drawn again.
