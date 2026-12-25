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

**The joins come before the parts:** five stills of each. Ugly in between? These two do not belong together:
change the story, not the easing. The order of the whole work is in `fv-directing`.

## When you do need two pages

Give both pages the same five numbers for the travelling thing at the change: **x, y, size, speed across,
speed down.** `glide` takes a place and a speed at each end. In `examples/gust` they are the constant
`START`; the ball is caught with `glide(t, [0, x, speed across], [0.55, 540, 0])`, and the same for y.

Keep the changing frame empty but for the one thing. Say in `film.json` what is carried
(`"carries": [{ "element": …, "how": … }]`). `check continuity` then finds a name that is missing on one
side. It does not look at the picture: the strip does.

## A worked case

`examples/gust`, 8 s: a tent becomes a sailing boat, and the boat a gull. One wind causes both changes; one bright
ball never leaves the top; each part has a job in all three pictures; between two changes it rests, 1.2 s. The
first change, part by part: [parts](parts.md).

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| A join jumped into another material (flat paper into 3D) | machine-made | stay in one material |
| A plain shape with text wiped over the picture | a template | give the wipe a body and a cause |
| The last picture was a list of parts (a gull with leaves for wings) | a toy | draw each picture alone first, until it is right with no movement |
