/**
 * The keyboard and the mouse as the system sends them, so that focus, presses and drags are the
 * browser's. A walk presses only what the user could: in view, still, and with nothing over it.
 * FRAMEVISE_SIZE=<width>x<height> is the window that the steps are walked in.
 */
const [WIDTH, HEIGHT] = (process.env.FRAMEVISE_SIZE || "1440x900").split("x").map(Number);
const CODES = {
  ...{ Backspace: 8, Tab: 9, Enter: 13, Escape: 27, End: 35, Home: 36 },
  ...{ ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 },
};
const CONTROLS =
  "button, a[href], input, textarea, select, summary, [role=slider], [role=button], [tabindex='0']";

/** In the page: where `e` is pressed, or why it cannot be. It is brought into view as he scrolls. */
const pressable = `(e, [x, y] = [0.5, 0.5]) => {
  const said = (one) => {
    const name = one.getAttribute('aria-label') || one.textContent.trim().replace(/\\s+/g, ' ').slice(0, 40);
    return one.tagName.toLowerCase() + [...one.classList].map((c) => '.' + c).join('') + (name ? ' "' + name + '"' : '');
  };
  const now = () => {
    // A link that runs over several lines is pressed on its longest one.
    const [r] = [...e.getClientRects()].sort((a, b) => b.width - a.width);
    if (!r) return { why: 'has no size' };
    if (r.width === 0 || r.height === 0) return { why: 'has no size' };
    const at = { x: r.x + r.width * x, y: r.y + r.height * y };
    const hit = document.elementFromPoint(at.x, at.y);
    if (!hit) return { why: 'is out of the window' };
    // The whole line of time takes the press for its slider, which the keyboard moves.
    const own = e.matches('.scrubber') ? e.closest('.timeline') : e;
    if (!own.contains(hit)) return { why: 'is covered by ' + said(hit) };
    // The system takes the press where the window is dragged.
    for (let one = hit; one; one = one.parentElement) {
      const region = getComputedStyle(one).getPropertyValue('app-region');
      if (region === 'drag') return { why: 'lies where the window is dragged' };
      if (region === 'no-drag') break;
    }
    return at;
  };
  for (const block of [undefined, 'nearest', 'center']) {
    if (block) e.scrollIntoView({ block, inline: block, behavior: 'instant' });
    const at = now();
    if (!at.why || block === 'center') return { ...at, name: said(e) };
  }
}`;

