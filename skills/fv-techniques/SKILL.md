---
name: fv-techniques
description: Five ways to explain something true in a framevise film - drawing from the real data, building an idea piece by piece, following a signal, comparing fairly, making a number felt - and the traps of SVG drawing. Use when a beat has to explain, compare or count, and when a scene names one of these cards. Not for joins (fv-connect), movement (fv-motion), the camera (fv-camera), words on screen (fv-frame), sound (fv-sound) or the look.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Techniques for explaining

A technique is a mechanism, never a look and never an idea. First the story (`fv-plot`): a card
cannot make a film out of facts in which nothing happens.

## How to choose

1. Write one sentence: what must the viewer get from this beat?
2. Compare the lines under that job in the index. Open only the card you picked, at most two for a
   beat.
3. Fill its "Write first" sentence. If you cannot, drop it.
4. Name it in the scene's `techniques` in `film.json`, with the reason.

"Start near" means a starting value: move it when the frame asks. The cards are not marked: they are
common practice, and nobody whose films taught us has judged them.

## Index

### Show how it works

- See that the picture is the real thing → [Let the model draw it](references/let-the-model-draw-it.md). Not: you have no data or rule to draw from.
- Put an idea together piece by piece → [Build it as it is said](references/build-it-as-it-is-said.md). Not: the whole must be seen at once.
- See what caused what → [Signal on the real path](references/signal-on-the-real-path.md). Not: there is no real connection to travel.

### Show what changed or differs

- Judge a difference correctly → [Fair comparison](references/fair-comparison.md). Not: the two share no scale.

### Show how much, when or where

- Feel how big a number is → [One unit you can count](references/one-unit-you-can-count.md). Not: the exact figure is all that matters.

## Elsewhere

| You want | Open |
|---|---|
| one thing to become the next, a cut on a likeness, a way into a screen or a word | `fv-connect` |
| arrive, leave, overlap, land | `fv-motion` |
| a map that stays in the head, a fast move to another place | `fv-camera` |
| one thing lit in a busy frame, words that act | `fv-frame` |
| the sound of a contact, a voice over music | `fv-sound` |
| a line, a drawing, growth, a rope | `fv-shapes` |

## When drawing in SVG or WebGL

Read [SVG and drawing traps](references/svg-traps.md) before you draw strokes, morph shapes or plan
a fluid. It does not count toward the two cards.
