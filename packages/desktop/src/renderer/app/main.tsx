/** The renderer's entry: wires the bridge and the engine connection to the shell. */
import { createRoot } from "react-dom/client";
import type { FrameviseBridge } from "../../preload/bridge.ts";
import { createConnection } from "../shared/engine/index.ts";
import { addFonts } from "../shared/ui/fonts/faces.ts";
import { App } from "./App.tsx";
import { createRoute } from "./route.ts";
import { watchTurns } from "./turns.ts";

declare global {
  interface Window {
    framevise: FrameviseBridge;
  }
}

addFonts(document.fonts);

// Subscribed before React renders: main sends a waiting deep link as soon as the page has loaded.
const route = createRoute(window.framevise, window);
const connection = createConnection({ bridge: window.framevise });
watchTurns(connection, window.framevise.tellTurn);
const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(<App route={route} connection={connection} bridge={window.framevise} />);
