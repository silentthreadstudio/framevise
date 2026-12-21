/**
 * The preload script: runs sandboxed with context isolation and exposes exactly the bridge, nothing else.
 */
import { contextBridge, type IpcRendererEvent, ipcRenderer, webUtils } from "electron";
import { type FrameviseBridge, GATE_CHANNEL, ROOM_CHANNEL } from "./bridge.ts";

const bridge: FrameviseBridge = {
  pathForFile: (file) => webUtils.getPathForFile(file),
  onGate(listener) {
    const forward = (_event: IpcRendererEvent, gateId: string) => listener(gateId);
    ipcRenderer.on(GATE_CHANNEL, forward);
    return () => {
      ipcRenderer.removeListener(GATE_CHANNEL, forward);
    };
  },
  room: () => ipcRenderer.invoke(ROOM_CHANNEL),
};

contextBridge.exposeInMainWorld("framevise", bridge);
