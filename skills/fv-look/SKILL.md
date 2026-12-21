---
name: fv-look
description: Directs a framevise film's look from the approved concept, as stylesheet.md plus the palette and type tokens and text floors in film.json. Use on the look step, or when the owner sends notes on the look. Not for concept options, styleframes, beats or animation code.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# Look

## Hold to what was approved

Read `concepts.md` and `concept.json`, and take the option the owner picked at the concept gate. If
there are several and you were not told which, ask which and stop.

Its `sentence`, `bar` and `medium` are fixed, and its `limits` still hold. If a good look needs one
of them to change, say which one and why, write nothing and stop. Changing it is the owner's call
and reopens the concept gate.

## Write `stylesheet.md`

- **Technique:** its name, and why it carries this subject. The technique is the subject. A
  reference lends a technique, never a template.
- **Medium:** the approved one, and why it is the simplest that explains.
- **Palette:** each colour with its role.
- **Type:** faces (licensed for this use), sizes and where each is used.
- **Composition:** the subject fills the frame; where titles and captions sit in each declared
  format. Each format is designed, never cropped from another.
- **Motion:** every element moves with intent, every transition has a cause, no zoom-and-fade
  montage, no still held over 1 second.
- **Not this:** what would make it look like a template or like the last film.

It is a new look for this film, and it serves every sentence the film will say.

## Write `film.json`

Change only these, and keep the file's other fields exactly as they are:

- `world.tokens`: the palette and type from the stylesheet, as flat name and string pairs;
- `formats.<id>.floors` of the formats already there: `textPx`, `labelCapPx` and, when code is
  shown, `codePx`. Never below a 40 px cap height on a 1080 px short side.

Write no compositions, stills or beats. Write only the files the step's `expects` lists.
