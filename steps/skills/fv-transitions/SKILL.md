---
name: fv-transitions
description: "Turns one moment into the next so it feels caused, not cut: jumps, morphs, match cuts, plain cuts. Use when two scenes or two states must meet."
metadata:
  version: 1.0.0
---

# Transitions

## What it is

A transition answers one question: why are we somewhere else now? If something in the picture causes it, people do not see a transition, they see a story. If nothing causes it, they see an effect.

## Name the cause first

Say it in one line before any code: *the page becomes the AI, because the button is pressed so deep that it throws us through.*

| Cause | What it looks like | What it needs |
|---|---|---|
| **Pushed** | it is pressed, bends, and lets go | the press gets deeper until the release, never a hold that stands still |
| **Falls** | weight pulls us down | a longer grip before, a landing that others feel |
| **Pulled** | someone drags the next thing in | the hand comes first, the thing follows late |
| **Opened** | the clicked thing is the door | the next place is seen inside it before we arrive |
| **Torn, wiped, covered** | something passes and leaves another world | it must be big and have a reason to pass |
| **It travels** | no cut at all: one world, a thing goes from A to B and we go after it | both places really exist; something to see on the way, or the way is short |
| **Flat becomes solid** | a drawing on a screen goes on as a real thing | the edge of the frame hides the seam; one function of the way for both sides |
| **Changes by itself** | the outline becomes another thing | both outlines nearly agree; else use its parts |
| **None** | a plain cut | courage. A cut on a movement or a beat is better than a weak effect |

Then: what does the last moment give to the next one? Take at least one, better two: **the same place on the screen, the same shape, the same speed and direction, the same colour, the same thing.**

## How to make it smooth

1. **Write both sides first.** Where is everything, and how fast does it move, at the last frame of A and the first frame of B? A still picture that only says where things are gives a stop in the middle.
2. **Carry the speed over.** B starts with the speed A ended with. `scripts/match.js` does it for a size, a place and an angle; a spring takes it as its first speed (`fv-motion`).
3. **Swap at the fastest frame,** when the two are in the same place. No fade.
4. **Show the next world early.** Inside the letter, behind the torn edge, in the hole.
5. **Let the neighbours answer,** late and each a little different.
6. **Read the fast part picture by picture.** A ring that passes in one frame is a flash; in four or five frames it passes us. An empty stretch longer than four frames is a hole.
7. **Rest.** After a big one, something stands still for half a second.

## How many

One or two big ones in a short film. The others are cuts, or things that simply go on. If every join is a wonder, none is. Mix the lengths: some of 0.2 to 0.3 s, one or two of a second or more.

## How it goes wrong

| What you see | Why | Try |
|---|---|---|
| It feels forced | no cause, or the cause comes after | show the cause before, and big enough |
| It stops and starts again | both sides rest at the join | give both the same speed there |
| A fade in disguise | two pictures lie over each other | one thing stays, the rest leaves |
| The middle is a blob | the outlines do not agree | turn one, take its parts, or cut |
| A zoom into a thing, black, next scene | everybody does it | the thing must be a real way in, and we see where it goes |
| Nobody knows where to look | the new thing is somewhere else | put it where the eye already is |

## Open next

| When | Read | Use |
|---|---|---|
| you know the cause and want ways to show it | [ways to join](references/ways.md) | |
| something in A must lie exactly on something in B | [ways to join](references/ways.md), match cut | `scripts/match.js` |
| one outline becomes another | `fv-svg`, morphing | |
