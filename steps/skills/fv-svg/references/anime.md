# Anime.js
*Tried with 5.1.0. MIT licence. Look up the current documentation before you use a part that is not here; version 3 code from the internet does not work.*

**What it is best at:** a timeline of many small moves, staggered starts, springs, drawing lines, following a path. Everything here can also be done with a few functions of `t`; take it when there are more than about ten moves.

```js
const { createTimeline, stagger, spring, svg } = anime;
const tl = createTimeline({ autoplay: false })
  .add(svg.createDrawable('#line'), { draw: ['0 0', '0 1'], duration: 700, ease: 'inOut(3)' }, 0)
  .add('.dot', { scale: [0, 1], ease: spring({ mass: 1, stiffness: 300, damping: 18 }), delay: stagger(60) }, 400);
window.draw = (second) => tl.seek(second * 1000, true);     // true: no callbacks
```

## What cost us time
- **`autoplay: false`,** and only `seek` moves it. It counts in milliseconds.
- **Nothing in callbacks.** Text or a class that a callback changes is wrong when you go back in time. Set it from `second`.
- **Springs:** heavy = more mass **and** more damping. More mass alone wobbles like jelly. With `bounce` or `duration`, mass and speed are ignored. The time it reports until rest is about twice what the eye sees.
- **`createLayout`** is made for live pages. When it reaches its end, it removes its styles, and going back draws a wrong page. For a film use `scripts/states.js` of `fv-interface`.
