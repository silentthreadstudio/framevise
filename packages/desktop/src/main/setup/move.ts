/** Moves an app that was opened from its disk image to Applications. macOS then opens it there. */
import type { App } from "electron";

const BY_HAND = "Drag Framevise into Applications in the Finder, and open it from there.";

/** Answers only when it did not work: otherwise this app has quit by then. */
export function moveApp(app: Pick<App, "moveToApplicationsFolder">): { failed: string } {
  try {
    // An older one there goes to the Trash; one that runs comes to the front and this one quits.
    if (app.moveToApplicationsFolder()) return { failed: "" };
    return { failed: `It was not moved. ${BY_HAND}` };
  } catch {
    return { failed: `Your Mac did not let it move. ${BY_HAND}` };
  }
}
