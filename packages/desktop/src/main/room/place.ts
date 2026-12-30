/**
 * Whether the app lies where it cannot stay: on its disk image, or in the hidden copy macOS runs a
 * downloaded app from (App Translocation). Both are read-only disks that go away.
 */
import { accessSync, constants } from "node:fs";
import { dirname, join } from "node:path";

export const MOVE_FIRST = "Move Framevise to your Applications folder, then open it from there.";

/** `executable` is the app's own, in `<app>/Contents/MacOS`. */
export function mustMove(executable: string, access = accessSync): boolean {
  if (executable.includes("/AppTranslocation/")) return true;
  try {
    access(join(dirname(executable), "../.."), constants.W_OK);
    return false;
  } catch (error) {
    // Without the right to write, it still lies on a disk that stays.
    return (error as NodeJS.ErrnoException).code === "EROFS";
  }
}
