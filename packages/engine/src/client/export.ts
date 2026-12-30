/** The name of an exported film, which never takes the place of a file that is there. */
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import type { ExportAs, RoomFinished } from "@framevise/spec";

/** What each file is called beside another of the same film. */
const KIND: Record<ExportAs, string> = {
  original: "original",
  publish: "to publish",
  send: "to send",
};

/** The film's own name in `folder`; where that is taken, with what the file is for, or a number. */
export function exportName({ original }: RoomFinished, as: ExportAs, folder: string): string {
  const name = basename(original.path, ".mp4");
  const free = (file: string) => !existsSync(join(folder, file));
  const wanted = [`${name}.mp4`, `${name}, ${KIND[as]}.mp4`].find(free);
  if (wanted) return wanted;
  let n = 2;
  while (!free(`${name}, ${KIND[as]} ${n}.mp4`)) n++;
  return `${name}, ${KIND[as]} ${n}.mp4`;
}
