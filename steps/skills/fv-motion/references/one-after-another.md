# One after another

## What it is

When many things move, their order tells people what caused what, and what to look at first. It is often called stagger. The word makes it sound like a setting, but it is a small story: something happened there, and now it arrives here.

## Three kinds of order

| Order | Says | Good for |
|---|---|---|
| **From the cause outwards** | a wave: something hit here | a landing, a push, a click |
| **In reading order** | read this, then this | lines, menus, steps, a list being explained |
| **By importance** | the hero, then the rest | the first picture of a scene, a title with its details |

Random order says rain, confetti, a crowd. It is good for a mess, and only for a mess.

## How long

What counts is **the whole group, not the gap**. Ten things with 0.1 s between them take almost a second before the last one starts, and people wait. As a start, let the last one begin within 0.2 to 0.4 s, whatever the number. The gaps get smaller as more arrive: people understood the pattern after three.

```js
const { row, wave } = fvOrder;
const starts = row(8, { total: 0.35 });                     // 8 starts within 0.35 s, the gaps get shorter
const y = 40 * (1 - fvEase.arrive((t - 2 - starts[i]) / 0.5));

const delay = wave(cards, { x: 80, y: 600 }, { speed: 4200 }); // when a push from that point reaches each card
const push = 60 * card(t - 1 - delay[i]);
```

## Overlap

The next thing starts when the last one is about two thirds of the way. Then there is always something moving, and the eye is handed from one to the other. When each waits for the other to finish, it becomes a list; when all go together, it becomes a wall.

Leave a gap on purpose before the one that matters. The pause says "now".

## Moving the eye

People see one place at a time, about where the last thing stopped. Let the next thing start there, or let something travel to the new place first. If two things call at once from two corners, half of the people miss one.

## How it goes wrong

- **The same small delay on everything, in every scene.** The first time it is nice, the third time it is a template.
- **The order goes against the cause.** Something lands on the right and the left moves first.
- **Letters one by one in a sentence people must read.** They wait for you. Words or lines are quicker; letters are for one short word.
- **All of them stop on the same frame.** Different starts with the same end still look like a machine.
- **Nothing rests.** After a wave, hold for a moment so that people see the result.
