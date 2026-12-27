---
name: fv-lottie
description: "Puts an animation made in another program into a video and controls it. Use only when the user brings a Lottie or dotLottie file, or wants a drawn icon that moves."
metadata:
  version: 1.0.0
---

# Borrowed animations

*Tried with `@lottiefiles/dotlottie-web` 0.85.0, MIT licence. Look up the current documentation first.*

**What it is good for:** a character or a sign that somebody drew well, with a job in the scene. **Not** the main idea of a video: it looks like its maker's work, and others have the same one.

**It becomes ours when it obeys:** we choose the frame, so it can stop, run back, wait for a hand, or follow a pull.

```js
const p = new DotLottie({ canvas, data, autoplay: false, loop: false, renderConfig: { autoResize: false, freezeOnOffscreen: false } });
await new Promise((ok, no) => { p.addEventListener('load', ok); p.addEventListener('loadError', no); });
window.draw = (t) => p.setFrame(frameFor(t));      // you decide the frame; it need not be a whole number
```

- **The player's file (`.wasm`) lies in the project,** `DotLottie.setWasmUrl(...)`. Otherwise it is fetched from the internet and a render without a network fails.
- **Colours:** `setColorSlot(name, [r, g, b])` works when the file has named colours. If not, names can be written into its data.
- **To touch it,** measure where its edge is in each frame (draw it, read one column of pixels), and put our hand or thread exactly there.
- Draw it at the size it is seen, not smaller and then enlarged.
- **Licence:** each file has its own. Look at the source page, save it, name the maker and say what you changed if it asks for that.
- Check: the same second drawn twice, and once after going back.
