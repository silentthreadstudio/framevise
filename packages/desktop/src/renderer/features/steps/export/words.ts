/** What the page of a finished film says of its three files. */
import type { ExportAs, RoomCopy, RoomFinished } from "@framevise/spec";
import { clock } from "../../../shared/words.ts";

export const FILES: readonly { as: ExportAs; name: string; line: string }[] = [
  { as: "original", name: "Original", line: "Best quality, to keep" },
  { as: "publish", name: "To publish", line: "Looks the same" },
  { as: "send", name: "To send", line: "Smaller picture, for chats" },
];

/** The number stays with its unit at the end of a line. */
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))}\u00a0MB`;

/** The size of a file that is there; before that what a few pieces of it tell, and "about". */
export function sizeOf(file: RoomCopy): string {
  if ("path" in file) return megabytes(file.bytes);
  if (file.state === "failed") return "Not made";
  return file.about === undefined ? "Measuring" : `about ${megabytes(file.about)}`;
}

/** The film came out no smaller to speak of, so the file to publish is the film once more. */
export const isSame = ({ original, publish }: RoomFinished): boolean =>
  "path" in publish && publish.bytes === original.bytes;

export const percent = (done: number) => `${Math.floor(done * 100)}\u00a0%`;

/** What the Export button gives, in one line. */
export function gives(files: RoomFinished, as: ExportAs): string {
  const { seconds } = files.original;
  const file = files[as];
  if ("state" in file && file.state === "failed") return "This file could not be made.";
  const long = seconds === undefined ? "" : `, ${clock(seconds)}`;
  const size = "state" in file && file.about === undefined ? "" : `, ${sizeOf(file)}`;
  return `One video${long}${size}.`;
}

/** The second line under it. */
export function kept(files: RoomFinished, as: ExportAs): string {
  const file = files[as];
  if ("state" in file && file.state === "failed") return "Choose the original instead.";
  if (as === "publish" && isSame(files))
    return "Your film is small already, so this is the original.";
  return "Your original is always kept.";
}

/** The folder a file went to, and its name. */
export function placeOf(file: string): { folder: string; name: string } {
  const [name = "", folder = ""] = file.split("/").reverse();
  return { folder, name };
}
