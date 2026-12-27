---
name: fv-3d
description: "Makes real depth in the browser: objects, light, materials, a camera. Use when something must turn, open, have weight in the hand or be flown through."
metadata:
  version: 1.0.0
---

# 3D

## What it is

3D gives a thing a back, a thickness and a place in the light. People believe it is there. That is all it gives: a dull idea in 3D is a dull idea that takes longer to render.

## When it earns its cost

- The thing must **turn, open, be flown through** or pass in front of others.
- Its **material** is the point: glass, honey, metal, rubber, something people want to touch.
- **The turn itself says something.** A page that looks flat, tilts, and has a side. Depth that arrives as a surprise is worth more than depth from the first second.

When not: flat design with a small tilt, letters that must be read, icons, charts. People were shown in simple 3D and it looked like toys: "fake and cheap". If a person must appear, show a hand, a sleeve, what they hold, or draw them.

## The order

1. **One still, one object, the real light,** close up. Only when you want to touch it, make the rest. If it is wrong twice, change the material or the object, not the numbers.
2. **The light and what is mirrored.** This decides more than the model. [Light and material](references/light-and-material.md)
3. **One world.** One unit, one place for each thing that lasts, one camera, in one file that all scenes use. Then write the camera and the hand for the whole film, before the details.
4. **Movement as a function of the second.** No clock, no state that needs the picture before. If you need physics, calculate it once, save it, and read it by time (`fv-motion`, falling and piling).
5. **Fewer, bigger things.** What is readable on a laptop is sand on a phone.

## Start from here

`scripts/stage.js` gives a camera, a soft room to mirror, a sun with a shadow, a floor and motion blur. `scripts/materials.js` gives six materials made for that light. `examples/six-materials` shows them (it needs the library `three` beside it, which is not in this folder); run it before you invent your own.

```js
const s = stage({ ground: '#dfe6e2' });
const ring = s.add(new s.T.Mesh(new s.T.TorusGeometry(.6, .3, 64, 128), honey('#f29a05', .6)));
window.draw = (t) => s.draw(t, (t) => { ring.rotation.y = t; s.camera.position.set(0, 4, 9); s.camera.lookAt(0, 0, 0); }, { samples: 16 });
```

It is a start and not a look. If two films have the same floor, sun and plastic, they look the same.

## What looks fake, and what to do

| You see | Why | Try |
|---|---|---|
| Grey plastic everywhere | one roughness for all, nothing to mirror | big soft lamps, and different roughness for each thing |
| Chrome that is white or grey | the room is evenly bright | dark walls and two or three bright shapes; chrome needs both |
| Glass that is a coloured solid | too much colour in it, or nothing behind it | half the colour, and lines or edges behind it to bend |
| Honey like orange plastic | one even colour | lighter where it is thin, darker where it is thick, long broken highlights, a slow drop |
| It floats | no contact with the ground | a shadow that touches it, a small dip when it lands |
| A white thing becomes a white spot | light from the front, white ground | a coloured shadow side, a darker ground |
| Toys | round, clean, evenly lit | a real scale, a hard edge, dirt, or do not use 3D |
| Everything the same colour | object and ground share it | make the ground deeper; lay all frames side by side, small |

## Before you show it

- One picture at full size and one at 400 wide. What is it? Does it stand out from the ground?
- A strip of one second. Nothing goes through anything else, nothing changes its colour in one picture.
- Two renders of the same second, compared. See [three.js](references/three.md).
- Time for one finished picture, times the pictures of the film. See [render time](references/render-time.md).

## Open next

| When | Read |
|---|---|
| you write the scene | [three.js](references/three.md) |
| something looks cheap, or it must be glass, honey, metal | [light and material](references/light-and-material.md) |
| a picture takes longer than half a second | [render time](references/render-time.md) |

Where the camera goes and why is in `fv-camera`. How things move is in `fv-motion`. Many small things at once are in `fv-canvas`.
