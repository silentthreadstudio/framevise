/**
 * The preload script: runs sandboxed with context isolation and exposes exactly the bridge, nothing else.
 */
import { contextBridge, type IpcRendererEvent, ipcRenderer, webUtils } from "electron";
import {
  COMMAND_CHANNEL,
  EXPORT_CHANNEL,
  EXPORTED_CHANNEL,
  type ExportState,
  type FrameviseBridge,
  GATE_CHANNEL,
  MENU_CHANNEL,
  type MenuCommand,
  MOVE_CHANNEL,
  ROOM_CHANNEL,
  SETUP_CHANNEL,
  START_CHANNEL,
  TURN_CHANNEL,
  UPDATE_CHANNEL,
  UPDATED_CHANNEL,
  type UpdateState,
} from "./bridge.ts";

/** Hands the page one value per message, never the message's event. */
function listen<T>(channel: string, listener: (value: T) => void): () => void {
  const forward = (_event: IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(channel, forward);
  return () => {
    ipcRenderer.removeListener(channel, forward);
  };
}

const bridge: FrameviseBridge = {
  pathForFile: (file) => webUtils.getPathForFile(file),
  onGate: (listener) => listen<string>(GATE_CHANNEL, listener),
  onCommand: (listener) => listen<MenuCommand>(COMMAND_CHANNEL, listener),
  setMenu: ({ allFilms, nextWaiting }) => ipcRenderer.send(MENU_CHANNEL, { allFilms, nextWaiting }),
  tellTurn: (turn) => ipcRenderer.send(TURN_CHANNEL, turn),
  export: ({ film, act, as }) => ipcRenderer.invoke(EXPORT_CHANNEL, { film, act, as }),
  onExport: (listener) => listen<ExportState>(EXPORTED_CHANNEL, listener),
  setup: (ask) => ipcRenderer.invoke(SETUP_CHANNEL, ask),
  update: (ask) => ipcRenderer.invoke(UPDATE_CHANNEL, ask),
  onUpdate: (listener) => listen<UpdateState>(UPDATED_CHANNEL, listener),
  move: () => ipcRenderer.invoke(MOVE_CHANNEL),
  startEngine: () => ipcRenderer.invoke(START_CHANNEL),
  room: () => ipcRenderer.invoke(ROOM_CHANNEL),
};

contextBridge.exposeInMainWorld("framevise", bridge);
