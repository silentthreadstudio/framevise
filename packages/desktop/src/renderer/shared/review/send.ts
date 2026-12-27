/** Sends a decision: only on what is still offered, with the notes on it first. */
import type { Verdict } from "@framevise/spec";
import type { RoomClient } from "../engine/index.ts";
import { type Draft, markRequest, noteRequest, pinKey, stampOf } from "./draft.ts";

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
  sent(key: string): void;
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
  for (const { at, text } of draft.pins ?? []) {
    if (!text.trim()) continue;
    await client.note(markRequest(film, { key: "", at, text }, round));
    sent(pinKey(at));
  }
  for (const mark of draft.marks ?? []) {
    if (!mark.text.trim()) continue;
    await client.note(markRequest(film, mark, round));
    sent(mark.key);
  }
  const offered = detail.gates.find((g) => g.gate.gate_id === gateId)?.options;
  const pick = offered?.some((o) => o.id === draft.pick) ? draft.pick : undefined;
  const note = draft.note.trim();
  await client.decide(gateId, {
    verdict,
    ...(note ? { note } : {}),
    ...(pick ? { pick } : {}),
    ...(round === undefined ? {} : { round }),
  });
}
