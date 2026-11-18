import { drawLandmarks } from "../components/landmarks";

export type HandTrackingStatus =
  | "loading"
  | "searching"
  | "tracked"
  | "unavailable";
type Point = { x: number; y: number };
type Registration = (point: Point) => Point;
type Frame = HTMLCanvasElement | HTMLVideoElement | OffscreenCanvas | ImageData;
type WorkerReply =
  | { type: "ready" }
  | { type: "error"; reason: string }
  | { type: "result"; points: Point[] };

/** A single, end-to-end hand pipeline. Frames are submitted by the active AR
 * driver so inference always sees the same camera and crop as the user. */
export class HandOverlay {
  private readonly canvas = document.createElement("canvas");
  private worker?: Worker;
  private snapshot?: OffscreenCanvas;
  private context?: OffscreenCanvasRenderingContext2D;
  private ready = false;
  private busy = false;
  private disposed = false;
  private epoch = 0;
  private submittedEpoch = 0;
  private submittedTime = -Infinity;
  private inferenceStarted = 0;
  private register?: Registration;
  private lastSeen = -Infinity;
  private expire?: number;
  private status?: HandTrackingStatus;

  constructor(
    private readonly host: HTMLElement,
    private readonly onStatus?: (status: HandTrackingStatus) => void,
  ) {}

  start(): void {
    if (this.disposed || this.status) return;
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.className = "ar-hand-skeleton";
    this.canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1";
    this.host.append(this.canvas);
    this.setStatus("loading");
    try {
      this.snapshot = new OffscreenCanvas(1, 1);
      const context = this.snapshot.getContext("2d", { alpha: false });
      if (!context) throw new Error("Cannot capture camera frames");
      this.context = context;
      const worker = new Worker(new URL("./handWorker.js", import.meta.url), {
        name: "wildfield-hand",
      });
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<WorkerReply>) => {
        if (this.disposed) return;
        const reply = event.data;
        if (reply.type === "ready") {
          this.ready = true;
          this.setStatus("searching");
        } else if (reply.type === "result") {
          this.busy = false;
          if (this.submittedEpoch === this.epoch)
            this.show(reply.points, performance.now() - this.inferenceStarted);
        } else this.fail();
      };
      worker.onerror = () => this.fail();
      worker.onmessageerror = () => this.fail();
      const sdk = new URL(
        "../../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs",
        import.meta.url,
      );
      worker.postMessage({ type: "start", sdk: sdk.href });
      document.addEventListener("visibilitychange", this.visibility);
      window.addEventListener("resize", this.viewportChanged);
    } catch {
      this.fail();
    }
  }

  wantsFrame(time: number): boolean {
    // Cap CPU/GPU contention with world tracking, and never queue old frames.
    return (
      this.ready &&
      !this.disposed &&
      !this.busy &&
      !document.hidden &&
      time - this.submittedTime >= 1000 / 16
    );
  }

  submit(frame: Frame, time: number, register?: Registration): void {
    if (
      !this.wantsFrame(time) ||
      !this.worker ||
      !this.snapshot ||
      !this.context
    )
      return;
    const width = "videoWidth" in frame ? frame.videoWidth : frame.width;
    const height = "videoHeight" in frame ? frame.videoHeight : frame.height;
    if (!width || !height) return;
    this.busy = true;
    this.submittedTime = time;
    this.inferenceStarted = performance.now();
    this.submittedEpoch = this.epoch;
    this.register = register;
    try {
      if (frame instanceof ImageData) {
        // ImageData is supplied by the native camera driver at inference size.
        this.resizeSnapshot(width, height);
        this.context.putImageData(frame, 0, 0);
      } else {
        const scale = Math.min(1, 640 / Math.max(width, height));
        this.resizeSnapshot(
          Math.max(1, Math.round(width * scale)),
          Math.max(1, Math.round(height * scale)),
        );
        // Snapshot synchronously, before Three draws the creature into XR8's
        // camera framebuffer. Only the independent bitmap crosses threads.
        this.context.drawImage(
          frame,
          0,
          0,
          this.snapshot.width,
          this.snapshot.height,
        );
      }
      const bitmap = this.snapshot.transferToImageBitmap();
      try {
        this.worker.postMessage({ type: "frame", bitmap, time }, [bitmap]);
      } catch (error) {
        bitmap.close();
        throw error;
      }
    } catch {
      this.fail();
    }
  }

  private resizeSnapshot(width: number, height: number): void {
    const snapshot = this.snapshot!;
    if (snapshot.width !== width || snapshot.height !== height) {
      snapshot.width = width;
      snapshot.height = height;
    }
  }

  private show(points: Point[], inferenceMs: number): void {
    const mapped = this.register ? points.map(this.register) : points;
    if (
      mapped.length !== 21 ||
      !mapped.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    ) {
      if (performance.now() - this.lastSeen > 140) this.clear();
      return;
    }
    this.lastSeen = performance.now();
    drawLandmarks(this.canvas, mapped, false);
    this.setStatus("tracked");
    clearTimeout(this.expire);
    // A slow inference should not flash a continuously visible hand off.
    // Permit a result already in flight to redraw after a missed deadline.
    const staleAfterMs = Math.min(1200, Math.max(350, 3 * inferenceMs));
    this.expire = window.setTimeout(() => this.hide(), staleAfterMs);
  }

  clear(): void {
    this.epoch++;
    this.hide();
  }

  private hide(): void {
    clearTimeout(this.expire);
    if (this.status === "tracked") {
      drawLandmarks(this.canvas, [], false);
      this.setStatus("searching");
    }
    this.lastSeen = -Infinity;
  }

  private visibility = () => {
    if (document.hidden) this.clear();
  };
  private viewportChanged = () => this.clear();

  private fail(): void {
    if (this.disposed) return;
    this.clear();
    this.ready = this.busy = false;
    this.worker?.terminate();
    this.worker = undefined;
    this.setStatus("unavailable");
  }

  private setStatus(status: HandTrackingStatus): void {
    if (status === this.status || this.disposed) return;
    this.status = status;
    this.onStatus?.(status);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.expire);
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("resize", this.viewportChanged);
    this.worker?.terminate();
    this.worker = undefined;
    this.snapshot = undefined;
    this.context = undefined;
    this.canvas.remove();
  }
}
