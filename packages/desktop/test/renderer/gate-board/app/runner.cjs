/**
 * Runs the built main process with nothing on screen: the window is never shown or focused, the
 * app takes no place in the Dock and the handler of `framevise://` links stays as it is.
 */
const Module = require("node:module");
const electron = require("electron");

const { app } = electron;
// The same on every machine: a virtual Mac asks for less movement. A test that means it says so.
app.commandLine.appendSwitch("force-prefers-no-reduced-motion");
app.setActivationPolicy?.("prohibited");
app.dock?.hide();
app.setPath("userData", process.env.USER_DATA);
app.getAppPath = () => process.env.DESKTOP;
app.focus = () => {};
app.setAsDefaultProtocolClient = () => true;
app.relaunch = () => {};

let made;
class Hidden extends electron.BrowserWindow {
  constructor(options) {
    const webPreferences = { ...options.webPreferences, backgroundThrottling: false };
    super({ ...options, show: false, webPreferences });
    made = this;
  }
  show() {}
  focus() {}
  restore() {}
}
const own = { BrowserWindow: Hidden, Notification: require("../../kept-notes.cjs") };
const shim = new Proxy({}, { get: (_, key) => own[key] ?? electron[key] });
const load = Module._load;
Module._load = function (request, ...rest) {
  return request === "electron" ? shim : load.call(this, request, ...rest);
};
require(`${process.env.DESKTOP}/dist/main/index.cjs`);

app.whenReady().then(async () => {
  try {
    await require(process.env.SCENARIO ?? "./scenario.cjs")({ electron, app, win: () => made });
    console.log("SCENARIO done");
    app.exit(0);
  } catch (error) {
    console.log("SCENARIO failed:", error.stack ?? error);
    app.exit(1);
  }
});
