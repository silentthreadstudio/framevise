/**
 * The preload bridge: the only native surface the renderer sees, as `window.framevise`. Main and
 * preload share the channel names from here.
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

/** The page asks main on this channel for the first steps, or for one of them to be done. */
export const SETUP_CHANNEL = "fv:setup";

/** Where films are started: the two that framevise works in. */
export type SetupHost = "claude" | "opencode";

/** Where framevise is: in a folder of its own, in one project of his, or in all of them. */
export type SetupWay = "folder" | "project" | "user";

/**
 * `look` only reads. `link` makes the command, `choose` has him pick the folder of its own or a
 * project, `prepare` sets framevise up in one of the three ways for a host, `show` opens the folder
 * in the Finder. With `too` the host is added, and the one he chose before still opens. The page
 * never names a path or a program.
 */
export type SetupAsk =
  | { act: "look" | "link" }
  | { act: "choose" | "show"; way: "folder" | "project" }
  | { act: "prepare"; way: SetupWay; host: SetupHost; too?: true };

/** What of the first steps is done on this Mac. Every path is written as he would say it. */
export interface SetupState {
  /** Absent from a checkout, which has no program to link to. */
  command?: {
    /**
     * `line`: the link is there, and his terminal does not look in its folder. `taken`: something
     * else lies where the link belongs.
     */
    state: "missing" | "line" | "ready" | "taken";
    /** The link, or the command that is there already. */
    at: string;
    /** Of `line`: what he pastes into his terminal once. framevise never runs it. */
    line?: string;
  };
  /** Which of the two are on this Mac. */
  hosts: SetupHost[];
  /** The way it is set up, the one he took last; its own folder while it is not. */
  way: SetupWay;
  /** The films' folder, chosen or suggested, and what it is set up for. */
  folder: { at: string; for: SetupHost[] };
  /** The project he chose, once there is one. */
  project?: { at: string; for: SetupHost[] };
  /**
   * For all his projects: where the files go, and what that brings into his other chats. Absent
   * where the command does not tell, and then only a folder of its own is offered.
   */
  user?: { at: Record<SetupHost, string>; for: SetupHost[]; says: Record<SetupHost, string> };
  /** Which of the two that opens, once he chose; without it his terminal asks him. */
  with?: SetupHost;
  /** What opens the Director the way it is set up, to paste into a terminal. */
  opens: string;
  /** The last ask, when it did not work, and why: one or two sentences for him. */
  failed?: { act: SetupAsk["act"]; why: string };
}

/** The page asks main on this channel about a new version; main tells what changes on the other. */
export const UPDATE_CHANNEL = "fv:update";
export const UPDATED_CHANNEL = "fv:updated";

/**
 * `look` only reads. `now` brings the new version, once nobody works. `stop` ends that again, or forgets
 * what went wrong. `on` and `off` turn the looking for new versions on and off, `news` opens the page of
 * the release in his browser. The page names no version and no address.
 */
export type UpdateAsk = "look" | "now" | "stop" | "on" | "off" | "news";

/**
 * How far a new version is. `waiting`: it is here and checked, and the team still works. `placing`: the
 * app and its engine close, and the new one opens.
 */
export type UpdateStage = "there" | "fetching" | "checking" | "waiting" | "placing";

/** Versions are written as they are said: 0.2 for 0.2.0. */
export interface UpdateState {
  /** The version that runs. */
  has: string;
  /** Whether it looks for new ones. */
  looks: boolean;
  /** It was brought just now, and this is its first start. */
  now?: true;
  /** The places whose agents and skills could not be brought along, as he would say them. */
  left?: string[];
  /** A newer one is there. */
  offer?: {
    version: string;
    /** Up to three lines of plain text. */
    news: string[];
    stage: UpdateStage;
    /** Of `fetching`, from 0 to 1. */
    done?: number;
    /** Somebody works on a film, or something is being made. */
    busy?: true;
    /** The app may not be replaced from here: what he pastes into his terminal instead. */
    byHand?: string;
    /** Why it did not come, and what to do: one or two sentences. */
    failed?: string;
  };
}

/** The page of an app that lies on its disk image asks main on this channel to move it. */
export const MOVE_CHANNEL = "fv:move";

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
  /** Does one of the first steps, and answers how all of them stand. */
  setup(ask: SetupAsk): Promise<SetupState>;
  /** What there is about new versions; null where this app does not bring them itself. */
  update(ask: UpdateAsk): Promise<UpdateState | null>;
  /** Calls `listener` whenever that changes; returns the unsubscribe. */
  onUpdate(listener: (state: UpdateState) => void): () => void;
  /** Moves the app to Applications and opens it there. It answers only when that did not work. */
  move(): Promise<{ failed: string }>;
  /** Starts the engine as the command does, unless one already answers. */
  startEngine(): Promise<StartResult>;
}
