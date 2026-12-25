# The plan of a hand-over

**What it says to the viewer:** the film is one thing that goes on, not a row of pages.

Begin a first film with one join, not with three in a row.

## Nothing changes shape

Try this first. Everything else leaves, and one form stays whole. In a film that worked, the sun over
the hills was an eye's iris: it only moved to its place and grew. A line drawn from both corners inwards
was the upper lid; the nearest hill's ridge bent up into the lower lid; the sky between them paled; one
blink. An earlier try closed the lids over the sun and snapped them open: it looked collapsed. Every frame
on the way must be a good picture.

## One film, one clock

**A part is a stretch of time, not a page.** Ask the film for second 21.4 and it draws that frame. The
travelling thing is worked out **once** and every part reads it, so it cannot jump. In two pages it
exists twice, joins get dear, and you will choose cuts. A joined film is good as one scene.

**The chain,** written before anything is drawn: *shape · what it is here · what turns it into the next, and
why*. Each place must be known in one second, and the shape must mean more in the last than in the first.
A link that only looks alike comes out.

**The order of making,** once the user has said yes to the sketch (`fv-plot`):

1. The first and last picture, side by side.
2. The joins, before the parts: eight frames each. Ugly in between? These two do not belong together:
   change the story, not the easing.
3. **The whole film in grey,** full length, with rough sounds (`fv-eye` 1).
4. A few finished seconds: the riskiest turn, 5 to 15 s.
5. The whole film, finished. What is approved stays: a note changes its own seconds. Sent back twice
   means a new idea (`fv-eye` 7).

## When you do need two pages

Give both pages the same five numbers for the travelling thing at the change: **x, y, size, speed across,
speed down.** `glide` takes a place and a speed at each end. In `examples/gust` they are the constant
`START`; the ball is caught with `glide(t, [0, x, speed across], [0.55, 540, 0])`, and the same for y.

Keep the changing frame empty but for the one thing. Say in `film.json` what is carried
(`"carries": [{ "element": …, "how": … }]`). `check continuity` then finds a name that is missing on one
side. It does not look at the picture: the strip does.

## A worked case: one gust

**Copy:** `examples/gust`, 8 s. A tent becomes a sailing boat, and the boat a gull.

```
tent becomes boat, because a gust tears it from the ground
1 parts: pole becomes mast, two cloths two sails, groundsheet hull, ropes stays, the ground the water;
  the pegs leave, pulled out by the ropes
2 stays: the ball on top, the pole's place, the lean of the wind
3 first still frame: it floats low between waves, sails full
```

It is known as a tent by how it is built (0.0 to 1.1). Then **nothing** but a shiver of the cloth and
streaks of wind: the cause is seen before it acts. At 2.0 the ropes snap; cloths go first, the pole 0.06 s
later, the sheet 0.12 s. The boat sails, the waves grow, and at 4.95 a wave throws it: sails become wings.

**Change, in this order:** `1 SHAPE`, the three lists of corners, one part at a time; `3 TIMES`, the causes;
`2 PATH`, how it rides. **Sound:** wind from 1.65 to the end; a snap at 2.0; a
thump at 4.95; two wing beats.

What makes it hold: **one cause** for all of it; **one bright thing** that never leaves the top; **a job for each
part in every picture** (write three columns, one row a part; an empty field is a part that must be seen to
leave); the **same number of corners** in all pictures; a **rest** before each change.

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| A form assembled itself out of nothing, half shut | collapsed | build it, already open, from things in the scene |
| A join jumped into another material (flat paper into 3D) | machine-made | stay in one material |
| A plain shape with text wiped over the picture | a template | give the wipe a body and a cause |
| The last picture was a list of parts (a gull with leaves for wings) | a toy | draw each picture alone first, until it is right with no movement |
| Water rose from below to meet the boat | a second thing arriving | the ground line itself gets deep |
