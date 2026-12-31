/**
 * The room's event stream (Q11): server-sent events for gate, note and job changes. They come from
 * the journal itself, wrapped so that every writer is heard: an event goes out once its row is
 * committed, and a transaction that rolls back sends none.
 */
import type { RoomEvent } from "@framevise/spec";
import type { Journal } from "../../journal/index.ts";

/** How often an idle stream is written to, well inside the transport's idle timeout (60 s). */
export const HEARTBEAT_MS = 15_000;
/** The most a slow reader's stream holds, in bytes; past it the stream ends. */
export const STREAM_BUFFER = 1 << 20;

export interface Events {
  publish(event: RoomEvent): void;
  /** A new client's stream; it ends when the client leaves, falls behind or the hub closes. */
  stream(): ReadableStream<Uint8Array>;
  /** Ends every stream; later ones end at once. */
  close(): void;
}

export function createEvents(): Events {
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const drop = (client: ReadableStreamDefaultController<Uint8Array>) => {
    clients.delete(client);
    if (clients.size === 0) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
  };
  const end = (client: ReadableStreamDefaultController<Uint8Array>) => {
    drop(client);
    client.close();
  };
  const send = (text: string) => {
    const bytes = encoder.encode(text);
    for (const client of clients) {
      // The room reads the films again on reconnecting, so ending a slow stream loses nothing.
      if ((client.desiredSize ?? 0) < bytes.length) end(client);
      else client.enqueue(bytes);
    }
  };

  return {
    publish: (event) => send(`data: ${JSON.stringify(event)}\n\n`),
    stream: () => {
      let own: ReadableStreamDefaultController<Uint8Array>;
      return new ReadableStream<Uint8Array>(
        {
          start(controller) {
            own = controller;
            controller.enqueue(encoder.encode(": connected\n\n"));
            if (closed) return controller.close();
            clients.add(controller);
            heartbeat ??= setInterval(() => send(":\n\n"), HEARTBEAT_MS);
          },
          cancel: () => drop(own),
        },
        { highWaterMark: STREAM_BUFFER, size: (chunk) => chunk?.byteLength ?? 0 },
      );
    },
    close: () => {
      closed = true;
      for (const client of clients) end(client);
    },
  };
}

/**
 * `journal`, publishing each gate, note, job and answer row once it is committed. An approval record that
 * changes what a waiting gate shows, its step asked again or submitted, is published as that gate's
 * row, which itself does not change.
 */
export function publishing(journal: Journal, publish: (event: RoomEvent) => void): Journal {
  /** The open transaction's events, sent when it commits. */
  let held: RoomEvent[] | undefined;
  const emit = (event: RoomEvent) => {
    if (held) held.push(event);
    else publish(event);
  };
  return {
    ...journal,
    appendGate: (film, gate) => {
      const seq = journal.appendGate(film, gate);
      emit({ type: "gate", film, seq, gate });
      return seq;
    },
    appendApproval: (film, record) => {
      const seq = journal.appendApproval(film, record);
      if (record.what === "submitted" || (record.what === "reopened" && record.resend)) {
        const gate = journal.gates(film).find((g) => g.gate_id === record.gate_id);
        // A gate being reopened from a decision sends its new row itself.
        if (gate?.status === "pending") emit({ type: "gate", film, seq, gate });
      }
      return seq;
    },
    appendNote: (film, note) => {
      const seq = journal.appendNote(film, note);
      emit({ type: "note", film, seq, note });
      return seq;
    },
    appendJob: (film, job) => {
      const seq = journal.appendJob(film, job);
      emit({ type: "job", film, seq, job });
      return seq;
    },
    appendHost: (film, row) => {
      const seq = journal.appendHost(film, row);
      if (
        [
          ...["began", "called", "runs", "ended", "told", "picture", "removed", "goes"],
          ...["suggested", "settled"],
        ].includes(row.what)
      )
        emit({ type: "work", film, seq });
      if (row.what === "answer") emit({ type: "talk", film, seq, answer: row.answer });
      return seq;
    },
    transaction: (fn) => {
      // A nested call is the journal's to refuse.
      if (held) return journal.transaction(fn);
      const events: RoomEvent[] = [];
      held = events;
      try {
        const result = journal.transaction(fn);
        held = undefined;
        for (const event of events) publish(event);
        return result;
      } finally {
        held = undefined;
      }
    },
  };
}
