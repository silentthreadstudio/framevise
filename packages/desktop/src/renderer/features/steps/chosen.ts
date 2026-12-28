/** What he chose in a step that has his yes: the one picture or clip that stands for it from then on. */
import type { RoomFilmResponse, Shown, ShownMedia, StepId } from "@framevise/spec";

export interface Chosen {
  path: string;
  /** Its name, where it has one. */
  title?: string;
  /** What the engine measured of it. A clip has `seconds`. */
  media: ShownMedia;
  /** The round it was shown in. */
  round: number;
}

/** What was shown and what he said to it, once he said yes. */
export function agreed(detail: Pick<RoomFilmResponse, "gates">, step: StepId) {
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  const decision = row?.gate.status === "decided" ? row.gate.decision : undefined;
  return decision?.verdict === "approve" ? { decision, shown: row?.submission?.shown } : undefined;
}

export function chosenIn(
  detail: Pick<RoomFilmResponse, "gates">,
  step: StepId,
): Chosen | undefined {
  const said = agreed(detail, step);
  if (!said?.shown) return undefined;
  const { shown } = said;
  const at = fileIn(shown, said.decision.pick);
  const media = at && shown.media.find(({ path, w }) => path === at.file && w);
  return media && at
    ? { path: at.file, media, round: shown.round, ...(at.title ? { title: at.title } : {}) }
    : undefined;
}

/** His pick, the film, the big moment of the plan, or the first picture he saw beside the words. */
function fileIn(
  { sheet }: Shown,
  pick: string | undefined,
): { file: string; title?: string } | undefined {
  const answers = sheet.answers ?? [];
  const mine =
    answers.find(({ id }) => id === pick) ?? (answers.length === 1 ? answers[0] : undefined);
  if (mine?.file) return { file: mine.file, title: mine.title };
  if (sheet.file) return { file: sheet.file };
  const moment = sheet.moments?.find(({ big }) => big) ?? sheet.moments?.[0];
  if (moment) return { file: moment.file, title: moment.title };
  return sheet.pictures?.[0];
}

/** Late in a clip, where most of it is there to be seen. */
export const lateIn = (seconds: number) => Math.round(seconds * 0.8 * 100) / 100;
