/** The renderer's entry: wires the bridge and the engine cache to the shell. */
import { createRoot } from "react-dom/client";
import type { FrameviseBridge } from "../../preload/bridge.ts";
import { createGateRoute } from "../features/gate-link/index.ts";
import { createEngineCache, EngineProvider, offlineEngine } from "../shared/engine/index.ts";
import { App } from "./App.tsx";

declare global {
  interface Window {
    framevise: FrameviseBridge;
  }
}

// Subscribed before React renders: main sends a waiting deep link as soon as the page has loaded.
const route = createGateRoute(window.framevise);
// The room API client replaces `offlineEngine`.
const cache = createEngineCache(offlineEngine);
const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(
  <EngineProvider cache={cache}>
    <App route={route} room={window.framevise.room()} />
  </EngineProvider>,
);
