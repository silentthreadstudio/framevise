/** `concept.json` as the room reads it, and the pictures a submission holds for each idea. */
import { Concept, type RoomFile } from "@framevise/spec";

export type Idea = Concept["options"][number];

export const CONCEPT_FILE = "concept.json";

/** The ideas, or undefined for a text that is not a concept the engine would read. */
export function readIdeas(text: string): Idea[] | undefined {
  try {
    const read = Concept.safeParse(JSON.parse(text));
    return read.success ? read.data.options : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The videos, then pictures, made for one idea: named for its id, or in a folder named for it. A
 * format may follow the name.
 */
export function ideaPictures(files: readonly RoomFile[], id: string): RoomFile[] {
  return files
    .filter((file) => file.kind === "video" || file.kind === "image")
    .filter(({ path }) => {
      const parts = path.split("/");
      const stem = (parts.pop() ?? "").replace(/\.[^.]+$/, "");
      return parts.at(-1) === id || stem.replace(/-(16x9|9x16|1x1|4x5)$/, "") === id;
    })
    .sort((a, b) => Number(b.kind === "video") - Number(a.kind === "video"));
}
