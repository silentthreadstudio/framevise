/** The lanes of what is on screen, from the timelines the engine answered. */
import type { FormatId, RoomTimeline } from "@framevise/spec";
import type { TimelineState } from "../../shared/engine/use-timeline.ts";
import type { Lane, Sound } from "../../shared/player/Timeline.tsx";
import { words } from "../../shared/words.ts";
import type { Part } from "./model.ts";

const lane = (of: RoomTimeline["lanes"][number]): Lane => ({
  key: of.part,
  label: words(of.part),
  peaks: of.peaks,
});

/** The videos whose timelines are wanted: the one on screen, and every take, for its voice. */
export function drawn(parts: readonly Part[], part: Part | undefined, format: FormatId) {
  const takes = parts.filter((p) => p.option);
  return [...new Set(part ? [part, ...takes] : takes)].flatMap((p) => p.files[format] ?? []);
}

export function soundOf(
  parts: readonly Part[],
  part: Part,
  format: FormatId,
  timelines: ReadonlyMap<string, TimelineState>,
): Sound {
  const at = (of: Part) => timelines.get(of.files[format]?.path ?? "");
  const now = at(part);
  if (!part.files[format]) return { say: "There is no file to draw." };
  if (!now || now === "making") return { say: "Making the sound lanes." };
  if ("why" in now) return { say: now.why };
  const own = now.timeline.lanes;
  const takes = parts.filter((p) => p.option);
  if (!part.option || takes.length < 2) return { lanes: own.map(lane) };
  // One voice for each take, to be told apart; the music and effects are the playing one's.
  const voices = takes.flatMap((take): Lane[] => {
    const known = at(take);
    if (!known || typeof known !== "object" || !("timeline" in known)) return [];
    const voice = known.timeline.lanes.find((l) => l.part === "voice" || l.part === "sound");
    if (!voice) return [];
    const label = `${words(voice.part)} ${take.option}`;
    const key = `${voice.part} ${take.id}`;
    return [{ key, label, peaks: voice.peaks, dim: take.id !== part.id }];
  });
  const rest = own.filter((l) => l.part === "music" || l.part === "effects");
  return { lanes: [...voices, ...rest.map(lane)] };
}
