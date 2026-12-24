/**
 * The ideas' moving sketches, `sketches/<idea>/`: which of their files the board takes, what a
 * column says when there is no video to play, and "Play all together".
 */
import type { GateOption, RoomFile, RoomSubmission } from "@framevise/spec";
import { useEffect, useState } from "react";
import { type Source, useText } from "../../shared/review/Files.tsx";
import { Button } from "../../shared/ui/index.ts";

const VIDEO = "sketch.mp4";
const RECORD = "sketch.json";
export const recordPath = (id: string) => `sketches/${id}/${RECORD}`;

/**
 * A sketch's folder holds its page and its strip too, which nobody is asked to open: of each idea's
 * folder the board takes the video and the record.
 */
export function boardSubmission(
  submission: RoomSubmission,
  ids: readonly string[],
): RoomSubmission {
  const files = submission.files.filter(({ path }) => {
    const [top, id = "", ...rest] = path.split("/");
    if (top !== "sketches" || rest.length === 0) return true;
    const name = rest.join("/");
    return ids.includes(id) && (name === VIDEO || name === RECORD);
  });
  return { ...submission, files };
}

/** What was told of a sketch when the concept was submitted, as its option holds it. */
export type Told = NonNullable<GateOption["sketch"]>;

/** What the owner reads of a sketch told as `told`. `shown` is whether the column plays a video. */
export function toldWords(told: Told | undefined, shown: boolean): string | undefined {
  if (told === "failed") {
    return shown
      ? "The last try to make this sketch failed."
      : "The sketch could not be made. Your agent has the reason.";
  }
  if (shown) return told === "stale" ? "This sketch is older than its page." : undefined;
  return told === "none" ? "No sketch for this idea." : undefined;
}

/** As `toldWords`, from a sketch's record. A record that does not read says nothing. */
export function sketchWords(record: string, shown: boolean): string | undefined {
  let said: { status?: unknown; stale?: unknown };
  try {
    said = JSON.parse(record) ?? {};
  } catch {
    return undefined;
  }
  const told = said.stale === true ? "stale" : said.status === "none" ? "none" : "fine";
  return toldWords(said.status === "failed" ? "failed" : told, shown);
}

/**
 * The words of a column's sketch: as the submission told it, so that an edit of the record changes
 * nothing the owner reads. A submission from before it told them is read from the record. The
 * record is read for every column that has one: a file nobody reads never loads, and holds the
 * approval back. With neither, as in a concept sent without sketches, nothing is said.
 */
export function SketchState(props: {
  told: Told | undefined;
  record: RoomFile | undefined;
  shown: boolean;
  source: Source;
}) {
  const { told, record, shown, source } = props;
  const { text } = useText(record, source);
  const read = text === undefined ? undefined : sketchWords(text, shown);
  const words = told ? toldWords(told, shown) : read;
  return words ? <p className="idea-nosketch">{words}</p> : null;
}

const videos = () => [...document.querySelectorAll<HTMLVideoElement>(".ideas .idea video")];

/** Resolves once `video` shows its first frame. */
function toStart(video: HTMLVideoElement): Promise<void> {
  if (video.currentTime === 0 && !video.seeking) return Promise.resolve();
  return new Promise((resolve) => {
    video.addEventListener("seeked", () => resolve(), { once: true });
    video.currentTime = 0;
  });
}

/** Every sketch on screen from its first frame: all are wound back, then started in one turn. */
export async function playTogether(all: readonly HTMLVideoElement[] = videos()): Promise<void> {
  for (const video of all) video.pause();
  await Promise.all(all.map(toStart));
  // One that cannot play stays on its first frame, and its own key says so.
  for (const video of all) video.play().catch(() => {});
}

const WORDS = [
  ...["no", "one", "two", "three", "four"],
  ...["five", "six", "seven", "eight", "nine"],
];
const word = (n: number) => WORDS[n] ?? String(n);

/** "Three sketches, six seconds each, silent": the lengths are said when they are all one. */
export function summary(count: number, lengths: readonly number[]): string {
  const seconds = lengths.map(Math.round);
  const [first] = seconds;
  const same = seconds.length === count && first && seconds.every((s) => s === first);
  const said = `${word(count)} sketches`;
  const each = same ? `, ${word(first)} seconds each` : "";
  return `${said[0]?.toUpperCase()}${said.slice(1)}${each}, silent.`;
}

/** The button by the decision, and Space, which presses it from anywhere that has no use for it. */
export function PlayAll({ count }: { count: number }) {
  const [lengths, setLengths] = useState<number[]>([]);
  useEffect(() => {
    const look = () => setLengths(videos().flatMap((v) => (v.duration > 0 ? [v.duration] : [])));
    look();
    // A media event does not bubble: it is caught on its way down.
    document.addEventListener("loadedmetadata", look, true);
    const press = (event: KeyboardEvent) => {
      if (event.key !== " " || event.metaKey || event.ctrlKey || event.altKey || event.repeat)
        return;
      const target = event.target as HTMLElement;
      if (target.closest("[inert]")) return;
      // A control keeps its Space, but the picked idea's button, which has nothing left to do.
      const control = target.closest(
        "textarea, input:not([type=range]), select, button, summary, a, [contenteditable]",
      );
      if (control && !control.matches('.idea-pick button[aria-pressed="true"]')) return;
      event.preventDefault();
      playTogether();
    };
    window.addEventListener("keydown", press);
    return () => {
      document.removeEventListener("loadedmetadata", look, true);
      window.removeEventListener("keydown", press);
    };
  }, []);
  return (
    <div className="play-all">
      <p className="muted">{summary(count, lengths)}</p>
      <Button aria-keyshortcuts="Space" onClick={() => playTogether()}>
        <span aria-hidden="true">▶</span>
        {count === 2 ? "Play both together" : `Play all ${word(count)} together`}
        <kbd>space</kbd>
      </Button>
    </div>
  );
}
