/**
 * Where framevise may be set up. The app and the command ask the same rule, so that neither lets
 * through what the other refuses.
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

/** Where `path` really is: no link and no `..`, in the letters the disk has. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/** Why `folder` cannot be it. In his home itself the team would answer in every folder below. */
export function unfit(
  folder: string,
  home: string,
  way: "folder" | "project" | "user" = "folder",
): string | undefined {
  const [at, his] = [real(folder), real(home)];
  if (at !== his && !his.startsWith(at === "/" ? "/" : `${at}/`)) return undefined;
  return way === "project"
    ? "Choose the folder of one project: this one holds everything you have."
    : "Choose a folder of its own: this one holds everything you have.";
}
