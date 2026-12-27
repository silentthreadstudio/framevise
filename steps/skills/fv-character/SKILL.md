---
name: fv-character
description: "Gives somebody a body, a will and feelings: animals, people, things that act. Use when a video has a character, or an object that must seem alive."
metadata:
  version: 1.0.0
---

# Characters

## What it is

A character is somebody who wants something and does not get it at once. Eyes and a mouth do not make one. A lamp that hesitates is a character; a dot with a face is decoration.

## Before you draw

Write four lines:
- **What does he want?** Now, in this scene, with his body.
- **What is in the way?** Best is the subject of the video itself. A film about a bug: the bug happens to him. He does not explain it, he suffers it.
- **What does he do when it fails?** That is who he is: proud, polite, angry, tired.
- **What does he never do?**

The user's own character comes first: read all that exists about him, and change nothing of his looks without asking.

## Make him different

Several characters in one material look like one character in costumes. Change at least two: **the material** (ink, clay, fur, paper, metal), **the outline,** **the way he moves.** Test: all of them in black, side by side, in one height. Then without pictures: can you tell from three seconds of movement who it is? The pigeon's head jumps and rests while the body goes on. The tortoise starts late. The printer moves in steps.

## Acting

1. **Eyes first,** then the head, then the chest, then the hand. 0.1 to 0.15 s between them. Nothing starts together, nothing stops together.
2. **The reaction gets more time than the event.** A hit takes 0.25 s. The look after it takes 1.5 s. After something big: half a second to almost a second of nothing, no sound, and then he reacts.
3. **One thought at a time.** He sees, he understands, he decides, he does. Each can be read.
4. **Holding still is alive:** breath, a blink at an uneven time, a small shift of weight.
5. **Show the wrong way, then the same action right.** People compare and understand without words.
6. **The voice says less than the picture:** "...Ah."
7. **Success makes the next problem.**
8. **Two wills in one body** are funny at once: the head wants to sleep, the legs do not.
9. **The joke needs a freeze.** The thing stops exactly while he looks, one second, no sound. He turns away, and it goes on.

## Bodies

- **He touches what he moves.** Something that pulls, holds or throws needs a part that grips, and the thing gives way exactly there. Without contact it looks like two pictures sliding.
- **Feet are places, not angles.** A foot is put down and stays until it is lifted. The body is between the feet.
- **Hands go to a place in the room,** the elbow follows (`arm` in `scripts/act.js`).
- **Weight is lateness:** the hip gets there first, the head 0.03 s later, the elbows 0.06 s later and go a little past. A squash when he lands, a stretch when he is pulled, one or two frames each.
- **Between two drawings nothing may jump:** no side, length or angle changes in one frame. Change the drawing while he is thinnest in the turn or squashed.
- **A head that turns:** put eyes, ears and nose as points on a ball, turn the ball, draw what is in front. Easier and calmer than swapping drawings.
- **Long bodies** (cat, stoat, snake): a spine of 6 to 10 points that keeps its length. Each point gets the order a little later than the one before.
- 12 drawings a second look made by hand. The camera still moves 60 times a second.

## How it goes wrong

| What people say | Why | Try |
|---|---|---|
| "strange when he moves" | parts start and stop together, or a drawing jumps | let the parts leave one after another; look at each frame of the change |
| "strange when he runs" | the run drawings have different sizes | one height, one ground line for all, or do not let him run |
| "the hands" | they change from near to far | few hand poses, one outline method for all distances |
| "all the same" | same material, same rhythm | see above |
| He explains | he is a presenter | let it happen to him |
| Nobody feels anything | he gets what he wants | take it away once |

## Open next

| When | Read | Use |
|---|---|---|
| you make him act | | `scripts/act.js` |
| he speaks | [speaking](references/speaking.md) | |
| he is drawn with a line | `fv-drawn` | `pen.js` there |
| he is made of paper, clay, plastic | `fv-3d` | |
