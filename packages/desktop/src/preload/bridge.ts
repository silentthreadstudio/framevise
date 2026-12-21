/**
 * The preload bridge (seam S7): the only native surface the renderer sees, as `window.framevise`.
 * Main and preload share the channel names from here.
 */

/** Main sends a gate id on this channel whenever it routes to a gate. */
export const GATE_CHANNEL = "fv:gate";

/** The renderer asks main on this channel for the running engine's room handover. */
export const ROOM_CHANNEL = "fv:room";

/** How to reach the running engine's HTTP listener on 127.0.0.1. */
export interface RoomHandover {
  origin: string;
  /** The engine's per-session token; never shown or stored by the renderer. */
  token: string;
}

export interface FrameviseBridge {
  /** The real filesystem path of a file dropped from Finder (`webUtils.getPathForFile`). */
  pathForFile(file: File): string;
  /** Calls `listener` with each gate id main routes to; returns the unsubscribe. */
  onGate(listener: (gateId: string) => void): () => void;
  /** The running engine's origin and token, or null when no engine runs. */
  room(): Promise<RoomHandover | null>;
}
