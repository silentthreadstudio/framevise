/**
 * Whether this app may bring new versions of itself. One from a checkout has no program of its own or
 * lies where it was built; one that Homebrew installed is Homebrew's to change.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

const CASKROOMS = ["/opt/homebrew/Caskroom/framevise", "/usr/local/Caskroom/framevise"];

export function updatesItself(
  app: { program: string | undefined; inApplications: boolean },
  exists: (path: string) => boolean = existsSync,
): boolean {
  return app.program !== undefined && app.inApplications && !CASKROOMS.some(exists);
}

/** The app's folder, from its executable in `<app>/Contents/MacOS`. */
export const bundleOf = (executable: string) => join(dirname(executable), "../..");
