# Interfaces that people believe

Everybody uses a screen for hours a day, so everybody sees what is wrong with a drawn one, and then stops believing the
film. PROPOSED, from one approved sketch, not yet a film: the rules are our reading. The numbers are ours, TO TEST.

**Whose screen is it?**
- *The person's own product:* the real screen, captured or rebuilt exactly, with its real words. Invent no feature.
- *Any other:* design your own. No other company's layout, icons, colours, sounds or name. People should think "a
  chat", "a map", never the name of one.

## What has to be there

1. **A real place to be.** A header that says where we are, a way back, content above and below that goes on past the
   edge. A box in an empty frame is an icon of an app.
2. **Real menus, whole.** A long press lifts the thing it was made on, dims the rest and opens a menu **next to it**, with
   all the items that such a menu has, in a believable order. The one that matters is not alone and not already lit.
3. **Every state, drawn:** at rest, pressed, waiting, done, failed, empty. The press shows on the control *before* anything
   answers. "Sent" and "seen" are two pictures.
4. **A keyboard that types.** The layout of its language. The key that is hit gives way; its letter comes in the same frame.
   The cursor stands behind the last letter. It rises with the screen above it, and it does not cover the field.
5. **Data that agree.** Clock, date headings, battery, order of the list, counters. Later things are lower or higher,
   always the same way. The battery does not rise between two scenes of one evening. The count is what we can count.
6. **Two devices are two devices.** The same exchange is mirrored on the other one: what is mine here is theirs there. Another
   size, theme, battery and keyboard, but the same minute. **One colour for each person, on both.**
7. **Real speed, then a rest.** A finger holds about half a second before a menu comes. People stop between words. Then the
   film may look closer, or cut a wait, but not slow the machine down.

**Only a part is shown.** For the film one thing on this screen matters (`fv-frame` 5). Come close, dim the rest, and
keep it alive but quiet. The full screen is seen once, so that people know where they are.

## One list for all screens

Two pages with a clock each will disagree. Write what happens once, and let each device read it:

```js
const EVENTS = [                                              // seconds of the film
  { at: 1.0, who: "rosa", what: "Court 2 is free at six" },
  { at: 3.4, who: "ivo", what: "Book it", seen: 4.6 },
];
const DEVICES = { rosa: { battery: 71, theme: "light" }, ivo: { battery: 34, theme: "dark" } };
const COLOUR = { rosa: "#c8553d", ivo: "#2f6f8f" };           // one for each person, on both screens
const DAY = { from: 17 * 60 + 42, minutesEach: 0.25 };        // 17:42; four seconds of film are a minute
const two = (n) => String(n).padStart(2, "0");
/** What the screen of `owner` shows at second t: draw this, and nothing that is not in it. */
function screen(owner, t) {
  const now = Math.floor(DAY.from + t * DAY.minutesEach);
  const stamp = (at) => { const m = Math.floor(DAY.from + at * DAY.minutesEach); return `${two(Math.floor(m / 60))}:${two(m % 60)}`; };
  return {
    clock: `${two(Math.floor(now / 60))}:${two(now % 60)}`,
    battery: DEVICES[owner].battery - Math.floor(t / 40),     // it only falls
    theme: DEVICES[owner].theme,
    rows: EVENTS.filter((e) => t >= e.at).map((e) => ({
      text: e.what, side: e.who === owner ? "right" : "left", colour: COLOUR[e.who],
      time: stamp(e.at), seen: e.seen !== undefined && t >= e.seen,
    })),
  };
}
/** A finger: down at `at`, held, the menu after `hold`. `press` is 0 to 1, for the thing under it. */
const longPress = (t, at, hold = 0.5) => ({ press: Math.min(1, Math.max(0, (t - at) / 0.12)), menu: t >= at + hold });
```

## Check

- Stop at any frame and read it as the owner of that phone: the time, the last row, the battery. Is there a frame that could
  not be?
- Lay both devices beside each other at one second. Do they tell the same evening?
- Every word is read by somebody: names, times, small print. An invented name is said to be invented. A small text that
  nobody has to read is declared (`glanceAreas`, in `fv-styleframes`).
- Ask a stranger: "What can you do on this screen?" They name an app: change the design. They cannot say: a control is
  missing.
