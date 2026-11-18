import type { HandLandmarker } from "@mediapipe/tasks-vision";
import { clamp, readGesture, type Sample } from "../game/encounter";

type Point = { x: number; y: number };
type PoseCallback = (x: number, y: number, t: number, angle: number) => void;
export type HandStatus = {
  detected: boolean;
  pinch: boolean;
  confidence: number;
  speed: number;
  points: Point[];
  open: boolean;
};
export type HandCallbacks = {
  grab: PoseCallback;
  move: PoseCallback;
  release: PoseCallback;
  cancel(): void;
  update(status: HandStatus): void;
  error(message: string): void;
};

const emptyStatus = (): HandStatus => ({
  detected: false,
  pinch: false,
  confidence: 0,
  speed: 0,
  points: [],
  open: false,
});
export const pinchSettings = {
  closeFractionOfPalm: 0.28,
  releaseHysteresis: 0.18,
  confirmationFrames: 2,
  lostAfterMs: 200,
  smoothingMs: 28,
};

// Converts uncropped MediaPipe coordinates into coordinates on the centered, cover-fit video.
export function coverPoints(
  points: Point[],
  vw: number,
  vh: number,
  w: number,
  h: number,
): Point[] {
  const scale = Math.max(w / vw, h / vh);
  const scaleX = (vw * scale) / w,
    scaleY = (vh * scale) / h;
  return points.map((p) => ({
    x: 0.5 + (p.x - 0.5) * scaleX,
    y: 0.5 + (p.y - 0.5) * scaleY,
  }));
}

export class HandGesture {
  private callbacks: HandCallbacks;
  private pinching = false;
  private pendingFrames = 0;
  private lastSeen = -Infinity;
  private samples: Sample[] = [];
  private anchor: Sample | null = null;
  sensitivity = 1;

  constructor(callbacks: HandCallbacks) {
    this.callbacks = callbacks;
  }

  clear() {
    if (this.pinching) this.callbacks.cancel();
    const wasDetected = this.anchor !== null;
    this.pinching = false;
    this.lastSeen = -Infinity;
    this.pendingFrames = 0;
    this.anchor = null;
    this.samples = [];
    if (wasDetected) this.callbacks.update(emptyStatus());
  }

  missing(t: number) {
    this.pendingFrames = 0;
    if (t - this.lastSeen >= pinchSettings.lostAfterMs) this.clear();
  }

  frame(
    raw: Point[],
    confidence: number,
    t: number,
    vw: number,
    vh: number,
    w: number,
    h: number,
  ) {
    if (raw.length !== 21 || !vw || !vh || !w || !h) {
      this.missing(t);
      return;
    }
    if (t - this.lastSeen >= pinchSettings.lostAfterMs) this.clear();
    const points = coverPoints(raw, vw, vh, w, h);
    const index = points[8],
      thumb = points[4];
    const x = (thumb.x + index.x) / 2,
      y = (thumb.y + index.y) / 2;
    if (x < 0 || x > 1 || y < 0 || y > 1) {
      this.missing(t);
      return;
    }

    // Measure in camera pixels so portrait crops and non-square sensors preserve finger geometry.
    const distance = (a: number, b: number) =>
      Math.hypot((raw[a].x - raw[b].x) * vw, (raw[a].y - raw[b].y) * vh);
    const palmSize = Math.max(distance(0, 9), distance(5, 17), 1);
    const gap = distance(4, 8) / palmSize;
    const closeThreshold =
      pinchSettings.closeFractionOfPalm * Math.sqrt(clamp(this.sensitivity, 0.65, 1.5));
    const change = this.pinching
      ? gap > closeThreshold + pinchSettings.releaseHysteresis
      : gap < closeThreshold;
    this.pendingFrames = change ? this.pendingFrames + 1 : 0;
    const angle = Math.atan2(
      (raw[9].y - raw[0].y) * vh,
      (raw[9].x - raw[0].x) * vw,
    );
    const previous = this.anchor;
    const blend = 1 - Math.exp(-Math.max(1, t - this.lastSeen) / pinchSettings.smoothingMs);
    const sx = previous ? previous.x + (x - previous.x) * blend : x;
    const sy = previous ? previous.y + (y - previous.y) * blend : y;
    const lastAngle = previous?.angle ?? angle;
    const smoothedAngle =
      lastAngle +
      Math.atan2(Math.sin(angle - lastAngle), Math.cos(angle - lastAngle)) *
        blend;
    this.anchor = { x: sx, y: sy, t, angle: smoothedAngle };
    this.lastSeen = t;
    this.samples = this.samples.filter((s) => t - s.t <= 180);
    this.samples.push(this.anchor);

    if (this.pendingFrames >= pinchSettings.confirmationFrames) {
      this.pendingFrames = 0;
      this.pinching = !this.pinching;
      const event = this.pinching ? "grab" : "release";
      this.callbacks[event](sx, sy, t, smoothedAngle);
    } else if (this.pinching) {
      this.callbacks.move(sx, sy, t, smoothedAngle);
    }
    const extended = [8, 12, 16, 20].filter(
      (tip) => distance(0, tip) > distance(0, tip - 2) * 1.13,
    ).length;
    this.callbacks.update({
      detected: true,
      pinch: this.pinching,
      open: !this.pinching && extended >= 3 && gap > closeThreshold,
      confidence,
      speed: readGesture(this.samples)?.speed ?? 0,
      points,
    });
  }
}

