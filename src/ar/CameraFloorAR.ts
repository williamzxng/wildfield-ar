import * as THREE from "three";
import { addCreatureLights, disposeScene } from "./creature";
import { FloorCatch } from "./floorCatch";
import { observedFloor, type WorldHit, type WorldPoint } from "./observedFloor";
import { StableFloorTarget } from "./StableFloorTarget";
import { HandOverlay } from "./handOverlay";
import type { FloorOptions, FloorSession, FloorStatus } from "./types";

interface Reality {
  position: THREE.Vector3Like;
  rotation: THREE.QuaternionLike;
  intrinsics: ArrayLike<number>;
  trackingStatus: string;
  worldPoints?: WorldPoint[];
}

interface Pipeline {
  name: string;
  onStart?(args: {
    canvas: HTMLCanvasElement;
    GLctx: WebGL2RenderingContext;
    isWebgl2: boolean;
  }): void;
  onUpdate?(args: { processCpuResult: { reality?: Reality } }): void;
  onRender?(): void;
  onPaused?(): void;
  onCanvasSizeChange?(): void;
  onCameraStatusChange?(args: { status: string }): void;
  onException?(error: unknown): void;
  onDetach?(): void;
}

interface Engine {
  loadChunk(name: string): Promise<unknown>;
  GlTextureRenderer: { pipelineModule(): Pipeline };
  XrController: {
    configure(options: {
      disableWorldTracking: boolean;
      enableWorldPoints: boolean;
      scale: string;
    }): void;
    pipelineModule(): Pipeline;
    updateCameraProjectionMatrix(config: {
      cam: {
        pixelRectWidth: number;
        pixelRectHeight: number;
        nearClipPlane: number;
        farClipPlane: number;
      };
      origin?: THREE.Vector3Like;
      facing?: THREE.QuaternionLike;
    }): void;
    hitTest(x: number, y: number, types?: string[]): WorldHit[];
  };
  XrConfig: { device(): { MOBILE: string }; camera(): { BACK: string } };
  addCameraPipelineModules(modules: Pipeline[]): void;
  removeCameraPipelineModules(names: string[]): void;
  run(config: {
    canvas: HTMLCanvasElement;
    allowedDevices: string;
    cameraConfig: { direction: string };
    webgl2: boolean;
  }): Promise<void> | void;
  stop(): void;
}

const globals = window as Window & {
  XR8?: Engine;
  DeviceMotionEvent?: { requestPermission?(): Promise<string> };
  DeviceOrientationEvent?: { requestPermission?(): Promise<string> };
};
let loading: Promise<Engine> | undefined;

function loadEngine(): Promise<Engine> {
  if (!loading) {
    loading = new Promise<Engine>((resolve, reject) => {
      if (globals.XR8) {
        resolve(globals.XR8);
        return;
      }
      const script = document.createElement("script");
      const cleanup = () => {
        clearTimeout(timeout);
        window.removeEventListener("xrloaded", loaded);
        script.onerror = null;
      };
      const loaded = () => {
        if (!globals.XR8) return;
        cleanup();
        resolve(globals.XR8);
      };
      const failed = () => {
        cleanup();
        script.remove();
        reject(
          new Error(
            "The camera tracking engine could not load. Check your connection and try again.",
          ),
        );
      };
      const timeout = window.setTimeout(failed, 60000);
      window.addEventListener("xrloaded", loaded);
      script.async = true;
      script.src = "/ar-engine/xr.js";
      script.onerror = failed;
      document.head.append(script);
    })
      .then(async (engine) => {
        await engine.loadChunk("slam");
        return engine;
      })
      .catch((error) => {
        loading = undefined;
        throw error;
      });
  }
  return loading;
}

function cameraError(reason: unknown): Error {
  if (reason instanceof DOMException) return reason;
  const details =
    reason instanceof Error ? reason.message : String(reason ?? "");
  if (/denied|notallowed|permission/i.test(details))
    return new Error(
      "Allow camera and motion access in your browser’s site settings, then try again.",
    );
  return new Error(
    "Camera tracking could not run. Open this link in your phone’s browser and check camera and motion access.",
  );
}

export class CameraFloorAR implements FloorSession {
  private engine?: Engine;
  private canvas = document.createElement("canvas");
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera();
  private renderer?: THREE.WebGLRenderer;
  private hands?: HandOverlay;
  private encounter?: FloorCatch;
  private reticle?: THREE.Mesh;
  private modules: Pipeline[] = [];
  private resize?: ResizeObserver;
  private rejectStart?: (cause: unknown) => void;
  private closed = false;
  private started = false;
  private placed = false;
  private status?: FloorStatus;
  private floor = new StableFloorTarget();

