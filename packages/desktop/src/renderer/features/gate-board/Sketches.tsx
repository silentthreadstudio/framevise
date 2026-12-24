/**
 * The ideas' moving sketches, `sketches/<idea>/`: which of their files the board takes, what a
 * column says when there is no video to play, and "Play all together".
 */
import type { RoomFile, RoomSubmission } from "@framevise/spec";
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

/** Why a sketch failed, from its record: undefined when it did not, null while it is read. */
function failure(text: string): string | undefined {
  try {
    const { status, reason } = JSON.parse(text) as { status?: unknown; reason?: unknown };
    if (status !== "failed") return undefined;
    // The engine's words open with which sketch it was, which the column already says.
    return String(reason ?? "").replace(/^sketch \S+ in \S+: |sketches\/[a-z0-9-]+\//g, "");
  } catch {
    return undefined;
  }
}

/**
 * What a column with nothing to show says: that its sketch failed, and why, or that it has none.
 * The record is read for a column that shows a sketch too: a file nobody reads never loads, and
 * holds the approval back.
 */
export function SketchState(props: {
  record: RoomFile | undefined;
  shown: boolean;
  source: Source;
}) {
  const { record, shown, source } = props;
  const read = useText(record, source);
  if (shown || (record && read.text === undefined && !read.error)) return null;
  const why = read.text === undefined ? undefined : failure(read.text);
  return (
    <p className="idea-nosketch" title={why}>
      {why === undefined ? "No sketch for this idea." : `The sketch could not be made: ${why}`}
    </p>
  );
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
