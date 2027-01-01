/**
 * Builds `bin/framevise-swap`, which puts a new version of the app in the place of the one that runs,
 * once that has closed (packages/desktop/src/main/updates).
 */
import { join } from "node:path";
import { buildSwift } from "./swift.ts";

export function buildSwap(to: string): void {
  if (process.platform !== "darwin") return;
  buildSwift("packages/desktop/src/main/updates/swap.swift", join(to, "bin", "framevise-swap"));
}