  constructor(private options: FloorOptions) {}

  async start(): Promise<void> {
    if (this.closed) throw new DOMException("Session ended", "AbortError");
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error(
        "Your browser does not provide camera access. Open this HTTPS link in your phone’s browser.",
      );
    // iOS requires the permission requests inside the initial user gesture.
    const motion = globals.DeviceMotionEvent?.requestPermission?.();
    const orientation = globals.DeviceOrientationEvent?.requestPermission?.();
    const [engine, ...permissions] = await Promise.all([
      loadEngine(),
      motion,
      orientation,
    ] as const);
    if (this.closed) throw new DOMException("Session ended", "AbortError");
    if (permissions.includes("denied"))
      throw cameraError("Motion permission denied");
    this.engine = engine;
    this.canvas.style.cssText = "display:block;width:100%;height:100%;";
    this.canvas.setAttribute("aria-label", "Tracked floor camera");
    this.options.host.append(this.canvas);
    this.resizeCanvas();
    this.resize = new ResizeObserver(() => this.resizeCanvas());
    this.resize.observe(this.options.host);
    engine.XrController.configure({
      disableWorldTracking: false,
      enableWorldPoints: true,
      scale: "absolute",
    });

    await new Promise<void>((resolve, reject) => {
      this.rejectStart = reject;
      const module: Pipeline = {
        name: "wildfield-floor",
        onStart: ({ canvas, GLctx, isWebgl2 }) => {
          if (this.closed) return;
          try {
            if (!isWebgl2)
              throw new Error(
                "This browser needs WebGL 2 to render the creature.",
              );
            this.renderer = new THREE.WebGLRenderer({ canvas, context: GLctx });
            this.renderer.autoClear = false;
            this.encounter = new FloorCatch(this.options.onEncounter);
            const ring = new THREE.RingGeometry(0.092, 0.101, 56);
            ring.rotateX(-Math.PI / 2);
            this.reticle = new THREE.Mesh(
              ring,
              new THREE.MeshBasicMaterial({
                color: 0xffffff,
                side: THREE.DoubleSide,
              }),
            );
            this.reticle.visible = false;
            this.scene.add(this.encounter.root, this.reticle);
            addCreatureLights(this.scene);
            this.updateProjection(true);
            this.started = true;
            this.rejectStart = undefined;
            this.setStatus("scanning");
            resolve();
          } catch (error) {
            this.fail(error);
          }
        },
        onCanvasSizeChange: () => this.updateProjection(false),
        onUpdate: ({ processCpuResult }) =>
          this.update(processCpuResult.reality),
        onRender: () => {
          const renderer = this.renderer;
          if (!renderer || this.closed) return;
          // GlTextureRenderer ran first. The canvas contains the same upright
          // camera crop the user sees, before our model and reticle are drawn.
          const now = performance.now();
          if (this.status === "placed") this.hands?.presentSceneFrame(now);
          if (this.status === "placed" && this.hands?.wantsFrame(now))
            this.hands.submit(this.canvas, now);
          if (!(this.encounter?.root.visible || this.reticle?.visible)) return;
          renderer.resetState();
          renderer.clearDepth();
          renderer.render(this.scene, this.camera);
          renderer.resetState();
        },
        onPaused: () => {
          this.hands?.clear();
          this.encounter?.pause();
          if (this.placed) this.setStatus("lost");
        },
        onException: (cause) => this.fail(cameraError(cause)),
        onCameraStatusChange: ({ status }) => {
          if (status === "failed")
            this.fail(cameraError("Camera permission or camera unavailable"));
        },
        onDetach: () => {
          if (this.closed) return;
          if (this.started) this.options.onEnd();
          else this.rejectStart?.(cameraError("Stopped before start"));
        },
      };
      this.modules = [
        engine.GlTextureRenderer.pipelineModule(),
        engine.XrController.pipelineModule(),
        module,
      ];
      engine.addCameraPipelineModules(this.modules);
      Promise.resolve(
        engine.run({
          canvas: this.canvas,
          webgl2: true,
          allowedDevices: engine.XrConfig.device().MOBILE,
          cameraConfig: { direction: engine.XrConfig.camera().BACK },
        }),
      ).catch((cause) => this.fail(cameraError(cause)));
    });
  }

