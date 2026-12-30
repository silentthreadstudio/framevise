/** What the page of a finished film says of its three files. */
import type {
  ExportAdds,
  ExportAs,
  RoomCopy,
  RoomFinished,
  WatermarkDesign,
} from "@framevise/spec";
import { second } from "../../../shared/words.ts";

export const FILES: readonly { as: ExportAs; name: string; line: string }[] = [
  { as: "original", name: "Original", line: "Best quality, to keep" },
  { as: "publish", name: "To publish", line: "Looks the same" },
  { as: "send", name: "To send", line: "Smaller picture, for chats" },
];

export const DESIGN: Record<WatermarkDesign, string> = {
  moving: "Moving",
  name: "Name",
  mark: "Mark",
};

export const CORNER: Record<ExportAdds["corner"], string> = {
  auto: "Automatic",
  "top-left": "Top left",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
};

/** Small ones so exactly that the three can be told apart; the number stays with its unit. */
function weight(bytes: number): string {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))}\u00a0KB`;
  const mb = bytes / 1e6;
  return `${mb < 9.95 ? mb.toFixed(1) : Math.round(mb)}\u00a0MB`;
}
/** An estimate claims no more than it knows. */
const roughly = (bytes: number) =>
  weight(bytes < 1e6 ? Math.round(bytes / 1e4) * 1e4 : Math.round(bytes / 1e6) * 1e6).replace(
    ".0",
    "",
  );

/** The size of a file that is there; before that what a few pieces of it tell, and "about". */
export function sizeOf(file: RoomCopy): string {
  if ("path" in file) return weight(file.bytes);
  if (file.state === "failed") return "Not made";
  return file.about === undefined ? "Measuring" : `about ${roughly(file.about)}`;
}

/** The film came out no smaller to speak of, so the file to publish is the film once more. */
export const isSame = ({ original, publish }: RoomFinished): boolean =>
  "path" in publish && publish.bytes === original.bytes;

/** One heavy piece of work is done at a time on a computer, whoever asked for it. */
export const QUEUED = "Waits until your computer is free";

/** Never all of it while it is still being made. */
export const percent = (done: number) => `${Math.min(99, Math.floor(done * 100))}\u00a0%`;

/** What the Export button gives, in one line; `seconds` with the outro where it is on. */
export function gives(files: RoomFinished, as: ExportAs, seconds?: number): string {
  const file = files[as];
  if ("state" in file && file.state === "failed") return "This file could not be made.";
  const long = seconds === undefined ? "" : `, ${second(seconds)}`;
  const size = "state" in file && file.about === undefined ? "" : `, ${sizeOf(file)}`;
  return `One video${long}${size}.`;
}

/** The second line under it. */
export function kept(files: RoomFinished, as: ExportAs): string {
  const file = files[as];
  if ("state" in file && file.state === "failed") return "Choose the original instead.";
  if (as === "publish" && isSame(files))
    return "Your film is small already, so this is the original.";
  const makes = "state" in file && file.state === "unmade" ? `${takes(files)} ` : "";
  return `${makes}Your original is always kept.`;
}

/** One with a watermark or an outro is made only when he exports it: as long as was measured. */
function takes({ original: { seconds = 60 } }: RoomFinished): string {
  if (seconds <= 25) return "It is made in under a minute.";
  if (seconds <= 100) return "It takes a minute or two.";
  return "It takes some minutes.";
}

/** The folder a file went to, and its name. */
export function placeOf(file: string): { folder: string; name: string } {
  const [name = "", folder = ""] = file.split("/").reverse();
  return { folder, name };
}
