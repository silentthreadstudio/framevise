# Falling and piling with Rapier
*Tried with `@dimforge/rapier2d-deterministic-compat` 0.21. Apache-2.0. Look up the current documentation for joints, ropes and motors: we have not used them.*

**When:** many things that fall, hit each other, pile up, or are pushed. For one or two things a fall and a bounce by hand are quicker and easier to direct.

**Calculate once, then read by time.** Physics cannot be asked for second 12 without all seconds before. So run it before the film, write place and turn of each piece 120 times a second into a file, and let the film read it, between two entries too. It is then the same each time, and you can go back.

```js
import R from '@dimforge/rapier2d-deterministic-compat'; await R.init();
const w = new R.World({ x: 0, y: 62 }); w.timestep = 1 / 480; w.numSolverIterations = 14;      // 1 metre = 100 px
const b = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y).setLinvel(0, 11).setCcdEnabled(true));
w.createCollider(R.ColliderDesc.roundCuboid(hw, hh, r).setRestitution(.12).setFriction(.35), b);
for (let i = 0; i < 480 * 4; i++) { w.step(); if (i % 4 === 0) save(b.translation(), b.rotation()); }
```

- **Gravity of 62, not 9.8.** On a screen, real gravity floats. It is a taste, try 40 to 80.
- **Small steps** (480 a second) and `setCcdEnabled`: quick things otherwise go through each other.
- **The deterministic build,** with chance from a fixed seed.
- **It does not know your music.** Let each piece go earlier or later until its first hit falls on its sound: run, measure the first hits, move the starts, run again; ten rounds were enough for 27 pieces within 6 ms.
- **What pushes the pile** (a hand, an accent) is a body that you move by hand: `kinematicPositionBased`.
- **It never quite rests:** freeze what moves less than half a pixel.
- **Big pieces.** 40 to 120. Many small ones are sand on a phone.
