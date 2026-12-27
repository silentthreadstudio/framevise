---
name: fv-interface
description: "Shows an app, a site or an AI at work so that it feels real: pages, clicks, drags, typing, results. Use when a product or a screen is in the video."
metadata:
  version: 1.0.0
---

# Interfaces

## What it is

A screen in a video is an actor. People know how screens behave, so they feel at once when nobody is using it. A list of features with a pointer is a slide show.

## First question: the idea of the product, or the product at work?

Ask it early, because these are two films. The idea may be free: the logo builds the page, a plant drinks the app empty. Then take one thing the product does, let it really happen to the screen, and leave everything else out. **At work means that it really works.**

**When it must work, build it small and really.** A page in a browser where things can be taken, dropped anywhere, thrown away. Then somebody plays with it, the play is recorded, and the record is filmed with better cameras. An animated version of the same product, four buttons on a fixed path, felt scripted; the small real one was loved. How: [a play that can be filmed](references/play.md).

## What makes it feel real

- **More than you need, when it is at work.** For the idea of a product, less. A window with an address and tabs, a full list on the side, though only three things are used.
- **Somebody with a will.** Tries a place, does not like it. Too big, then a bit smaller. Drops something. Mistypes and corrects. Plays for a second.
- **Everything has weight.** What is dropped pushes the others, and they answer. What is thrown away flies past us.
- **Cause before effect.** The hand is there, waits a moment, presses, the thing gives way, then it happens.
- **One result that nobody asked for,** and that is better.

## Showing an AI

The common way is a box, a sentence, three dots, a finished result. It shows nothing. Show **what it does to the world that is already there**:
- The words themselves do something: they leave the box and become the material.
- It takes the page apart and builds it again from its own pieces, in front of us.
- It tries, and the first try is wrong in a way that everybody sees. The person says no. The machine offers, the person decides.
- It understands more than was said. "Make it night" does not only change the colour: someone has to take the sun down.
Three to four words in the box are enough. They can be read while they are typed.

## A phone in the picture

One screen with one sentence and one thing to press. Status bar with a time and nothing else. The words get as big as a thumb. In 3D the screen is a plain, unlit picture; put a second, clear sheet over it that only takes the shadow of the finger. When the state changes, let the same screen say it: something empties, turns, falls down. A second screen is seldom needed.

## For a small screen

A wide window in a tall video leaves empty floor. Turn it, go into it, or make its parts twice as big as real ones. Two or three sizes of text, no more. Anything smaller than a thumbnail's title is texture: fine, if nothing depends on it.

## How it goes wrong

| What you see | Try |
|---|---|
| "a script moves it" | the hand misses once, the camera arrives late, one thing is not finished |
| Boxes slide like slides | they push each other: `scripts/states.js` |
| Letters get wide and narrow | never scale a box with text: change its real size and move each word |
| Nobody sees the click | the pressed thing sinks, its neighbours feel it, one sound |
| The page is grey cards | it is a page about something: a real shop, a real pool, with words |
| Everything is explained | take out half of the features |

## Open next

| When | Read | Use |
|---|---|---|
| it must really work | [a play that can be filmed](references/play.md) | |
| elements change size, order, place | | `scripts/states.js` |
| a pointer, a drag, a throw | `fv-motion`, a human pointer | `hand.js` there |
