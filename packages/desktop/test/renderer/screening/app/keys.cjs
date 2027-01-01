/**
 * The buttons as drawn: each state looks its own, a press goes down, nothing moves when the system
 * asks for less motion, a button with no outline can still be found, and a field keeps its edge.
 * States are forced through the debugger and read back from the computed style.
 */
module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win });
  const { js, until, step, go, loaded, readout, settled } = h;
  await until("document.querySelector('[data-part=bar]')", "drawn");
  await step("make");
  await step("gates");
  await until("document.querySelector('[data-part=bar]').dataset.engine === 'online'", "online");
  await go("beat-film.beat", `${readout}?.dataset.frame === '0' && ${loaded}`);

  const debug = win().webContents.debugger;
  debug.attach();
  const send = (method, params) => debug.sendCommand(method, params);
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("DOM.enable");
  await send("CSS.enable");
  const motion = (value) =>
    send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    });

  const nodeOf = async (selector) => {
    const { root } = await send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
    if (!nodeId) throw new Error(`no ${selector}`);
    return nodeId;
  };
  const STATES = {
    rest: [],
    hover: ["hover"],
    pressed: ["hover", "active"],
    keyboard: ["focus", "focus-visible"],
    off: [],
  };
  const look = async (selector, state) => {
    const nodeId = await nodeOf(selector);
    const off = `document.querySelector(${JSON.stringify(selector)}).disabled = ${state === "off"}`;
    await js(off);
    await send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: STATES[state] });
    // A hidden window draws frames when it likes, so the transition is taken to its end here.
    await js("document.getAnimations().forEach((a) => a.finish())");
    const seen = await js(`(() => {
      const s = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
      return { fill: s.backgroundImage + ' ' + s.backgroundColor, shadow: s.boxShadow,
        move: s.transform, ink: s.color, ring: s.outlineStyle === 'none' ? 'none' : s.outlineWidth,
        edge: s.borderTopStyle === 'none' ? '0px' : s.borderTopWidth,
        timing: [s.transitionProperty, s.transitionDuration, s.transitionTimingFunction].join(' | ') };
    })()`);
    await send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
    await js(off.replace(/= true$/, "= false"));
    return seen;
  };
  const differ = (name, seen) => {
    const faces = Object.entries(seen).map(([state, s]) => [
      state,
      [s.fill, s.shadow, s.move, s.ink, s.ring].join("; "),
    ]);
    for (const [a, face] of faces) {
      const same = faces.find(([b, other]) => b !== a && other === face);
      if (same) throw new Error(`${name}: ${a} and ${same[0]} look the same: ${face}`);
    }
  };

  const SUBJECTS = {
    Approve: ".verdicts .primary",
    "a key": ".steps button:first-of-type",
    "a quiet button": "header button.quiet",
    Play: ".steps button.play",
    "one of a few": ".segmented button[aria-pressed=false]",
    "the chosen one of a few": ".segmented button[aria-pressed=true]",
  };
  for (const [value, still] of [
    ["no-preference", false],
    ["reduce", true],
  ]) {
    await motion(value);
    for (const [name, selector] of Object.entries(SUBJECTS)) {
      const seen = {};
      for (const state of Object.keys(STATES)) seen[state] = await look(selector, state);
      differ(`${name} (${value})`, seen);
      // Off is told by more than fainter words.
      if (seen.off.shadow === seen.rest.shadow)
        throw new Error(`${name}: off has the face of rest`);
      if (seen.rest.edge !== "0px") throw new Error(`${name} has an outline: ${seen.rest.edge}`);
      const down = still ? "none" : "matrix(1, 0, 0, 1, 0, 1)";
      if (seen.pressed.move !== down) throw new Error(`${name} pressed: ${seen.pressed.move}`);
      const [, duration] = seen.rest.timing.split(" | ");
      if (still ? duration !== "0s" : duration !== "0.12s, 0.08s, 0.12s") {
        throw new Error(`${name} (${value}) takes ${seen.rest.timing}`);
      }
      if (
        !still &&
        seen.rest.timing !==
          "background, transform, box-shadow | 0.12s, 0.08s, 0.12s | ease, ease, ease"
      ) {
        throw new Error(`${name} moves as ${seen.rest.timing}`);
      }
    }
  }
  await motion("no-preference");

  // The pressed choice of a few is told apart by more than its fill.
  const pressed = await look(".segmented button[aria-pressed=true]", "rest");
  const other = await look(".segmented button[aria-pressed=false]", "rest");
  if (!pressed.shadow.includes("0px -2px 0px 0px inset") || pressed.shadow === other.shadow) {
    throw new Error(`the chosen one: ${pressed.shadow}`);
  }

  // A key held down answers the pointer and the press like any other.
  const mute = ".transport button.mute";
  await js(`document.querySelector('${mute}').click()`);
  await until(`document.querySelector('${mute}[aria-pressed=true]')`, "held");
  const held = {};
  for (const state of ["rest", "hover", "pressed"]) held[state] = await look(mute, state);
  differ("a held key", held);
  if (held.pressed.move !== "matrix(1, 0, 0, 1, 0, 1)") {
    throw new Error(`a held key pressed: ${held.pressed.move}`);
  }
  await js(`document.querySelector('${mute}').click()`);

  // A field keeps its edge, and says it is being written in with the owner's colour.
  const colour = (token) =>
    js(`(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'var(--${token})';
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    })()`);
  const field = async () =>
    js(`(() => {
      const s = getComputedStyle(document.querySelector('.field textarea'));
      return [s.borderTopWidth, s.borderTopColor, s.outlineStyle, s.outlineColor];
    })()`);
  const [width, edge] = await field();
  if (width !== "1px" || edge !== (await colour("edge")))
    throw new Error(`field: ${width} ${edge}`);
  await send("CSS.forcePseudoState", {
    nodeId: await nodeOf(".field textarea"),
    forcedPseudoClasses: ["focus", "focus-visible"],
  });
  await settled();
  const [, written, style, ring] = await field();
  const owner = await colour("owner");
  if (written !== owner || style !== "solid" || ring !== owner) {
    throw new Error(`written in: ${written} ${style} ${ring}`);
  }

  /**
   * Every button on screen, by what identifies it against what is behind it: the better of its
   * label and its fill must stand 3:1 from that ground, and the label 4.5:1 from the fill.
   */
  const findable = async (where) => {
    const bad = await js(`(() => {
      const rgb = (c) => (c.match(/rgba?\\([^)]*\\)/g) || []).map((m) => m.match(/[\\d.]+/g).map(Number))
        .filter((v) => v[3] === undefined || v[3] === 1);
      const lum = ([r, g, b]) => [r, g, b].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      const fills = (e) => { const s = getComputedStyle(e); const g = rgb(s.backgroundImage); return g.length ? g : rgb(s.backgroundColor); };
      const behind = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { const f = fills(p); if (f.length) return f[0]; } return [0, 0, 0]; };
      return [...document.querySelectorAll('button')]
        .filter((b) => b.checkVisibility() && !b.disabled && b.getBoundingClientRect().width > 2)
        .flatMap((b) => {
          if (getComputedStyle(b).transitionDelay.split(', ').some((d) => d !== '0s')) {
            return [b.textContent.trim() + ' waits before it answers'];
          }
          const ground = behind(b);
          const ink = rgb(getComputedStyle(b).color)[0];
          const own = fills(b).length ? fills(b) : [ground];
          const found = own.every((fill) => Math.max(ratio(ink, ground), ratio(fill, ground)) >= 3);
          const read = own.every((fill) => ratio(ink, fill) >= 4.5);
          return found && read ? [] : [b.textContent.trim() + ' ' + ratio(ink, own[0]).toFixed(2)];
        });
    })()`);
    if (bad.length) throw new Error(`${where}: ${JSON.stringify(bad)}`);
  };
  await findable("the beat");
  await js("document.querySelector('header button.quiet').click()");
  await until(
    "document.querySelector('.home[data-home=films] :is(.strip-part, button.film)')",
    "the films",
  );
  await findable("the films");
  debug.detach();
};