export class HandTracker {
  private video: HTMLVideoElement;
  private surface: HTMLElement;
  private callbacks: HandCallbacks;
  private gestures: HandGesture;
  private session: AbortController | null = null;
  private model: HandLandmarker | null = null;
  private animation = 0;

  constructor(
    video: HTMLVideoElement,
    callbacks: HandCallbacks,
    surface: HTMLElement,
  ) {
    this.video = video;
    this.callbacks = callbacks;
    this.surface = surface;
    this.gestures = new HandGesture(callbacks);
  }

  get sensitivity() {
    return this.gestures.sensitivity;
  }
  set sensitivity(value: number) {
    this.gestures.sensitivity = value;
  }

  async start(): Promise<void> {
    this.stop();
    const session = new AbortController();
    this.session = session;
    const { signal } = session;
    try {
      const { FilesetResolver, HandLandmarker } = await import(
        "@mediapipe/tasks-vision"
      );
      signal.throwIfAborted();
      const files = await FilesetResolver.forVisionTasks("/vision");
      signal.throwIfAborted();
      const load = async (delegate: "GPU" | "CPU") => {
        const model = await HandLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: "/hand_landmarker.task", delegate },
          canvas: document.createElement("canvas"),
          runningMode: "VIDEO",
          numHands: 1,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.5,
        });
        if (signal.aborted) {
          model.close();
          signal.throwIfAborted();
        }
        this.model = model;
      };
      let usingGPU = true;
      try {
        await load("GPU");
      } catch {
        signal.throwIfAborted();
        usingGPU = false;
        await load("CPU");
      }
      signal.throwIfAborted();

      let lastVideoTime = -1,
        lastFrame = -Infinity,
        interval = 42;
      const schedule = () => {
        if (
          !signal.aborted &&
          !document.hidden &&
          this.model &&
          !this.animation
        ) {
          this.animation = requestAnimationFrame(processFrame);
        }
      };
      const fail = () => {
        if (signal.aborted) return;
        this.stop();
        this.callbacks.error(
          "Hand tracking was interrupted. Try enabling it again or use touch controls.",
        );
      };
      const processFrame = (t: number) => {
        this.animation = 0;
        if (signal.aborted || document.hidden || !this.model) return;
        const video = this.video;
        if (
          video.readyState >= 2 &&
          video.currentTime !== lastVideoTime &&
          t - lastFrame >= interval
        ) {
          lastVideoTime = video.currentTime;
          lastFrame = t;
          const before = performance.now();
          try {
            const result = this.model.detectForVideo(video, t);
            const raw = result.landmarks[0];
            if (raw) {
              this.gestures.frame(
                raw,
                result.handedness[0]?.[0]?.score ?? 0,
                t,
                video.videoWidth,
                video.videoHeight,
                this.surface.clientWidth,
                this.surface.clientHeight,
              );
            } else this.gestures.missing(t);
          } catch {
            if (!usingGPU) {
              fail();
              return;
            }
            usingGPU = false;
            this.gestures.clear();
            this.model.close();
            this.model = null;
            void load("CPU").then(schedule, fail);
            return;
          }
          interval = clamp((performance.now() - before) * 2, 42, 105);
        } else if (t - lastFrame >= pinchSettings.lostAfterMs) this.gestures.missing(t);
        schedule();
      };
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.hidden) {
            cancelAnimationFrame(this.animation);
            this.animation = 0;
            this.gestures.clear();
          } else schedule();
        },
        { signal },
      );
      schedule();
    } catch (error) {
      signal.throwIfAborted();
      this.stop();
      throw new Error(
        "Could not load hand tracking on this device. Try again or use touch controls.",
        { cause: error },
      );
    }
  }

  stop(): void {
    this.session?.abort();
    this.session = null;
    if (this.animation) cancelAnimationFrame(this.animation);
    this.animation = 0;
    this.model?.close();
    this.model = null;
    this.gestures.clear();
  }
}
