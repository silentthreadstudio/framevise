/**
 * The preload bridge (seam S7): the only native surface the renderer sees, as `window.framevise`.
 * Main and preload share the channel names from here.
 */

/** Main sends a gate id on this channel whenever it routes to a gate. */
export const GATE_CHANNEL = "fv:gate";

export interface FrameviseBridge {
  /** The real filesystem path of a file dropped from Finder (`webUtils.getPathForFile`). */
  pathForFile(file: File): string;
  /** Calls `listener` with each gate id main routes to; returns the unsubscribe. */
  onGate(listener: (gateId: string) => void): () => void;
}
