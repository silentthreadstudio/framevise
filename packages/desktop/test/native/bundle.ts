/**
 * The check bundle: a copy of Electron.app with the built shell in `Resources/app`, its own bundle id, the
 * `framevise` URL scheme in Info.plist and check-mode variables in `LSEnvironment`, so that `open` and
 * LaunchServices start it exactly as they would start the real app. Unsigned (ad-hoc), macOS only.
 * Each bundle gets a fresh bundle id, so a bundle left registered by an earlier run can never answer a link.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const DESKTOP = resolve(import.meta.dirname, "../..");
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

const run = (cmd: string, args: string[], cwd?: string) =>
  execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });

/** The pinned Electron.app, downloaded first if Bun skipped electron's install script. */
function electronApp(): string {
  const pkg = join(DESKTOP, "node_modules/electron");
  const app = join(pkg, "dist/Electron.app");
  if (!existsSync(app)) run("node", [join(pkg, "install.js")]);
  return app;
}

export interface Bundle {
  app: string;
  bundleId: string;
}

/** Builds the shell and writes `<out>/Framevise Check.app`, registered as the `framevise://` handler. */
export function makeBundle(out: string, env: Record<string, string>): Bundle {
  run("bun", ["run", "build"], DESKTOP);
  const bundleId = `dev.framevise.check.${Date.now()}`;
  const app = join(out, "Framevise Check.app");
  rmSync(app, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  run("ditto", [electronApp(), app]);

  const res = join(app, "Contents/Resources/app");
  for (const part of ["dist/main", "dist/preload", "dist/renderer"]) {
    cpSync(join(DESKTOP, part), join(res, part), { recursive: true });
  }
  const manifest = {
    name: "framevise",
    productName: "Framevise Check",
    main: "dist/main/index.cjs",
  };
  writeFileSync(join(res, "package.json"), JSON.stringify(manifest));

  const plist = join(app, "Contents/Info.plist");
  const set = (key: string, kind: "-string" | "-json", value: string) =>
    run("plutil", ["-replace", key, kind, value, plist]);
  set("CFBundleIdentifier", "-string", bundleId);
  set("CFBundleName", "-string", "Framevise Check");
  set("CFBundleDisplayName", "-string", "Framevise Check");
  set(
    "CFBundleURLTypes",
    "-json",
    JSON.stringify([{ CFBundleURLName: "framevise gate link", CFBundleURLSchemes: ["framevise"] }]),
  );
  set("LSEnvironment", "-json", JSON.stringify(env));

  run("codesign", ["--force", "--deep", "--sign", "-", app]);
  run(LSREGISTER, ["-f", app]);
  // Make this bundle the scheme's handler even if another app (a dev Electron) claimed it before.
  run("osascript", [
    "-l",
    "JavaScript",
    "-e",
    `ObjC.import("CoreServices"); $.LSSetDefaultHandlerForURLScheme($("framevise"), $("${bundleId}"))`,
  ]);
  return { app, bundleId };
}

export function unregister(app: string) {
  run(LSREGISTER, ["-u", app]);
}
