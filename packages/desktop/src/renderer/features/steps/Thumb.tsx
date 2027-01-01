/** The thing itself, small: what a note is on, a clip at the second of the note. */
import type { PlanDraft, RoomFilmResponse, RoomTable, Shown } from "@framevise/spec";
import type { About } from "../../shared/review/draft.ts";
import { isWhole } from "../../shared/review/draft.ts";
import type { Size } from "../../shared/review/model.ts";
import { reload } from "../../shared/ui/loads.ts";
import { Picture } from "../../shared/ui/Picture.tsx";
import { growingOf } from "./watch/grow.ts";

type Seen = Pick<Shown, "sheet" | "media">;

const written = ({ media, ...sheet }: PlanDraft): Seen => ({
  sheet: { ...sheet, say: sheet.say ?? "" },
  media,
});

/** What was shown of the step that a note is on. */
export function shownFor(detail: RoomFilmResponse, { at }: About): Seen | undefined {
  // A moment is also one of the plan that is being written.
  if (at.moment !== undefined && detail.draft) return written(detail.draft);
  const growing = at.step === "cut" ? growingOf(detail) : undefined;
  if (growing) {
    const { path, seconds } = growing;
    return { sheet: { say: "", file: path }, media: [{ path, seconds }] };
  }
  return detail.gates.find(({ gate }) => gate.stage === at.step)?.submission?.shown;
}

/** The picture or clip that a note is on. */
export function fileFor({ at }: About, shown: Seen | undefined, table?: RoomTable) {
  if (at.find) {
    const media = table?.finds.find(({ id }) => id === at.find)?.media;
    return media?.find(({ w }) => w);
  }
  const path = at.moment
    ? shown?.sheet.moments?.[at.moment - 1]?.file
    : at.answer
      ? shown?.sheet.answers?.find(({ id }) => id === at.answer)?.file
      : at.row
        ? undefined
        : shown?.sheet.file;
  return shown?.media.find((one) => one.path === path);
}

/** The size of the picture a place can be marked on. */
export function pictureOf(mark: About, shown: Seen | undefined): Size | undefined {
  const { w, h } = fileFor(mark, shown) ?? {};
  // Only the steps that are watched have a picture to point at.
  const watched = ["looks", "moment", "cut"].includes(mark.at.step);
  return watched && w && h && !isWhole(mark) ? { w, h } : undefined;
}

export function Thumb(props: { mark: About; detail: RoomFilmResponse; url(path: string): string }) {
  const { mark, detail, url } = props;
  const file = fileFor(mark, shownFor(detail, mark), detail.table);
  return file && !isWhole(mark) ? (
    <Still file={file} time={mark.time ?? mark.range?.[0]} url={url} />
  ) : null;
}

export function Still({
  file,
  time,
  url,
}: {
  file: { path: string; seconds?: number | undefined };
  time?: number | undefined;
  url(path: string): string;
}) {
  return (
    <span className="bar-thumb">
      {file.seconds === undefined ? (
        <Picture src={url(file.path)} alt="" />
      ) : (
        <video
          key={time}
          crossOrigin="anonymous"
          src={`${url(file.path)}#t=${time ?? 0}`}
          muted
          preload="metadata"
          tabIndex={-1}
          aria-hidden="true"
          onError={reload}
        />
      )}
    </span>
  );
}
