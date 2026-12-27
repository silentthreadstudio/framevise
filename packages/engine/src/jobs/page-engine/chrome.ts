/**
 * The browser a new page is drawn in: which one a page version names, and how it is started. It
 * runs through the `Exec` it is given, so that a cancelled command ends it as any other program,
 * and it never outlives framevise.
 */
import { accessSync, constants, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { type Exec, execSignal, withSignal } from "../../media/exec.ts";
import type { Exit } from "../proc/index.ts";
import { childEnv } from "../proc/port.ts";

/** The Chrome each page version is drawn in: another one draws other pixels. */
const BUILDS: Record<string, string> = { "1.0.0": "158.0.8127.107" };

/** Where the pinned HyperFrames keeps the browsers it downloads, below the person's home. */
const KEPT = [".cache", "hyperframes", "chrome", "chrome-headless-shell"];

/** The program that draws pages of `version`, or why there is none and what to do. */
export function chromeFor(version: string, home = homedir()): string | { why: string } {
  const build = BUILDS[version];
  if (!build) {
    return { why: `this framevise does not know pages of version ${version}: update framevise` };
  }
  const kept = join(home, ...KEPT);
  const folders = (dir: string, fits: (name: string) => boolean) => {
    try {
      return readdirSync(dir)
        .filter(fits)
        .map((name) => join(dir, name));
    } catch {
      return [];
    }
  };
  const found = folders(kept, (name) => name.endsWith(`-${build}`))
    .flatMap((dir) => folders(dir, (name) => name.startsWith("chrome-headless-shell-")))
    .map((dir) => join(dir, "chrome-headless-shell"))
    .find((file) => {
      try {
        accessSync(file, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  return (
    found ?? {
      why:
        `the browser that draws this page (Chrome ${build}) is not on this Mac: run ` +
        `\`bunx hyperframes@${DEFAULT_HYPERFRAMES_VERSION} browser ensure\`, then try again`,
    }
  );
}

/** What a browser is started with. */
export interface Launch {
  chrome: string;
  /** Its own new folder: its profile, and all else it writes. */
  profile: string;
  /** The port of the gate, its only way to anything. */
  gate: number;
  w: number;
  h: number;
  /** It films: the pictures come as soon as they are asked for. */
  films: boolean;
}

/** Only for a film: Chrome else waits for the screen's next picture before it paints the stage. */
const UNHELD = ["--disable-frame-rate-limit", "--disable-gpu-vsync"];

/** A started browser. */
export interface Browser {
  exited: Promise<Exit>;
  /** Ends it and all it started; resolves once it is gone. */
  stop(): Promise<void>;
}

/** The graphics chip draws, as it does for the film; the rest keeps one picture like the next. */
const DRAWING = [
  ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
  "--enable-gpu",
  "--ignore-gpu-blocklist",
  "--enable-gpu-rasterization",
  "--force-color-profile=srgb",
  "--force-device-scale-factor=1",
  "--hide-scrollbars",
  "--disable-partial-raster",
  "--disable-checker-imaging",
  "--disable-threaded-animation",
  "--autoplay-policy=no-user-gesture-required",
  "--mute-audio",
];

/** Starts a browser whose every request, to this Mac's own addresses too, goes to the gate. */
export function launch({ chrome, profile, gate, w, h, films }: Launch, exec: Exec): Browser {
  const ended = new AbortController();
  const outer = execSignal();
  const signal = outer ? AbortSignal.any([outer, ended.signal]) : ended.signal;
  const argv = [
    chrome,
    "--headless",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    `--proxy-server=127.0.0.1:${gate}`,
    // Chrome else keeps this Mac's own addresses from a proxy.
    "--proxy-bypass-list=<-loopback>",
    // A name looked up is a message to outside too.
    "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--no-first-run",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-sync",
    ...DRAWING,
    ...(films ? UNHELD : []),
    `--window-size=${w},${h}`,
    "about:blank",
  ];
  const exited = withSignal(signal, () => exec(argv, { env: { ...childEnv(), TMPDIR: profile } }));
  return {
    exited,
    async stop() {
      ended.abort(new Error("the page is drawn"));
      await exited;
    },
  };
}
