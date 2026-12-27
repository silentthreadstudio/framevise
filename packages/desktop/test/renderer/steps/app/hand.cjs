/** The keyboard and the mouse as the system sends them, so that focus and drags are the browser's. */
module.exports = async (window, pause) => {
  const { debugger: tools } = window.webContents;
  tools.attach();
  await tools.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  /** A key as the keyboard sends it, so that Tab, Enter and the ring of focus are the browser's. */
  const key = async (name, text, shift = false) => {
    const codes = { Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowRight: 39 };
    const said = text ?? (name === "Enter" ? "\r" : undefined);
    const event = {
      key: name,
      code: name,
      ...(shift ? { modifiers: 8 } : {}),
      windowsVirtualKeyCode: codes[name] ?? name.toUpperCase().charCodeAt(0),
      ...(said ? { text: said } : {}),
    };
    await tools.sendCommand("Input.dispatchKeyEvent", { ...event, type: "keyDown" });
    await tools.sendCommand("Input.dispatchKeyEvent", { ...event, type: "keyUp", text: undefined });
    await pause(30);
  };
  const type = (text) => tools.sendCommand("Input.insertText", { text });
  const mouse = (what, x, y) =>
    tools.sendCommand("Input.dispatchMouseEvent", {
      ...{ type: what, x, y, button: "left", clickCount: 1 },
      buttons: what === "mouseReleased" ? 0 : 1,
    });
  /** Presses at the first point, moves to the last and lets go there. */
  const drag = async (from, to, steps = 6) => {
    await mouse("mousePressed", ...from);
    for (let i = 1; i <= steps; i++) {
      const at = (k) => from[k] + ((to[k] - from[k]) * i) / steps;
      await mouse("mouseMoved", at(0), at(1));
    }
    await mouse("mouseReleased", ...to);
  };
  const press = async (x, y) => {
    await mouse("mousePressed", x, y);
    await mouse("mouseReleased", x, y);
  };
  return { key, type, drag, press, mouse };
};
