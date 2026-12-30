/**
 * What electron-builder leaves of Electron's own in the app's Info.plists, put right before the app is
 * signed: the reasons for a camera, a microphone, sound recording and Bluetooth, none of which framevise
 * uses, and the helpers' names.
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const NOT_USED = [
  "NSAudioCaptureUsageDescription",
  "NSBluetoothAlwaysUsageDescription",
  "NSBluetoothPeripheralUsageDescription",
  "NSCameraUsageDescription",
  "NSMicrophoneUsageDescription",
];

const plutil = (...args) =>
  execFileSync("plutil", args, { stdio: ["ignore", "ignore", "inherit"] });

/** Fails when a key is gone from a later Electron, so that this list stays true. */
export default function afterPack({ appOutDir, packager }) {
  const contents = join(appOutDir, `${packager.appInfo.productFilename}.app`, "Contents");
  for (const key of NOT_USED) plutil("-remove", key, join(contents, "Info.plist"));
  const frameworks = join(contents, "Frameworks");
  for (const helper of readdirSync(frameworks).filter((name) => name.endsWith(".app"))) {
    const plist = join(frameworks, helper, "Contents/Info.plist");
    plutil("-replace", "CFBundleName", "-string", helper.slice(0, -".app".length), plist);
  }
}
