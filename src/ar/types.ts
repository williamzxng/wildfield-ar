export type FloorStatus = "scanning" | "ready" | "placed" | "lost";

export interface FloorOptions {
  host: HTMLElement;
  overlay: HTMLElement;
  onStatus: (status: FloorStatus) => void;
  onEnd: () => void;
  onError?: (message: string) => void;
}

export interface FloorSession {
  start(): Promise<void>;
  place(): void;
  reposition(): void;
  stop(): Promise<void>;
  dispose(): void;
}
