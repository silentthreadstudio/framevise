/** Sends a decision: only on what is still offered, with the notes on it first. */
import { ROOM_TEXT_MAX, type Verdict } from "@framevise/spec";
import type { RoomClient } from "../engine/index.ts";
import {
  type Draft,
  isWhole,
  type Mark,
  markRequest,
  noteRequest,
  spoken,
  stampOf,
} from "./draft.ts";

export class Changed extends Error {
  constructor() {
    super("What was submitted changed since it was shown. Look again, then decide.");
  }
}

export interface Send {
  client: RoomClient;
  film: string;
  gateId: string;
  verdict: Verdict;
  /** What the person decided with; its `on` stamps what they saw. */
  draft: Draft;
  /** Of a new film: the round on screen. The engine refuses an answer to an older one. */
  round?: number | undefined;
  /** A note reached the film: it must not be pinned twice. */
  sent(key: string, id?: string): void;
}

export async function send({
  client,
  film,
  gateId,
  verdict,
  draft,
  round,
  sent,
}: Send): Promise<void> {
  if (draft.open) throw new Error("A note on a still is open. Keep it or cancel it.");
  const detail = await client.film(film);
  if (stampOf(detail, gateId) !== draft.on) throw new Changed();
  for (const note of draft.notes) {
    await client.note(noteRequest(film, note));
    sent(note.key);
  }
  // Every comment is a note of its own, so that what came of it can be told. Only a yes that picks
  // none of what was offered needs his words on all of it as its own: they are what it takes.
  const offered = detail.gates.find((g) => g.gate.gate_id === gateId)?.options;
  const pick = offered?.some((o) => o.id === draft.pick) ? draft.pick : undefined;
  const folds = verdict === "approve" && !pick && (offered?.length ?? 0) > 0;
  const { order } = draft;
  let words = draft.note.trim();
  const placed: Mark[] = [];
  const changes: { row: number; value: string }[] = [];
  for (const mark of draft.marks ?? []) {
    if (mark.was !== undefined && mark.at.row) {
      changes.push({ row: mark.at.row, value: mark.text });
      continue;
    }
    const more = [words, spoken(mark)].filter(Boolean).join("\n");
    if (folds && isWhole(mark) && more.length <= ROOM_TEXT_MAX) words = more;
    else if (mark.text.trim()) placed.push(mark);
  }
  for (const mark of placed) {
    const { id } = await client.note(markRequest(film, mark, round));
    sent(mark.key, id);
  }
  // Only what comes from another than the one he picked is said, and only of those that are offered.
  const taken = Object.entries(draft.mix ?? {}).filter(
    ([, id]) => id !== pick && offered?.some((o) => o.id === id),
  );
  const mix = taken.length > 0 ? Object.fromEntries(taken) : undefined;
  await client.decide(gateId, {
    verdict,
    ...(words ? { note: words } : {}),
    ...(pick ? { pick } : {}),
    ...(pick && mix ? { mix } : {}),
    ...(changes.length > 0 ? { changes } : {}),
    ...(order ? { moments: order.put } : {}),
    ...(round === undefined ? {} : { round }),
  });
}
