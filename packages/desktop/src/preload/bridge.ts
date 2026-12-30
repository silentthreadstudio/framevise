/**
 * The preload bridge (seam S7): the only native surface the renderer sees, as `window.framevise`.
 * Main and preload share the channel names from here.
 */

/** Main sends a gate id on this channel whenever it routes to a gate. */
export const GATE_CHANNEL = "fv:gate";

/** The renderer asks main on this channel for the running engine's room handover. */
export const ROOM_CHANNEL = "fv:room";

/** Main sends the menu's choice on this channel, for the page to carry out. */
export const COMMAND_CHANNEL = "fv:command";

/** The renderer asks main on this channel to start the engine. The message carries nothing. */
export const START_CHANNEL = "fv:start";

/**
 * How a start ended: an engine answered, one is there and does not answer, so nothing was started,
 * or none did, with one sentence for the person that says why.
 */
export type StartResult = "answered" | "silent" | { failed: string };

/** What the menu can ask of the page. */
export const COMMANDS = ["all-films", "next-waiting"] as const;
export type MenuCommand = (typeof COMMANDS)[number];

/** The page tells main on this channel which of the menu's choices would do something. */
export const MENU_CHANNEL = "fv:menu";

export interface MenuState {
  allFilms: boolean;
  nextWaiting: boolean;
}

/** The page tells main on this channel that a film waits for him, or that one may. */
export const TURN_CHANNEL = "fv:turn";

/** What the Mac's notification says; a press on it opens the gate. */
export interface Turn {
  gateId: string;
  /** The film's name. */
  title: string;
  body: string;
}

/** The page asks main on this channel to export a film; main tells how it goes on the other. */
export const EXPORT_CHANNEL = "fv:export";
export const EXPORTED_CHANNEL = "fv:exported";

/** `again` forgets the last export, `show` shows its file in the Finder. */
export interface ExportAsk {
  film: string;
  act: "start" | "stop" | "again" | "show" | "state";
  /** With `start`. */
  as?: "original" | "publish" | "send";
}

export interface ExportState {
  film: string;
  as: "original" | "publish" | "send";
  /** `waiting`: a place is chosen, and the file is still being made. */
  state: "waiting" | "copying" | "done" | "cancelled" | "failed";
  /** Where it goes. */
  file?: string;
  /** Of `waiting` and `copying`, from 0 to 1. */
  done?: number;
  /** Of `failed`: one sentence. */
  why?: string;
}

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
  /** Calls `listener` with each choice made in the menu; returns the unsubscribe. */
  onCommand(listener: (command: MenuCommand) => void): () => void;
  /** Turns the menu's two choices on or off. */
  setMenu(state: MenuState): void;
  /**
   * Shows a notification of the Mac, also while the app is in front. With null none is shown: macOS
   * asks him whether the app may, so that the first one is not lost to that question.
   */
  tellTurn(turn: Turn | null): void;
  /** Exports a finished film. It answers how the film's export stands; null before there is one. */
  export(ask: ExportAsk): Promise<ExportState | null>;
  /** Calls `listener` whenever an export goes on; returns the unsubscribe. */
  onExport(listener: (state: ExportState) => void): () => void;
  /** Starts the engine as the command does, unless one already answers. */
  startEngine(): Promise<StartResult>;
}
