---
name: fv-camera
description: "Decides where the viewer stands and why it changes: distance, following, reveals, depth. Use when framing a scene or when anything makes the view move."
metadata:
  version: 1.0.0
---

# Camera

## What it is

The camera is the viewer's attention. Moving it says "look here now". Everything else on the screen can be perfect, and a camera that moves like a machine still tells people that nobody is there.

## Before you move it

Write for each move: *to see what?* No answer, no move. Good answers: to come closer to a decision, to follow, to find something that was there all the time, to understand how big it is.

**Near is for a decision, far is for a place.** A film that stays at one distance feels like a screen recording. Go near enough that the change itself is seen: if only a number changes, fill the picture with it.

**Still pictures** have nobody to follow. Then the camera has one reason: from the whole to the detail that answers, or back. Slow, one direction, then a cut.

## A person holds it

- **Late.** It follows 0.2 to 0.4 s behind, runs a little past, and comes back. Locked to its subject, the subject seems to stand still.
- **It does not know the future.** This is what gives a script away. Several viewers called a scene "a script" because the camera was already where the hand was going. Let it arrive after the thing happens, and let it be wrong once.
- **Heavy or light on purpose.** Slow and late is calm, quick and close is worried. In one film it stays the same person.
- **Write wishes, not ways.** `follow()` takes a path that simply jumps: phone, then straw, then plant. It makes the way between them, late and soft. Four lines can be the whole camera of a short film.
- **It rests.** Fast for 0.2 to 0.4 s, with blur, then really still. A long rest may creep closer by about one percent a second. While people read, it hardly moves.

## Framing

- Choose the picture for the smallest screen: a wide window in a tall film leaves empty floor above and below. Go into the window, turn it, or make its parts bigger.
- Leave room for what is about to enter, and for the hand that works there. Framings made for a still often have none.
- The thing we wait for is never at the edge at the fastest moment.
- A real screen needs calm: move after the hand has started, let the part that matters fill three quarters, and never go closer than its own pixels.

## A reveal

The best ones change where we stand and nothing else: the thing was always there. A page that seemed flat leans and has a side. Streets, seen from high up, are a word. The size should arrive a little before the turn ends.

## How it goes wrong

| What you see | Try |
|---|---|
| Camera and subject start and stop in the same frame | follow late, `scripts/follow.js` |
| A zoom that rushes at one end | zoom in ratios: give `follow()` the logarithm of the height you see |
| Every scene pushes in slowly | keep one, cut the others, change the distance instead |
| A turn so fast that everything smears | half the speed, or go up and back and come in again |
| Panels slide over each other like stickers | one camera and one world for all of them |
| It floats all the time | rest |

## Check

Print the speed of subject and camera side by side. Look at a strip of the fastest second: is the subject inside, can the new place be recognised before we stop? Then ask somebody new: does a person or a script hold it?

## Open next

| When | Use |
|---|---|
| it follows something, or several flat panels share one space | `scripts/follow.js` |

In 3D, let it follow five numbers: the point it looks at (x, y), the logarithm of the height that is seen there, turn and tilt. Then distance = height / (2 * tan(half the lens angle)).

Real depth is in `fv-3d`. Jumps from one place to another are in `fv-transitions`.
