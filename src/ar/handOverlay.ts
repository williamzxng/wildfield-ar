import type {
  HandLandmarker,
  HandLandmarkerResult,
  HandLandmarkerOptions,
} from "@mediapipe/tasks-vision";
import { RiggedHandRenderer, type HandPoint } from "./riggedHand";
import { HandMotion, maxHandGapMs, type HandPose } from "./handMotion";
import { HandBall, type HandBallView } from "./handBall";
import { CatchGesture, type CatchWorld } from "./catchGesture";
import { PalmDepthContinuity } from "./palmDepth";

export type HandTrackingStatus =
  | "loading"
  | "searching"
  | "tracked"
  | "no-frames"
  | "unavailable"
  | "render-unavailable";
export interface HandDiagnostics {
  backend: string;
  frames: number;
  results: number;
  detections: number;
  ballHeld: boolean;
  draws: number;
  drawHz: number;
  detectionHz: number;
  inferenceMs: number;
  input: string;
  status: HandTrackingStatus | null;
  selfTest: string;
}
type Frame = HTMLCanvasElement | HTMLVideoElement | OffscreenCanvas | ImageData;
type Registration = (point: HandPoint) => { x: number; y: number };
type Crop = { x: number; y: number; width: number; height: number };
// Allow for rounding and a little jitter in 30 Hz camera timestamps.
const workerFrameInterval = 1000 / 30 - 2;
const mainFrameInterval = 1000 / 15 - 2;

function sameGripProjection(
  a: HandBallView,
  b: HandBallView,
  width: number,
  height: number,
) {
  if (
    Math.abs(a.radiusPx - b.radiusPx) >= 0.5 ||
    Math.abs((a.depth ?? 0) - (b.depth ?? 0)) >= 0.5
  )
    return false;
  const m = a.mask,
    n = b.mask;
  if (m && n) {
    // On a nearly circular silhouette, a change of axis angle barely moves its edge.
    const rotationShift =
      Math.abs(Math.sin(m.angle - n.angle)) * (m.majorPx - m.minorPx);
    return (
      Math.hypot((m.x - n.x) * width, (m.y - n.y) * height) < 0.5 &&
      Math.abs(m.majorPx - n.majorPx) < 0.5 &&
      Math.abs(m.minorPx - n.minorPx) < 0.5 &&
      rotationShift < 0.5
    );
  }
  return (
    !m && !n && Math.hypot((a.x - b.x) * width, (a.y - b.y) * height) < 0.5
  );
}
type WorkerReply =
  | { type: "ready"; delegate: "CPU" | "GPU" }
  | { type: "result"; result: HandLandmarkerResult; delegate: "CPU" | "GPU" }
  | { type: "checked"; passed: boolean }
  | { type: "error"; reason: string };

const options: HandLandmarkerOptions = {
  baseOptions: { modelAssetPath: "/hand_landmarker.task" },
  runningMode: "VIDEO",
  numHands: 1,
  minHandDetectionConfidence: 0.5,
  minHandPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
};

function sdkURL() {
  return new URL(
    "../../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs",
    import.meta.url,
  ).href;
}

