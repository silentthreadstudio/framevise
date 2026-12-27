---
name: fv-motion
description: "Explains how things move: easing, Bézier curves, weight, wind-up, overshoot, holds and stagger. Use when anything on screen starts, moves or stops."
metadata:
  version: 1.0.0
---

# Motion

## What it is

Motion is how a thing gets from one state to another: how fast it leaves, where it is quickest, how it stops, and who notices. Two clips can have the same start and the same end and tell two different stories. The story is in the middle.

People read four things in a movement, without knowing it:

- **Cause.** Something pushed it, pulled it, dropped it or called it.
- **Weight.** How hard it is to start and to stop, and what its landing does to others.
- **Character.** Calm, eager, tired, careful, rude.
- **Importance.** What moves alone gets the eye. What rests before it moves gets more.

## What it makes people feel

| The movement | The feeling |
|---|---|
| Fast start, long soft end | it was sent to you; clean, modern |
| Slow start, fast end | it falls, leaves or escapes |
| Slow at both ends | carried on purpose from A to B; calm |
| Same speed all the way | a machine, a belt, time passing |
| A small step back first | effort, intention, "watch this" |
| Goes past and comes back | alive, light, playful |
| Arrives and does not move again | heavy, sure, final |
| Everything else stops | this matters |

## How to choose

Answer these in order. Often the first two are enough.

1. **What causes it?** A hand, a hit, gravity, a call from something else, or itself. The cause decides the start.
2. **What is it made of?** Paper, stone, rubber, light. The material decides the end.
3. **How much should people notice?** A lot: give it a wind-up, room and a rest after. Little: make it short and let it overlap with something else.
4. **What happens to the neighbours?** If it is heavy or fast, something near it should answer.

**A curve** for A to B in a time you choose. **A spring** when it is pushed or answers a hit. **Gravity** when it falls: a drawn curve feels wrong at once. **A hand** when a person moves it. **Pose by pose** when a body acts.

Times are a feeling too. As a start: a small answer 0.1 to 0.2 s, a normal move 0.3 to 0.6 s, a big change of the whole picture 0.6 to 1.2 s. Longer distances and heavier things take longer, but less than double for double the way. Try one, watch it, change it.

## What gives it life

- **A wind-up.** A little back before forward. It also tells the eye where to look.
- **A follow-through.** The loose parts arrive after the body: the lid, the hair, the shadow, the text inside a card.
- **Overlap.** The second thing starts before the first has ended. If each one waits for the other, it feels like a list.
- **Speed that is passed on.** What is hit leaves with the speed of what hit it. The next moment starts with the speed the last one had.
- **Difference.** Three things that land in the same way look copied. Change the time, the angle or the order a little, always from fixed numbers, never from chance at render time.
- **Contrast.** Fast feels fast only next to slow.

## How it goes wrong

| What you see | What people feel | What to try |
|---|---|---|
| Everything uses the same curve and time | a template | give each thing its own cause and weight |
| All pieces start on the same frame | a machine | let them answer in the order the cause reaches them |
| It floats | no weight | real gravity, and a landing that others notice |
| It wobbles like jelly | cheap | more damping, not less stiffness |
| It stops and dies between two moments | forced | start the next one before this one ends |
| It moves while people read | tiring | wait, or move something else |
| It shakes, bounces and glows at once | noise | keep one, remove the rest |

## How to check it

Numbers and still pictures do not show if a movement feels right, but they show many faults.

1. Make a strip of 8 to 12 frames of the move. The gaps between the positions are the speed. Do they say what you meant?
2. Load `scripts/speed.js` in the page and ask it about the move. It says where it is fastest. A jump is a step more than three times as large as the ones before and after it, unless something hit it.
3. Cover the thing that moves. Does something else tell you that it landed?
4. Watch it at full speed, small, on a phone. If you cannot watch, say so to the user and name the second you doubt.

## Open next

| When | Read | Use |
|---|---|---|
| choosing or drawing a curve | [easing](references/easing.md) | `scripts/ease.js` |
| it is pushed, falls, lands, hangs | [weight and springs](references/weight-and-springs.md) | `scripts/spring.js` |
| more than one thing moves | [one after another](references/one-after-another.md) | `scripts/order.js` |
| a pointer, a finger, a drag, a click | [a human pointer](references/human-pointer.md) | `scripts/hand.js` |
| something is carried, swings, bounces, smears | [carrying, swinging, blur](references/carry-and-blur.md) | |
| many things fall, pile up, get pushed | [falling and piling](references/falling.md) | Rapier |
| you want to see four moves at once | `examples/four-moves/index.html` | open it in a browser |

How one moment becomes the next is in `fv-transitions`. How the view moves is in `fv-camera`. Bodies and faces are in `fv-character`.
