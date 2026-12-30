/**
 * Runs the built main process hidden, as `gate-board/app/runner.cjs` does, but leaves the app's
 * data folder to the app: Application Support is `APP_DATA`, a throwaway one.
 */
const Module = require("node:module");
const electron = require("electron");

const { app } = electron;
app.setActivationPolicy?.("prohibited");
app.dock?.hide();
app.setName("Framevise");
app.setPath("appData", process.env.APP_DATA);
// Stands for an app from before it had a folder of its own: its data in the folder named for it,
// written in small letters so that the app takes it for one that was asked for.
if (process.env.OLD) app.setPath("userData", `${process.env.APP_DATA}/framevise`);
app.getAppPath = () => process.env.DESKTOP;
if (process.env.RESOURCES) {
  Object.defineProperty(process, "resourcesPath", { value: process.env.RESOURCES });
}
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
const own = { BrowserWindow: Hidden, Notification: require("../kept-notes.cjs") };
const shim = new Proxy({}, { get: (_, key) => own[key] ?? electron[key] });
const load = Module._load;
Module._load = function (request, ...rest) {
  return request === "electron" ? shim : load.call(this, request, ...rest);
};
require(`${process.env.DESKTOP}/dist/main/index.cjs`);

app.whenReady().then(async () => {
  try {
    console.log(`DATA ${app.getPath("userData")}`);
    await require(`./${process.env.SCENARIO}`)({ app, win: () => made });
    console.log("SCENARIO done");
    app.exit(0);
  } catch (error) {
    console.log("SCENARIO failed:", error.stack ?? error);
    app.exit(1);
  }
});