module.exports = async (window, pause) => {
  const { debugger: tools } = window.webContents;
  const js = (code) => window.webContents.executeJavaScript(code);
  tools.attach();
  await tools.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });

  /** A key as the keyboard sends it, so that Tab, Enter and the ring of focus are the browser's. */
  const key = async (name, text, shift = false) => {
    const said = text ?? (name === "Enter" ? "\r" : undefined);
    const code = CODES[name] ?? (/^[a-z0-9 ]$/i.test(name) ? name.toUpperCase().charCodeAt(0) : 0);
    const event = {
      key: name,
      code: name,
      ...(shift ? { modifiers: 8 } : {}),
      windowsVirtualKeyCode: code,
      ...(said ? { text: said } : {}),
    };
    await tools.sendCommand("Input.dispatchKeyEvent", { ...event, type: "keyDown" });
    await tools.sendCommand("Input.dispatchKeyEvent", { ...event, type: "keyUp", text: undefined });
    await pause(name.length > 1 ? 30 : 2);
  };
  /** Letter by letter, to whatever has the keyboard. */
  const type = async (text) => {
    for (const letter of text) await key(letter, letter);
    await pause(30);
  };
  /** Command and A in a field. */
  const selectAll = async () => {
    const event = { key: "a", code: "KeyA", modifiers: 4, windowsVirtualKeyCode: 65 };
    const all = { type: "rawKeyDown", commands: ["selectAll"] };
    await tools.sendCommand("Input.dispatchKeyEvent", { ...event, ...all });
    await tools.sendCommand("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
    await pause(30);
  };
  const mouse = (what, x, y, held = true) =>
    tools.sendCommand("Input.dispatchMouseEvent", {
      ...{ type: what, x, y, clickCount: what === "mouseMoved" ? 0 : 1 },
      button: held ? "left" : "none",
      buttons: held && what !== "mouseReleased" ? 1 : 0,
    });

  /** Where the `nth` of `selector` is pressed, once it stands still with nothing over it. */
  const reach = async (selector, { nth = 0, at = [0.5, 0.5] } = {}) => {
    const code = `(() => {
      const e = document.querySelectorAll(${JSON.stringify(selector)})[${nth}];
      if (!e) return { why: 'is not there' };
      if (e.disabled) return { why: 'cannot be pressed yet' };
      return (${pressable})(e, ${JSON.stringify(at)});
    })()`;
    const end = Date.now() + 8_000;
    let last = await js(code);
    while (Date.now() < end) {
      await pause(50);
      const now = await js(code);
      if (!now.why && now.x === last.x && now.y === last.y) return now;
      last = now;
    }
    throw new Error(
      `${selector} ${nth ? `(${nth + 1}) ` : ""}${last.why ?? "does not stand still"}`,
    );
  };
  const hover = async (selector, options) => {
    const { x, y } = await reach(selector, options);
    await mouse("mouseMoved", x, y, false);
    // What comes up under the mouse can lie over it.
    return reach(selector, options);
  };
  const press = async (selector, options = {}) => {
    console.log(`STEP press ${selector}`);
    const { x, y } = await hover(selector, options);
    await js(`(() => {
      const e = document.querySelectorAll(${JSON.stringify(selector)})[${options.nth ?? 0}];
      window.arrived = false;
      addEventListener('click', ({ target }) => { window.arrived = e.contains(target); }, { capture: true, once: true });
    })()`);
    await mouse("mousePressed", x, y);
    await mouse("mouseReleased", x, y);
    await pause(30);
    if (!(await js("window.arrived"))) throw new Error(`${selector} moved away under the mouse`);
  };
  /** Presses at one place of `selector`, moves to another and lets go there; both are its parts. */
  const drag = async (selector, from, to, options = {}) => {
    console.log(`STEP drag on ${selector}`);
    const start = await hover(selector, { ...options, at: from });
    const last = await reach(selector, { ...options, at: to });
    const same = await reach(selector, { ...options, at: from });
    if (same.x !== start.x || same.y !== start.y)
      throw new Error(`${selector} is too large to see`);
    await mouse("mousePressed", start.x, start.y);
    for (let i = 1; i <= 6; i++) {
      const part = (k) => start[k] + ((last[k] - start[k]) * i) / 6;
      await mouse("mouseMoved", part("x"), part("y"));
    }
    await mouse("mouseReleased", last.x, last.y);
    await pause(30);
  };
  /** Tabs, or goes back with Shift, until `selector` has the keyboard. */
  const tabTo = async (selector, back = false) => {
    for (let i = 0; i < 60; i++) {
      if (await js(`document.activeElement.matches(${JSON.stringify(selector)})`)) return;
      await key("Tab", undefined, back);
    }
    throw new Error(`Tab never came to ${selector}`);
  };
  /**
   * Every control of the page could be pressed. What moves in a world of its own is left out, and
   * what only the keyboard brings up: the link to the answer, and the place's to move it.
   */
  const allInReach = async (what) => {
    const code = `(() => {
      const [x, y] = [scrollX, scrollY];
      const bad = [...document.querySelectorAll(${JSON.stringify(CONTROLS)})].flatMap((e) => {
        if (e.disabled || e.closest('.world, .step-skip, .mark-move, [inert], [hidden]') || !e.checkVisibility({ visibilityProperty: true })) return [];
        const now = (${pressable})(e);
        return now.why ? [now.name + ' ' + now.why] : [];
      });
      scrollTo({ left: x, top: y, behavior: 'instant' });
      return bad;
    })()`;
    let bad = await js(code);
    // One page goes over into the next under a cover, which takes long on a Mac without a video chip.
    const covered = "Boolean(document.activeViewTransition)";
    const end = Date.now() + 10_000;
    for (let i = 0; bad.length > 0 && i < 10; ) {
      if (!(await js(covered)) || Date.now() > end) i++;
      await pause(100);
      bad = await js(code);
    }
    if (bad.length === 0) return;
    const size = await js("innerWidth + 'x' + innerHeight");
    throw new Error(`${what} at ${size}, out of reach:\n${bad.join("\n")}`);
  };
  /** The window as the steps are walked in it. */
  const home = async () => {
    window.setContentSize(WIDTH, HEIGHT);
    for (let i = 0; i < 100 && (await js("innerWidth")) !== WIDTH; i++) await pause(50);
    await pause(200);
  };
  return {
    ...{ key, type, selectAll, press, hover, drag, tabTo, allInReach, home },
    size: [WIDTH, HEIGHT],
  };
};