/** The active camera driver supplies upright frames registered to this overlay. */
export class HandOverlay {
  private readonly canvas = document.createElement("canvas");
  private renderer?: RiggedHandRenderer;
  private readonly motion = new HandMotion();
  private readonly palmDepth = new PalmDepthContinuity();
  private readonly ball: HandBall | CatchGesture;
  private previousPalm?: {
    side?: string;
    image: HandPoint[];
    pendingSide?: string;
  };
  private readonly sharedARScene: boolean;
  private displayFrame?: number;
  private pendingScenePose?: HandPose;
  private displayedPose?: HandPose;
  private displayedBall?: HandBallView;
  private worker?: Worker;
  private cpu?: HandLandmarker;
  private usingMain = false;
  private snapshot?: OffscreenCanvas | HTMLCanvasElement;
  private context?:
    | OffscreenCanvasRenderingContext2D
    | CanvasRenderingContext2D;
  private ready = false;
  private busy = false;
  private disposed = false;
  private epoch = 0;
  private submittedEpoch = 0;
  private submittedTime = -Infinity;
  private interval = workerFrameInterval;
  private searchIndex = 0;
  private misses = 0;
  private focus?: { x: number; y: number };
  private region: Crop = { x: 0, y: 0, width: 1, height: 1 };
  private inferenceStarted = 0;
  private register?: Registration;
  private lastSeen = -Infinity;
  private lastResultAt?: number;
  private expire?: number;
  private workDeadline?: number;
  private frameDeadline?: number;
  private pendingCPUFrame?: number;
  private status?: HandTrackingStatus;
  private lastImageCheck = -Infinity;
  private blackSince = -Infinity;
  private probe?: CanvasRenderingContext2D;
  private readonly diagnostics: HandDiagnostics = {
    backend: "Starting",
    frames: 0,
    results: 0,
    detections: 0,
    ballHeld: false,
    draws: 0,
    drawHz: 0,
    detectionHz: 0,
    inferenceMs: 0,
    input: "Waiting",
    status: null,
    selfTest: "Not run",
  };
  private reportTime = -Infinity;
  private rateTime = 0;
  private previousDraws = 0;
  private previousDetections = 0;
  private noHandSince: number | null = null;
  private inputWasBitmap = false;
  private checking = false;
  private checkEpoch = 0;
  private backendResults = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly onStatus?: (status: HandTrackingStatus) => void,
    private readonly isVisible: () => boolean = () => !document.hidden,
    private readonly displayClock: AnimationFrameProvider = window,
    world?: CatchWorld,
  ) {
    this.sharedARScene = !!world;
    this.ball = world ? new CatchGesture(world) : new HandBall();
  }

  start(): void {
    if (this.disposed || this.status) return;
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.className = "ar-hand-model ar-hand-skeleton";
    this.canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1";
    this.host.append(this.canvas);
    this.setStatus("loading");
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("resize", this.viewportChanged);
    try {
      const worker = new Worker(new URL("./handWorker.js", import.meta.url), {
        name: "wildfield-hand",
      });
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<WorkerReply>) => {
        if (this.disposed || worker !== this.worker) return;
        clearTimeout(this.workDeadline);
        const reply = event.data;
        if (reply.type === "ready") {
          this.diagnostics.backend = "Worker " + reply.delegate;
          this.modelReady();
        } else if (reply.type === "result") {
          this.diagnostics.backend = "Worker " + reply.delegate;
          this.accept(reply.result);
        } else if (reply.type === "checked") this.finishCheck(reply.passed);
        else void this.startMainCPU();
      };
      const useCPU = () => {
        if (this.worker === worker) void this.startMainCPU();
      };
      worker.onerror = useCPU;
      worker.onmessageerror = useCPU;
      this.workDeadline = window.setTimeout(
        () => void this.startMainCPU(),
        30000,
      );
      worker.postMessage({ type: "start", sdk: sdkURL(), options });
    } catch {
      void this.startMainCPU();
    }
  }

  private async startMainCPU() {
    if (this.disposed || this.usingMain) return;
    this.usingMain = true;
    if (this.checking) this.diagnostics.selfTest = "Retrying on CPU";
    this.checkEpoch++;
    this.checking = false;
    this.diagnostics.backend = "Starting main CPU";
    this.ready = this.busy = false;
    this.worker?.terminate();
    this.worker = undefined;
    clearTimeout(this.frameDeadline);
    clearTimeout(this.workDeadline);
    this.clear();
    this.setStatus("loading");
    // Phones can expose workers while denying their WebGL context or bitmap
    // transport. The ordinary DOM-canvas path also works without OffscreenCanvas.
    this.snapshot = this.context = undefined;
    this.workDeadline = window.setTimeout(
      () => this.fail("unavailable"),
      45000,
    );
    try {
      const sdk = (await import(
        /* @vite-ignore */ sdkURL()
      )) as typeof import("@mediapipe/tasks-vision");
      if (!this.loading()) return;
      const files = await sdk.FilesetResolver.forVisionTasks("/vision");
      if (!this.loading()) return;
      const detector = await sdk.HandLandmarker.createFromOptions(files, {
        ...options,
        baseOptions: { ...options.baseOptions, delegate: "CPU" },
        canvas: document.createElement("canvas"),
      });
      if (!this.loading()) {
        detector.close();
        return;
      }
      clearTimeout(this.workDeadline);
      this.cpu = detector;
      this.diagnostics.backend = "Main CPU";
      this.interval = mainFrameInterval;
      this.modelReady();
      if (this.diagnostics.selfTest === "Retrying on CPU")
        void this.checkDetector();
    } catch {
      this.fail("unavailable");
    }
  }

  private loading() {
    return !this.disposed && this.status === "loading";
  }

  private modelReady() {
    this.ready = true;
    this.backendResults = 0;
    if (this.isVisible() && !this.showFloatingBall()) return;
    // Loading a graph does not warm its kernels. Report readiness for live
    // tracking only after the first real camera inference has completed.
    this.report(true);
    this.armFrameDeadline();
  }

  private report(force = false) {
    const now = performance.now();
    if (!force && now - this.reportTime < 1000) return;
    this.reportTime = now;
    const elapsed = now - this.rateTime;
    const stats = this.diagnostics;
    if (this.status !== "tracked" || elapsed >= 950) {
      const scale =
        this.status === "tracked" && elapsed > 0 ? 1000 / elapsed : 0;
      stats.drawHz = Math.round((stats.draws - this.previousDraws) * scale);
      stats.detectionHz = Math.round(
        (stats.detections - this.previousDetections) * scale,
      );
      this.previousDraws = stats.draws;
      this.previousDetections = stats.detections;
      this.rateTime = now;
    }
    this.host.dispatchEvent?.(
      new CustomEvent<HandDiagnostics>("wildfield-hand-diagnostics", {
        detail: { ...this.diagnostics, status: this.status ?? null },
      }),
    );
  }

  private armFrameDeadline() {
    clearTimeout(this.frameDeadline);
    if (this.busy || this.checking || !this.isVisible()) return;
    this.frameDeadline = window.setTimeout(() => {
      if (this.disposed || !this.ready || !this.isVisible()) return;
      this.clear();
      this.setStatus("no-frames");
    }, 4000);
  }

  /** A camera with no hand and a silent inference failure both return empty
   * lists. Run one known-positive image through the active transport and model.
   * IMAGE mode isolates this control from VIDEO's previous hand rectangle. */
  private async checkDetector() {
    if (this.disposed || this.checking) return;
    this.checking = true;
    const epoch = ++this.checkEpoch;
    const current = () => !this.disposed && epoch === this.checkEpoch;
    this.diagnostics.selfTest = "Checking " + this.diagnostics.backend;
    this.report(true);
    clearTimeout(this.frameDeadline);
    const image = new Image();
    const abandon = () => {
      if (!current()) return;
      this.checkEpoch++;
      this.checking = false;
      this.diagnostics.selfTest = "Reference image unavailable";
      this.report(true);
      this.armFrameDeadline();
    };
    this.workDeadline = window.setTimeout(abandon, 12000);
    try {
      image.src = "/hand-reference.jpg";
      await image.decode();
    } catch {
      if (current()) {
        clearTimeout(this.workDeadline);
        abandon();
      }
      return;
    }
    if (!current()) return;
    clearTimeout(this.workDeadline);
    this.workDeadline = window.setTimeout(() => this.finishCheck(false), 12000);
    try {
      if (this.worker) {
        const surface =
          this.inputWasBitmap && typeof OffscreenCanvas !== "undefined"
            ? new OffscreenCanvas(image.width, image.height)
            : document.createElement("canvas");
        surface.width = image.width;
        surface.height = image.height;
        const context = surface.getContext("2d") as
          | CanvasRenderingContext2D
          | OffscreenCanvasRenderingContext2D
          | null;
        if (!context) throw new Error("Cannot draw hand control image");
        context.drawImage(image, 0, 0);
        if ("transferToImageBitmap" in surface) {
          const pixels = surface.transferToImageBitmap();
          try {
            this.worker.postMessage({ type: "check", pixels }, [pixels]);
          } catch (error) {
            pixels.close();
            throw error;
          }
        } else {
          const pixels = context.getImageData(
            0,
            0,
            surface.width,
            surface.height,
          );
          this.worker.postMessage({ type: "check", pixels }, [
            pixels.data.buffer,
          ]);
        }
      } else if (this.cpu) {
        const model = this.cpu;
        await model.setOptions({ runningMode: "IMAGE" });
        if (!current()) return;
        const passed = model.detect(image).landmarks[0]?.length === 21;
        await model.setOptions({ runningMode: "VIDEO" });
        if (current()) this.finishCheck(passed);
      }
    } catch {
      if (current()) this.finishCheck(false);
    }
  }

  private finishCheck(passed: boolean) {
    if (this.disposed || !this.checking) return;
    clearTimeout(this.workDeadline);
    this.checking = false;
    this.checkEpoch++;
    if (!passed && !this.usingMain) {
      this.diagnostics.selfTest = "Retrying on CPU";
      void this.startMainCPU();
      return;
    }
    this.diagnostics.selfTest = passed
      ? "Passed on " + this.diagnostics.backend
      : "Failed on main CPU";
    this.report(true);
    if (!passed) this.fail("unavailable");
    else {
      // Restoring VIDEO recreates its graph. Give that first live inference
      // the same warmup window as a newly opened camera.
      this.backendResults = 0;
      this.armFrameDeadline();
    }
  }

  wantsFrame(time: number): boolean {
    return (
      this.ready &&
      !this.disposed &&
      !this.busy &&
      !this.checking &&
      this.isVisible() &&
      time - this.submittedTime >= this.interval
    );
  }

  submit(
    frame: Frame,
    time: number,
    register?: Registration,
    crop?: Crop,
  ): void {
    if (!this.wantsFrame(time)) return;
    const fullWidth = "videoWidth" in frame ? frame.videoWidth : frame.width;
    const fullHeight =
      "videoHeight" in frame ? frame.videoHeight : frame.height;
    if (!fullWidth || !fullHeight) return;
    this.busy = true;
    this.submittedTime = time;
    this.inferenceStarted = performance.now();
    this.submittedEpoch = this.epoch;
    this.register = register;
    this.diagnostics.frames++;
    this.diagnostics.input = fullWidth + " × " + fullHeight;
    try {
      const visible = crop ?? {
        x: 0,
        y: 0,
        width: fullWidth,
        height: fullHeight,
      };
      const area = this.searchArea(visible.width, visible.height);
      this.region = {
        x: area.x / visible.width,
        y: area.y / visible.height,
        width: area.width / visible.width,
        height: area.height / visible.height,
      };
      const x = Math.round(visible.x + area.x);
      const y = Math.round(visible.y + area.y);
      const { width, height } = area;
      let input: HTMLCanvasElement | OffscreenCanvas | ImageData;
      if (frame instanceof ImageData) {
        if (
          x === 0 &&
          y === 0 &&
          width === frame.width &&
          height === frame.height
        )
          input = frame;
        else {
          input = new ImageData(width, height);
          for (let row = 0; row < height; row++) {
            const offset = ((row + y) * frame.width + x) * 4;
            input.data.set(
              frame.data.subarray(offset, offset + width * 4),
              row * width * 4,
            );
          }
        }
      } else {
        const scale = Math.min(1, 640 / Math.max(width, height));
        const snapshot = this.resizeSnapshot(
          Math.max(1, Math.round(width * scale)),
          Math.max(1, Math.round(height * scale)),
        );
        // Copy before the floor renderer paints over its camera framebuffer.
        this.context!.drawImage(
          frame,
          x,
          y,
          width,
          height,
          0,
          0,
          snapshot.width,
          snapshot.height,
        );
        input = snapshot;
      }
      const now = performance.now();
      if (this.status !== "tracked" && now - this.lastImageCheck >= 850) {
        this.lastImageCheck = now;
        const lit = this.hasImage(input);
        if (lit) this.blackSince = -Infinity;
        else if (!Number.isFinite(this.blackSince)) this.blackSince = now;
      }
      const dark =
        now - this.blackSince > 2300 && Number.isFinite(this.blackSince);
      if (dark) this.setStatus("no-frames");
      else if (this.status === "no-frames")
        this.setStatus(this.backendResults ? "searching" : "loading");
      // The driver intentionally withholds frames while one inference is in
      // flight. A cold GPU compile is a detector delay, not a camera outage.
      clearTimeout(this.frameDeadline);
      this.report();

      if (this.worker) {
        let pixels: ImageData | ImageBitmap;
        let transfers: Transferable[];
        if ("transferToImageBitmap" in input) {
          this.inputWasBitmap = true;
          pixels = input.transferToImageBitmap();
          transfers = [pixels];
        } else {
          this.inputWasBitmap = false;
          // The WebXR driver reuses its readback buffer next frame. Transfer
          // our own copy, bypassing the RGBA -> bitmap -> texture round trip.
          pixels =
            input instanceof ImageData
              ? input === frame
                ? new ImageData(
                    new Uint8ClampedArray(input.data),
                    input.width,
                    input.height,
                  )
                : input
              : this.context!.getImageData(0, 0, input.width, input.height);
          transfers = [pixels.data.buffer as ArrayBuffer];
        }
        try {
          this.worker.postMessage({ type: "frame", pixels, time }, transfers);
        } catch (error) {
          if ("close" in pixels) pixels.close();
          throw error;
        }
        this.workDeadline = window.setTimeout(
          () => void this.startMainCPU(),
          this.backendResults === 0 ? 25000 : 6000,
        );
      } else if (this.cpu) {
        // A single deferred frame keeps the synchronous CPU inference outside
        // the XR render callback; drop new camera frames until this one finishes.
        const frameForCPU =
          input instanceof ImageData
            ? new ImageData(
                new Uint8ClampedArray(input.data),
                input.width,
                input.height,
              )
            : input;
        this.pendingCPUFrame = window.setTimeout(() => {
          if (!this.cpu || this.disposed) return;
          try {
            this.accept(this.cpu.detectForVideo(frameForCPU, time));
          } catch {
            this.fail("unavailable");
          }
        }, 0);
      }
    } catch {
      if (this.usingMain) this.fail("unavailable");
      else void this.startMainCPU();
    }
  }

  private resizeSnapshot(width: number, height: number) {
    if (!this.snapshot) {
      this.snapshot =
        !this.usingMain && typeof OffscreenCanvas !== "undefined"
          ? new OffscreenCanvas(width, height)
          : document.createElement("canvas");
      const ctx = this.snapshot.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("Cannot capture camera frames");
      this.context = ctx;
    }
    if (this.snapshot.width !== width || this.snapshot.height !== height) {
      this.snapshot.width = width;
      this.snapshot.height = height;
    }
    return this.snapshot;
  }

  private searchArea(w: number, h: number): Crop {
    const width = Math.max(1, Math.round(w)),
      height = Math.max(1, Math.round(h));
    if (!this.searchIndex) return { x: 0, y: 0, width, height };
    // The palm detector works on a square input. A full, tall phone frame
    // shrinks a hand against the floor to a few detector pixels. Search
    // overlapping square regions, then follow a detected hand in that crop.
    const centers = [
      [0.5, 0.5],
      [0.8, 0.86],
      [0.2, 0.14],
      [0.2, 0.86],
      [0.8, 0.14],
    ];
    const [cx, cy] = this.focus
      ? [this.focus.x, this.focus.y]
      : centers[this.searchIndex - 1];
    const side = Math.max(1, Math.round(Math.min(width, height) * 0.81));
    return {
      x: Math.round(Math.max(0, Math.min(width - side, width * cx - side / 2))),
      y: Math.round(
        Math.max(0, Math.min(height - side, height * cy - side / 2)),
      ),
      width: side,
      height: side,
    };
  }

  private hasImage(input: HTMLCanvasElement | OffscreenCanvas | ImageData) {
    let rgba: Uint8ClampedArray;
    if (input instanceof ImageData) rgba = input.data;
    else {
      if (!this.probe) {
        const small = document.createElement("canvas");
        small.width = small.height = 12;
        this.probe =
          small.getContext("2d", { willReadFrequently: true }) ?? undefined;
      }
      if (!this.probe) return true;
      this.probe.drawImage(input, 0, 0, 12, 12);
      rgba = this.probe.getImageData(0, 0, 12, 12).data;
    }
    const stride = Math.max(1, Math.floor(rgba.length / (144 * 4))) * 4;
    for (let i = 0; i < rgba.length; i += stride) {
      if (rgba[i] > 8 || rgba[i + 1] > 8 || rgba[i + 2] > 8) return true;
    }
    return false;
  }

  private accept(result: HandLandmarkerResult) {
    this.busy = false;
    this.backendResults++;
    if (!this.disposed) this.armFrameDeadline();
    if (this.submittedEpoch !== this.epoch || this.disposed) return;
    const now = performance.now();
    // In XR the next camera readback can take longer than the worker itself.
    const resultGap =
      this.lastResultAt === undefined ? 300 : now - this.lastResultAt;
    this.lastResultAt = now;
    const elapsed = now - this.inferenceStarted;
    this.diagnostics.results++;
    this.diagnostics.inferenceMs = Math.round(elapsed);
    if (this.status === "loading") this.setStatus("searching");
    // A busy worker already rejects frames. Once it replies, take the next
    // fresh camera sample. Leave time between synchronous main-thread calls
    // for the display to present the glove and the camera background.
    if (this.usingMain)
      this.interval = Math.max(mainFrameInterval, Math.min(500, elapsed * 3));
    const points = result.landmarks[0];
    if (
      points?.length !== 21 ||
      !points.every(
        (p) =>
          Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z),
      )
    ) {
      // Freeze the glove through a single missed detection. Its last measured
      // velocity is no longer evidence for where the hand is going.
      this.stopMotion();
      this.ball.miss();
      this.noHandSince ??= now;
      this.misses++;
      if (this.misses >= (this.searchIndex ? 2 : 3)) {
        this.searchIndex = (this.searchIndex + 1) % 6;
        this.focus = undefined;
        this.misses = 0;
      }
      if (this.status === "tracked" && now - this.lastSeen > 160) {
        // A fast flick can blur a frame just before the fingers open. Clear
        // the glove, but let the existing grip deadline cover that gap.
        if (this.ball.holding) this.renderer?.clear();
        else this.hide();
      }
      if (
        this.status === "searching" &&
        this.diagnostics.detections === 0 &&
        this.diagnostics.selfTest === "Not run" &&
        this.diagnostics.results >= 12 &&
        now - this.noHandSince >= 3500
      ) {
        void this.checkDetector();
      }
      return;
    }
    this.noHandSince = null;
    // A delayed inference can arrive after the person has moved away.
    if (now - this.submittedTime > maxHandGapMs) {
      this.ball.miss();
      if (this.status === "tracked") this.hide();
      return;
    }
    this.diagnostics.detections++;
    this.misses = 0;
    const region = this.region;
    const visible = points.map((p) => ({
      x: region.x + p.x * region.width,
      y: region.y + p.y * region.height,
      z: p.z * region.width,
    }));
    if (this.searchIndex) {
      const boundsX = visible.map((p) => p.x),
        boundsY = visible.map((p) => p.y);
      this.focus = {
        x: (Math.min(...boundsX) + Math.max(...boundsX)) / 2,
        y: (Math.min(...boundsY) + Math.max(...boundsY)) / 2,
      };
    }
    const mapped = this.register
      ? visible.map((p) => ({ ...p, ...this.register!(p) }))
      : visible;
    const world = result.worldLandmarks[0];
    const measuredPose: HandPose = {
      image: mapped,
      world:
        world?.length === 21 &&
        world.every(
          (p) =>
            Number.isFinite(p.x) &&
            Number.isFinite(p.y) &&
            Number.isFinite(p.z),
        )
          ? world
          : undefined,
      handedness: this.trackedSide(
        mapped,
        result.handedness[0]?.[0]?.categoryName,
      ),
    };
    const pose = this.palmDepth.observe(
      measuredPose,
      this.canvas.clientWidth,
      this.canvas.clientHeight,
      this.submittedTime,
    );
    const changed = this.ball.observe(
      pose,
      this.canvas.clientWidth,
      this.canvas.clientHeight,
      this.submittedTime,
    );
    const snap = this.motion.observe(pose, this.submittedTime, now);
    const immediate =
      snap ?? (changed && !this.motion.moving ? pose : undefined);
    if (this.sharedARScene) {
      if (immediate) this.pendingScenePose = immediate;
    } else {
      if (immediate && !this.draw(immediate)) return;
      this.scheduleDisplay();
    }
    this.lastSeen = now;
    this.blackSince = -Infinity;
    this.setStatus("tracked");
    clearTimeout(this.expire);
    // An inspection turn can hide the knuckles for several observations.
    // Keep ownership for the full reacquisition window; misses never throw.
    const grace = this.ball.holding
      ? maxHandGapMs
      : Math.min(maxHandGapMs, Math.max(350, 2 * resultGap, 3 * elapsed));
    this.expire = window.setTimeout(() => this.hide(), grace);
  }

  private trackedSide(image: HandPoint[], detected?: string) {
    const last = this.previousPalm;
    let side = detected ?? last?.side;
    let pendingSide: string | undefined;
    if (last?.side && detected && detected !== last.side) {
      const width = this.canvas.clientWidth,
        height = this.canvas.clientHeight;
      const distance = (a: HandPoint, b: HandPoint) =>
        Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
      const reach = Math.max(
        0.12 * Math.min(width, height),
        Math.min(
          distance(last.image[0], last.image[9]),
          distance(image[0], image[9]),
        ),
      );
      // A curled finger can obscure a single knuckle. Match a majority of
      // the palm landmarks before deciding this is a different hand.
      const matches = [0, 5, 9, 13, 17].filter(
        (i) => distance(last.image[i], image[i]) <= reach,
      );
      if (matches.length >= 3) {
        const dx = (image[9].x - image[0].x) * width;
        const dy = (image[9].y - image[0].y) * height;
        const ax = (image[17].x - image[5].x) * width;
        const ay = (image[17].y - image[5].y) * height;
        const area = Math.abs(dx * ay - dy * ax);
        // A narrow projected palm gives little evidence of left versus right.
        // Require two broad views before correcting a free hand's side.
        const broad =
          area > 0.35 * Math.max(1, dx * dx + dy * dy, ax * ax + ay * ay);
        if (!this.ball.holding && broad) pendingSide = detected;
        if (!pendingSide || last.pendingSide !== detected) side = last.side;
      }
    }
    this.previousPalm = { side, image, pendingSide };
    return side;
  }

  private draw(pose: HandPose, checkProjectionOnly = false) {
    try {
      this.renderer ??= new RiggedHandRenderer(this.canvas, this.sharedARScene);
      const width = this.canvas.clientWidth,
        height = this.canvas.clientHeight;
      const view = this.ball.present(
        pose.image,
        width,
        height,
        pose.world,
        pose.handedness,
      );
      const last = this.displayedBall;
      if (
        checkProjectionOnly &&
        view &&
        last &&
        sameGripProjection(view, last, width, height)
      )
        return true;
      if (this.renderer.show(pose.image, pose.world, pose.handedness, view))
        this.diagnostics.draws++;
      this.displayedPose = pose;
      this.displayedBall = view ? { ...view } : undefined;
      const held = view?.held ?? false;
      if (held !== this.diagnostics.ballHeld) {
        this.diagnostics.ballHeld = held;
        this.report(true);
      }
      return true;
    } catch {
      this.fail("render-unavailable");
      return false;
    }
  }

  private showFloatingBall() {
    try {
      const view = this.ball.present(
        undefined,
        this.canvas.clientWidth,
        this.canvas.clientHeight,
      );
      if (!view) {
        this.renderer?.clear();
        return true;
      }
      this.renderer ??= new RiggedHandRenderer(this.canvas, this.sharedARScene);
      this.renderer.showBall(view);
      return true;
    } catch {
      this.fail("render-unavailable");
      return false;
    }
  }

  private scheduleDisplay() {
    if (this.motion.moving && this.displayFrame === undefined) {
      this.displayFrame = this.displayClock.requestAnimationFrame(this.display);
    }
  }

  private display = (now: number) => {
    this.displayFrame = undefined;
    if (this.disposed || !this.isVisible()) return;
    const pose = this.motion.sample(now);
    if (pose && this.draw(pose)) this.scheduleDisplay();
  };

  /** Both AR layers use this frame's camera and hand before the world draw.
   * Inference can finish between frames, and must not move just one layer. */
  presentSceneFrame(now: number) {
    if (!this.sharedARScene || this.disposed || !this.isVisible()) return;
    const pose = this.motion.sample(now) ?? this.pendingScenePose;
    this.pendingScenePose = undefined;
    const display =
      pose ?? (this.ball.holding ? this.displayedPose : undefined);
    if (display) this.draw(display, !pose);
  }

  private stopMotion() {
    if (this.displayFrame !== undefined) {
      this.displayClock.cancelAnimationFrame(this.displayFrame);
      this.displayFrame = undefined;
    }
    this.motion.reset();
    this.pendingScenePose = this.displayedPose = this.displayedBall = undefined;
  }

  clear(): void {
    this.epoch++;
    this.lastResultAt = undefined;
    this.searchIndex = this.misses = 0;
    this.focus = undefined;
    this.noHandSince = null;
    this.hide();
  }

  private hide(): void {
    clearTimeout(this.expire);
    this.previousPalm = undefined;
    this.palmDepth.reset();
    this.stopMotion();
    this.ball.lose();
    this.diagnostics.ballHeld = false;
    if (this.ready && this.isVisible()) {
      if (!this.showFloatingBall()) return;
    } else this.renderer?.clear();
    if (this.status === "tracked") {
      this.setStatus("searching");
    }
    this.lastSeen = -Infinity;
  }

  private visibility = () => {
    if (!this.isVisible()) this.clear();
    else if (this.ready) {
      if (this.status !== "tracked") this.showFloatingBall();
      this.armFrameDeadline();
    }
  };
  private viewportChanged = () => this.clear();

  private fail(status: "unavailable" | "render-unavailable") {
    if (this.disposed) return;
    this.ready = this.busy = false;
    this.clear();
    clearTimeout(this.workDeadline);
    clearTimeout(this.frameDeadline);
    this.worker?.terminate();
    this.worker = undefined;
    this.cpu?.close();
    this.cpu = undefined;
    this.setStatus(status);
  }

  private setStatus(status: HandTrackingStatus) {
    if (status === this.status || this.disposed) return;
    this.status = status;
    this.onStatus?.(status);
    this.report(true);
  }

  dispose(): void {
    this.disposed = true;
    this.palmDepth.reset();
    this.stopMotion();
    this.ball.lose();
    clearTimeout(this.pendingCPUFrame);
    clearTimeout(this.expire);
    clearTimeout(this.frameDeadline);
    clearTimeout(this.workDeadline);
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("resize", this.viewportChanged);
    this.worker?.terminate();
    this.cpu?.close();
    this.renderer?.dispose();
    this.snapshot = this.context = undefined;
    this.canvas.remove();
  }
}
