/** What the box and the panel need of the step on screen, beside what each step tells them. */
import type { StepId } from "@framevise/spec";
import { createContext } from "react";
import type { RoomClient } from "../../../shared/engine/index.ts";

export interface Room {
  step: StepId;
  client: RoomClient;
  /** Changes when the files must be loaded again. */
  version: string;
}

export const RoomContext = createContext<Room | undefined>(undefined);
