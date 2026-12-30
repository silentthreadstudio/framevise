/**
 * Tells him, also when he looks at something else, that a film waits for him: a new round of a step
 * was shown, or the Director asked something and goes on when he answers. It is told once, always,
 * and only of what came after this window opened: what waited before is on the first page.
 *
 * It listens with the page's own connection, which goes on while the window is covered or minimised.
 * What came while no engine answered is found when one does again.
 */
import {
  type RoomEvent,
  type RoomFilmSummary,
  STEP_NAMES,
  StepId,
  type TeamAnswer,
} from "@framevise/spec";
import type { FrameviseBridge } from "../../preload/bridge.ts";
import type { Connection, RoomClient } from "../shared/engine/index.ts";
import { stepTitle } from "../shared/words.ts";

const YOURS = "It’s your turn.";

/** "Intent" and "Explore" are names of what is done, the others of what there is to see. */
const said = (step: StepId) =>
  step === "intent" || step === "explore" ? STEP_NAMES[step] : `The ${STEP_NAMES[step]}`;

/** What waits, in one line: a step of the six by its name, one of an earlier film as it is there. */
export function waitsLine(stage: string): string {
  const step = StepId.safeParse(stage).data;
  return `${step ? `${said(step)} is ready` : stepTitle(stage)}. ${YOURS}`;
}

export const ASKED_LINE = `The Director has a question. ${YOURS}`;

/** Whether the team waits for his answer to it, and does not only tell him something. */
export const asks = ({ now, ideas, words }: Pick<TeamAnswer, "now" | "ideas" | "words">) =>
  !now && (ideas !== undefined || /[?？؟]/.test(words));

export function watchTurns(
  connection: Pick<Connection, "current" | "subscribe" | "onEvent">,
  tell: FrameviseBridge["tellTurn"],
  opened = Date.now(),
): () => void {
  /** The rounds and questions that are known. */
  const known = new Set<string>();
  /** By film of the earlier steps: the gate that waits. */
  const gates = new Map<string, string>();
  /** macOS asks him once whether the app may tell him: when there is a film, and before it waits. */
  let expected = false;
  let epoch = 0;
  /** The films were read once: from then on, one that waits has come to. */
  let begun = false;

  const isNew = (key: string, at: string | undefined) => {
    if (known.has(key)) return false;
    known.add(key);
    return at !== undefined && Date.parse(at) >= opened;
  };

  /** What `film` waits for and he was not told, by its gate. */
  const newOf = async (client: RoomClient, { film, gate, steps }: RoomFilmSummary) => {
    if (!steps) {
      const before = gates.get(film);
      if (gate) gates.set(film, gate.gate_id);
      else gates.delete(film);
      return begun && gate && before !== gate.gate_id
        ? { gateId: gate.gate_id, body: waitsLine(gate.stage) }
        : undefined;
    }
    const { talk = [] } = await client.film(film);
    const shown = talk.findLast((one) => one.what === "shown");
    const last = talk.at(-1);
    const answer = last?.what === "answer" && asks(last.answer) ? last.answer : undefined;
    const round = shown && isNew(`${film}.${shown.step} ${shown.round}`, shown.at);
    const question = answer && isNew(`${film} ${answer.id}`, answer.at);
    if (round && gate?.stage === shown.step) {
      return { gateId: gate.gate_id, body: waitsLine(shown.step) };
    }
    return question ? { gateId: `${film}.${answer.step}`, body: ASKED_LINE } : undefined;
  };

  /** One reading after the other, so that nothing is told twice. */
  let line: Promise<unknown> = Promise.resolve();
  const look = (which: (film: RoomFilmSummary) => boolean) => {
    line = line
      .then(async () => {
        const state = connection.current();
        if (state.status !== "online") return;
        const films = await state.client.films();
        if (!expected && films.some(({ stage }) => stage !== null)) {
          expected = true;
          tell(null);
        }
        for (const film of films.filter(which)) {
          const turn = await newOf(state.client, film);
          if (turn) tell({ ...turn, title: film.title });
        }
        begun = true;
      })
      // The engine is gone; the next connection looks again.
      .catch(() => {});
  };

  const connected = () => {
    const state = connection.current();
    if (state.status !== "online" || state.epoch === epoch) return;
    epoch = state.epoch;
    // On the first one, what is not waiting has nothing to tell.
    look(({ gate, stage }) => gate !== null || (begun && stage !== null));
  };
  const heard = (event: RoomEvent) => {
    const waits = event.type === "gate" && event.gate.status === "pending";
    const over = event.type === "gate" && gates.has(event.film);
    if (waits || over || (event.type === "talk" && asks(event.answer)) || !expected) {
      look(({ film }) => film === event.film);
    }
  };
  const leave = [connection.subscribe(connected), connection.onEvent(heard)];
  connected();
  return () => {
    for (const one of leave) one();
  };
}
