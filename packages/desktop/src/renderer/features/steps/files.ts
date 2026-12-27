/** What a step showed, by its path: the engine's copies and what it measured of them. */
import type { RoomFile, ShownMedia } from "@framevise/spec";

export interface Files {
  files: readonly RoomFile[];
  media: readonly ShownMedia[];
}

/** One the listing lacks is still asked for, so that the page says it did not load. */
export const fileOf = ({ files }: Files, path: string): RoomFile =>
  files.find((file) => file.path === path) ?? { path, kind: "document", bytes: 0 };
