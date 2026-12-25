# The plan of a hand-over

**What it says to the viewer:** the film is one thing that goes on, not a row of pages.

**Copy:** `examples/gust`, 8 s, the worked case below. **Mark: planning a whole hand-over like this is TO
TEST.** A blind test of such plans had no winner. Each single join is better proved than the
plan. Do not begin a first film with three changes in a row: begin with one.

## Three ways that worked, from the simplest

- *Nothing changes shape.* Everything else leaves and one form stays: the lit circle of a road seen
  from above was already the rim of a plate. Try this first.
- *It opens.* A card's own rectangle grew into the whole screen in 0.55 s ([unfold](unfold.md)).
- *It changes, by parts.* About 2 s for awning to bridge, in uneven steps ([parts](parts.md)).

## One film, one clock

PROPOSED, craft. **A part is a stretch of time, not a page.** Ask the film for second 21.4 and it
draws that frame. The travelling thing is worked out **once**, and every part reads it, so it cannot
jump. In two pages it exists twice, joins get dear, and you will choose cuts. So make the film one
scene (in framevise, TO TEST).

The order of making, once the story is told and the user has said yes to the sketch (`fv-plot`). PROPOSED;
that a few finished seconds come before the whole film is CONFIRMED:
1. The first and last picture, side by side.
2. The joins, before the parts: eight frames each. Ugly in between? These two do not belong
   together: change the story, not the easing.
3. **The whole film in grey,** full length, with rough sounds. Working in grey is CONFIRMED
   (`fv-eye` 1).
4. A few finished seconds: the riskiest turn, 5 to 15 s. If the film stands on bodies or a new material, before the
   look's stills. TO TEST.
5. The whole film, finished.
6. After any change, render and look at the whole. A good piece is not a good film. CONFIRMED.
7. Write down what is approved, and leave it alone: a note changes its own seconds. Sent
   back twice means a new idea (`fv-eye` 7).

## When you do need two pages

Write down what the travelling thing is at the change, and give the same five numbers to both pages:
**x, y, size, speed across, speed down.** `glide` takes a place and a speed at each end, so the old
page can end at a speed and the new one can start with it.

In `examples/gust` these are the constant `START`; the ball is caught with
`glide(t, [0, x, speed across], [0.55, 540, 0])`, and the same for y.

Keep the changing frame empty but for the one thing: what is new comes in from the second or third
frame on, and what is old has left before the last. Say in `film.json` what is carried
(`"carries": [{ "element": …, "how": … }]`). `check continuity` then finds a name that is missing on
one side. It does not look at the picture: the strip does.

## A worked case: one gust

Ours, rendered in framevise. A tent becomes a sailing boat, and the boat a gull. The tent is built by
its cause, part after part, and so is known before it changes.

```
tent becomes boat, because a gust tears it from the ground
1 parts: pole becomes mast, two cloths two sails, groundsheet hull, ropes stays, the ground the water;
  the pegs leave, pulled out by the ropes
2 stays: the ball on top, the pole's place, the lean of the wind
3 first still frame: it floats low between waves, sails full

boat becomes gull, because a wave throws it into the same wind
1 parts: sails become wings, mast body, hull tail, stays the lines on the wings; the water falls away
2 stays: the ball, now the head; the speed upwards
3 first still frame: wings spread, a beak, clouds going down past it
```

**Change, in this order:** `1 SHAPE`: the three lists of corners for one part, then for the next.
`3 TIMES`: the causes. `2 PATH`: how it rides. **Sound:** wind from 1.65 that never stops until the end;
a snap at 2.0 as the ropes go; water; a thump under the boat at 4.95; two wing beats; quiet.

| Second | What happens | Why there |
|---|---|---|
| 0.00 | the ball flies in from the page before, same place, size, speed | the join |
| 0.12 to 0.55 | the pole rises, the ball lands on it | the ball causes the tent |
| 0.60 to 1.10 | the cloths fall from the top, ropes go out, pegs go in | parts come in one after another |
| 1.35 to 2.00 | **nothing** but a shiver of the cloth, and the first streaks of wind | it must be known as a tent, and the wind must be seen before it acts |
| 2.00 | ropes snap, pegs fly, all leans | the cause |
| 2.30 to 3.15 | cloths first, pole 0.06 s later, sheet 0.12 s, ropes last. The ground line gets deep | one change that runs through the thing |
| 3.15 to 4.35 | the boat sails | the rest between two changes |
| 4.35 to 4.95 | the waves grow | the second cause |
| 5.05 to 5.80 | wings, body, tail, beak | in the air, while it still rises |
| after | two wing beats, then it glides | it has arrived |

What makes it hold, so copy this and not the boat:
- **One cause for all of it.** The wind that shakes the tent is the wind the gull flies on.
- **The one bright thing never leaves the top** and never changes colour. The eye sits there.
- **Each part has a job in every picture.** Write the table of parts first: three columns, one row a
  part. A row with an empty field is a part that must be seen to leave.
- **The parts have the same number of corners in all pictures**, drawn in the same order. Straight
  edges get in-between corners too, so that a cloth can fill with wind.
- **Rest before each change** (0.65 s and 1.2 s here), or the names are never read.

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| A form assembled itself out of nothing, and looked half shut | collapsed, unclear | build it, already open, from things in the scene |
| One join jumped into another material (flat paper into 3D) | strange, machine-made | remove it; stay in one material |
| Cards sliding over cards | cheap | the thing itself changes: cut the number, do not cover it |
| A plain shape with text wiped over the picture | a template | give the wipe a body and a cause: here, a stamp that hits the lens and leaves worn ink |
| The last picture was a list of parts, not the thing (a gull with leaves for wings) | an insect, a toy | draw each picture alone first, until it is right with no movement at all |
| Water rose into the frame from below to meet the boat | a second thing arriving | the ground line itself gets deep |

**Look for in the strip:** eight frames, four on each side. The thing stands where the last frame left
it, plus one step of its speed. **Mark:** the five numbers PROPOSED; the plan and the worked case TO TEST.