  private fail(error: Error | unknown): void {
    if (this.closed) return;
    if (this.rejectStart) {
      this.rejectStart(error);
      this.rejectStart = undefined;
    } else if (this.started) {
      this.options.onError?.(
        error instanceof Error ? error.message : cameraError(error).message,
      );
    }
  }

  private resizeCanvas(): void {
    const bounds = this.options.host.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    if (width !== this.canvas.width || height !== this.canvas.height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.updateProjection(false);
    }
  }

  private updateProjection(first: boolean): void {
    if (!this.renderer || this.closed) return;
    const { width, height } = this.canvas;
    this.renderer.setSize(width, height, false);
    this.engine?.XrController.updateCameraProjectionMatrix({
      cam: {
        pixelRectWidth: width,
        pixelRectHeight: height,
        nearClipPlane: 0.02,
        farClipPlane: 50,
      },
      ...(first && {
        origin: { x: 0, y: 1.5, z: 0 },
        facing: { x: 0, y: 0, z: 0, w: 1 },
      }),
    });
  }

  private update(reality?: Reality): void {
    if (this.closed || !this.encounter || !this.reticle || !this.engine) return;
    if (
      !reality ||
      reality.trackingStatus !== "NORMAL" ||
      reality.intrinsics?.length !== 16
    ) {
      this.floor.reset();
      this.reticle.visible = false;
      if (this.status === "placed") this.hands?.clear();
      this.encounter.pause();
      this.setStatus(this.placed ? "lost" : "scanning");
      return;
    }
    this.camera.position.copy(reality.position);
    this.camera.quaternion.copy(reality.rotation);
    this.camera.projectionMatrix.fromArray(reality.intrinsics);
    this.camera.projectionMatrixInverse
      .copy(this.camera.projectionMatrix)
      .invert();
    this.camera.updateMatrixWorld(true);
    const now = performance.now();
    if (this.placed) {
      this.encounter.update(
        this.camera,
        now,
        this.options.overlay.clientWidth,
        this.options.overlay.clientHeight,
      );
      this.setStatus("placed");
      return;
    }
    const direction = new THREE.Vector3(0, 0, 0.5)
      .unproject(this.camera)
      .sub(this.camera.position)
      .normalize();
    const hit = observedFloor(
      this.camera.position,
      direction,
      this.engine.XrController.hitTest(0.5, 0.5),
      reality.worldPoints ?? [],
    );
    const target = this.floor.observe(hit, now);
    if (!target) {
      this.reticle.visible = false;
      this.setStatus("scanning");
      return;
    }
    this.reticle.position.copy(target);
    this.reticle.position.y += 0.005;
    this.reticle.visible = true;
    this.setStatus("ready");
  }

  private setStatus(next: FloorStatus): void {
    if (this.status === next || this.closed) return;
    this.status = next;
    this.options.onStatus(next);
  }

  place(): void {
    const target = this.floor.targetAt(performance.now());
    if (
      this.closed ||
      this.status !== "ready" ||
      !target ||
      !this.encounter ||
      !this.reticle
    )
      return;
    this.encounter.root.position.copy(target);
    const toward = this.camera.position.clone().sub(target);
    this.encounter.root.rotation.y = Math.atan2(toward.x, toward.z);
    this.placed = true;
    this.encounter.update(
      this.camera,
      performance.now(),
      this.options.overlay.clientWidth,
      this.options.overlay.clientHeight,
    );
    if (!this.hands && this.options.onHandStatus) {
      this.hands = new HandOverlay(
        this.options.overlay,
        this.options.onHandStatus,
        undefined,
        undefined,
        this.encounter,
      );
      this.hands.start();
    }
    this.reticle.visible = false;
    this.floor.reset();
    this.setStatus("placed");
  }

  reposition(): void {
    if (this.closed || !this.encounter || !this.reticle) return;
    this.placed = this.reticle.visible = false;
    this.hands?.clear();
    this.encounter.reset();
    this.floor.reset();
    this.setStatus("scanning");
  }
  restartEncounter() {
    this.encounter?.restart();
  }

  async stop(): Promise<void> {
    this.dispose();
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.hands?.dispose();
    this.hands = undefined;
    this.rejectStart?.(new DOMException("Session ended", "AbortError"));
    this.resize?.disconnect();
    try {
      if (this.engine && this.modules.length) {
        try {
          this.engine.stop();
        } finally {
          this.engine.removeCameraPipelineModules(
            this.modules.map(({ name }) => name),
          );
        }
      }
    } finally {
      disposeScene(this.scene);
      this.renderer?.dispose();
      this.canvas.remove();
    }
  }
}
