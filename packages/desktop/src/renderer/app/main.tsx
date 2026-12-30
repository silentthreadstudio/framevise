/** The renderer's entry: wires the bridge and the engine connection to the shell. */
import { createRoot } from "react-dom/client";
import type { FrameviseBridge } from "../../preload/bridge.ts";
import { Move } from "../features/steps/index.ts";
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

const element = document.getElementById("root");
if (!element) throw new Error("index.html has no #root");
const root = createRoot(element);
if (new URLSearchParams(location.search).has("move")) {
  // An app that has to be moved first starts nothing and asks for nothing else.
  root.render(<Move bridge={window.framevise} />);
} else {
  // Subscribed before React renders: main sends a waiting deep link as soon as the page has loaded.
  const route = createRoute(window.framevise, window);
  const connection = createConnection({ bridge: window.framevise });
  watchTurns(connection, window.framevise.tellTurn);
  root.render(<App route={route} connection={connection} bridge={window.framevise} />);
}
