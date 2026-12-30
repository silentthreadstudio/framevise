/** What a step shows, how it stands, and where its files are loaded from. */
import type { FormatId, Note, RoomGate, Sheet } from "@framevise/spec";
import type { Draft, Update } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { useLoads } from "../../../shared/review/loads.ts";
import type { StepViewProps } from "../Around.tsx";
import type { Files } from "../files.ts";
import { askedFor, pickOf } from "../model.ts";
import type { BarState, Pen } from "../use-pen.ts";

export type PageProps = StepViewProps & {
  row: RoomGate;
  draft: Draft;
  update: Update;
  pen: Pen;
  bar: BarState | undefined;
  /** He looks back at it: where to go on. */
  back: { to: StepViewProps["step"]; go(): void } | undefined;
};

export const ratioOfFormat = (format: FormatId = "16x9") => {
  const [w = 16, h = 9] = format.split("x").map(Number);
  return w / h;
};

export function useShown({ gateId, step, detail, client, version, row, draft, update }: PageProps) {
  const { gate, submission } = row;
  const shown = submission?.shown;
  const sheet: Sheet = shown?.sheet ?? { say: "" };
  const round = shown?.round ?? 1;
  const decision = gate.status === "decided" ? gate.decision : undefined;
  // One that is made again comes under the name it had.
  const again = shown?.media.reduce((sum, one) => sum + (one.again ?? 0), 0) ?? 0;
  const revision = `${version}.${round}${again ? `.${again}` : ""}`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film: detail.film, revision, report, loads };
  const files: Files = { files: submission?.files ?? [], media: shown?.media ?? [] };
  const { answers = [] } = sheet;
  const pick = decision ? decision.pick : pickOf(step, sheet, draft);
  return {
    ...{ sheet, round, decision, source, files, answers, pick },
    picked: answers.find(({ id }) => id === pick)?.title,
    onPick: decision ? undefined : (id: string) => update((d) => ({ ...d, pick: id })),
    there: (path: string | undefined) => files.media.some((one) => one.path === path),
    url: (path: string) => client.mediaUrl(detail.film, path, revision),
    /** His notes on this step, of every round. What he wrote while one was made names none. */
    notes: detail.notes.filter(
      ({ where: { at }, to }) => at?.step === step && (to !== "team" || at.round !== undefined),
    ),
    asked: decision ? undefined : askedFor(detail, gateId),
    failed: [...loads.values()].some((load) => load !== "ready" && load !== "unchecked"),
  };
}

export type Of = ReturnType<typeof useShown>;

export const ofRound = (notes: readonly Note[], at: number, now: number) =>
  notes.filter(({ where }) => (where.at?.round ?? now) === at);

/** "Cut paper" and "the marigold sky" of "Cut paper — the marigold sky". */
export function parted(title: string): [name: string, rest: string] {
  const [name = title, ...rest] = title.split(/\s+[—–]\s+/);
  return name.length > 2 && rest.length > 0 ? [name, rest.join(", ")] : [title, ""];
}
