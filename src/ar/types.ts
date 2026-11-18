import type { HandTrackingStatus } from "./handOverlay";
import type { BallKind, Phase } from "../game/encounter";

export type FloorStatus = "scanning" | "ready" | "placed" | "lost";
export type HandStatus = HandTrackingStatus | "camera-unavailable";

export interface FloorOptions {
  host: HTMLElement;
  overlay: HTMLElement;
  onStatus: (status: FloorStatus) => void;
  onHandStatus?: (status: HandStatus) => void;
  onEncounter?: (phase: Phase, kind: BallKind, shake: number) => void;
  onEnd: () => void;
  onError?: (message: string) => void;
}

export interface FloorSession {
  start(): Promise<void>;
  place(): void;
  reposition(): void;
  restartEncounter?(): void;
  stop(): Promise<void>;
  dispose(): void;
}
