import * as THREE from "three";
import { NativeHandCamera } from "./nativeHandCamera";
import { addCreatureLights, disposeScene } from "./creature";
import { FloorCatch } from "./floorCatch";
import type { FloorOptions, FloorSession, FloorStatus } from "./types";
import { StableFloorTarget } from "./StableFloorTarget";

const floorNormalY = Math.cos((15 * Math.PI) / 180);

/**
 * Accepts fresh WebXR frames only. Matrices are rigid transforms in one XR
 * reference space; yaw relative to the floor is chosen once at placement.
 */
export class NativeFloorPose {
  status: FloorStatus = "scanning";
  placed = false;
  readonly matrix = new THREE.Matrix4();
  facing = 0;
  private anchor: XRAnchor | null = null;
  private readonly anchorOffset = new THREE.Matrix4();
  private generation = 0;
  private pending = false;
  private readonly target = new StableFloorTarget();
  private readonly tapped = new THREE.Matrix4();
  private candidate = new THREE.Matrix4();
  private point = new THREE.Vector3();
  private inverse = new THREE.Matrix4();

  place() {
    this.pending = this.status === "ready";
    if (this.pending) this.tapped.copy(this.matrix);
  }

  reset() {
    this.generation++;
    this.anchor?.delete();
    this.anchor = null;
    this.pending = false;
    this.placed = false;
    this.status = "scanning";
    this.target.reset();
  }

  referenceReset() {
    // A local reference-space reset invalidates a fixed pose. A native anchor
    // can be resolved again against the new origin with the next tracked pose.
    if (this.anchor) this.lost();
    else this.reset();
  }

  lost(): FloorStatus {
    this.pending = false;
    this.target.reset();
    return (this.status = "lost");
  }

  update(
    frame: XRFrame,
    reference: XRReferenceSpace,
    source: XRHitTestSource,
    now: number,
  ): FloorStatus {
    const viewer = frame.getViewerPose(reference);
    if (!viewer || viewer.emulatedPosition) return this.lost();

    if (this.placed) {
      if (this.anchor) {
        if (frame.trackedAnchors && !frame.trackedAnchors.has(this.anchor))
          return this.lost();
        const pose = frame.getPose(this.anchor.anchorSpace, reference);
        if (!pose || pose.emulatedPosition) return this.lost();
        this.matrix
          .fromArray(pose.transform.matrix)
          .multiply(this.anchorOffset);
      }
      return (this.status = "placed");
    }

    const eye = viewer.transform.position;
    let floor: XRHitTestResult | undefined;
    for (const hit of frame.getHitTestResults(source)) {
      const pose = hit.getPose(reference);
      if (!pose || pose.emulatedPosition) continue;
      this.candidate.fromArray(pose.transform.matrix);
      this.point.setFromMatrixPosition(this.candidate);
      const range = Math.hypot(
        eye.x - this.point.x,
        eye.y - this.point.y,
        eye.z - this.point.z,
      );
      // The hit-test pose's +Y axis is the surface normal. The requested
      // plane type and these tests reject walls, ceilings and distant noise.
      if (
        this.candidate.elements[5] >= floorNormalY &&
        eye.y - this.point.y > 0.15 &&
        range <= 6
      ) {
        floor = hit;
        break;
      }
    }
    const target = this.target.observe(floor ? this.point : null, now);
    if (!target) {
      this.pending = false;
      return (this.status = "scanning");
    }
    if (this.target.updated)
      this.matrix.copy(this.candidate).setPosition(target);
    if (!this.pending) return (this.status = "ready");

    this.pending = false;
    this.placed = true;
    // Commit the ring the user actually tapped, even if this frame missed
    // a floor hit or the phone shifted slightly during the tap.
    this.matrix.copy(this.tapped);
    this.point
      .set(eye.x, eye.y, eye.z)
      .applyMatrix4(this.inverse.copy(this.matrix).invert());
    this.facing = Math.atan2(this.point.x, this.point.z);
    const generation = ++this.generation;
    try {
      let request: Promise<XRAnchor> | undefined;
      this.anchorOffset.identity();
      if (this.target.updated && floor?.createAnchor) {
        // Hit anchors live at the raw hit. Keep the visual offset so smoothing
        // cannot cause a jump on the first frame that exposes the anchor.
        if (!this.candidate.equals(this.matrix))
          this.anchorOffset.copy(this.candidate).invert().multiply(this.matrix);
        request = floor.createAnchor();
      } else if (
        frame.createAnchor &&
        typeof XRRigidTransform !== "undefined"
      ) {
        const position = new THREE.Vector3();
        const orientation = new THREE.Quaternion();
        this.matrix.decompose(position, orientation, new THREE.Vector3());
        request = frame.createAnchor(
          new XRRigidTransform(position, orientation),
          reference,
        );
      }
      request
        ?.then((anchor) => {
          if (generation === this.generation) this.anchor = anchor;
          else anchor.delete();
        })
        .catch(() => {
          /* Keep the pose in the tracked local reference space. */
        });
    } catch {
      /* Some implementations expose an unavailable optional extension. */
    }
    return (this.status = "placed");
  }
}

export class NativeFloorAR implements FloorSession {
  private readonly pose = new NativeFloorPose();
  private session: XRSession | null = null;
  private source: XRHitTestSource | null = null;
  private reference: XRReferenceSpace | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private handCamera: NativeHandCamera | null = null;
  private encounter: FloorCatch | null = null;
  private generation = 0;
  private active = false;
  private requesting = false;
  private ending: { session: XRSession; done: Promise<void> } | null = null;
  private disposed = false;
  private reported: FloorStatus | undefined;

  constructor(private readonly options: FloorOptions) {}

  async start(): Promise<void> {
    if (this.session || this.requesting || this.disposed) return;
    if (!window.isSecureContext || !navigator.xr)
      throw new Error(
        "Open the HTTPS link in a browser with surface tracking.",
      );
    this.requesting = true;
    const generation = ++this.generation;
    try {
      // This must be the first async browser call of the user's start gesture.
      const session = await navigator.xr.requestSession("immersive-ar", {
        requiredFeatures: ["local", "hit-test"],
        optionalFeatures: this.options.onHandStatus
          ? ["anchors", "dom-overlay", "camera-access"]
          : ["anchors", "dom-overlay"],
        domOverlay: { root: this.options.overlay },
      });
      if (generation !== this.generation) {
        await session.end();
        throw new DOMException("Surface tracking was cancelled.", "AbortError");
      }
      this.session = session;
      session.addEventListener("end", this.finish, { once: true });
      if (this.options.onHandStatus && !session.domOverlayState) {
        throw new Error(
          "This AR session cannot display finger joints. Use camera tracking to see your hand.",
        );
      }
      const renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
      this.renderer = renderer;
      renderer.xr.enabled = true;
      renderer.xr.setReferenceSpaceType("local");
      renderer.setClearColor(0, 0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.domElement.setAttribute("aria-hidden", "true");
      renderer.domElement.addEventListener(
        "webglcontextlost",
        this.contextLost,
      );
      Object.assign(renderer.domElement.style, {
        display: "block",
        width: "100%",
        height: "100%",
        pointerEvents: "none",
      });
      this.options.host.appendChild(renderer.domElement);
      await renderer.xr.setSession(session);
      if (generation !== this.generation)
        throw new DOMException("Surface tracking ended.", "AbortError");
      const reference = renderer.xr.getReferenceSpace();
      if (!reference)
        throw new Error("The browser could not start positional tracking.");
      this.reference = reference;
      reference.addEventListener("reset", this.referenceReset);
      const viewer = await session.requestReferenceSpace("viewer");
      const source = await session.requestHitTestSource?.({
        space: viewer,
        entityTypes: ["plane"],
      });
      if (!source)
        throw new Error("This device could not start floor detection.");
      if (generation !== this.generation) {
        try {
          source.cancel();
        } catch {
          /* Session already ended. */
        }
        throw new DOMException("Surface tracking ended.", "AbortError");
      }
      this.source = source;
      const scene = new THREE.Scene();
      this.scene = scene;
      addCreatureLights(scene);
      const encounter = new FloorCatch(this.options.onEncounter);
      this.encounter = encounter;
      const anchorRoot = new THREE.Group();
      anchorRoot.matrixAutoUpdate = false;
      anchorRoot.visible = false;
      anchorRoot.add(encounter.root);
      const marker = new THREE.Mesh(
        new THREE.RingGeometry(0.105, 0.116, 64).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: 0xc7ffad,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      marker.matrixAutoUpdate = false;
      marker.visible = false;
      scene.add(anchorRoot, marker);
      const camera = new THREE.PerspectiveCamera();
      const trackedView = new THREE.Camera();
      trackedView.matrixAutoUpdate = false;
      let triedHands = false;
      const startHands = () => {
        if (!this.options.onHandStatus || triedHands) return;
        triedHands = true;
        const canReadCamera =
          typeof XRWebGLBinding !== "undefined" &&
          "getCameraImage" in XRWebGLBinding.prototype &&
          (!session.enabledFeatures ||
            session.enabledFeatures.includes("camera-access"));
        if (canReadCamera) {
          this.handCamera = new NativeHandCamera(
            renderer,
            session,
            this.options.overlay,
            this.options.onHandStatus,
            encounter,
          );
        } else {
          this.options.onHandStatus("camera-unavailable");
        }
      };
      session.addEventListener("select", this.select);
      this.options.overlay.addEventListener(
        "beforexrselect",
        this.beforeSelect,
      );
      this.options.overlay.addEventListener("click", this.overlayClick);
      this.active = true;
      this.report("scanning");
      const draw = (now: number, frame: XRFrame) => {
        const status =
          session.visibilityState === "visible"
            ? this.pose.update(frame, reference, source, now)
            : this.pose.lost();
        marker.visible = status === "ready";
        anchorRoot.visible = status === "placed";
        if (marker.visible) {
          marker.matrix.copy(this.pose.matrix);
          marker.matrixWorldNeedsUpdate = true;
        }
        if (anchorRoot.visible) {
          anchorRoot.matrix.copy(this.pose.matrix);
          anchorRoot.matrixWorldNeedsUpdate = true;
          encounter.root.rotation.y = this.pose.facing;
          const view = frame.getViewerPose(reference)?.views[0];
          if (view) {
            // Three updates the main render camera during render(), after the
            // hand sampling pass. Use the same XRView matrices immediately.
            trackedView.matrix.fromArray(view.transform.matrix);
            trackedView.updateMatrixWorld(true);
            trackedView.projectionMatrix.fromArray(view.projectionMatrix);
            trackedView.projectionMatrixInverse
              .copy(trackedView.projectionMatrix)
              .invert();
            encounter.update(
              trackedView,
              now,
              this.options.overlay.clientWidth,
              this.options.overlay.clientHeight,
            );
            startHands();
            this.handCamera?.update(now, frame, viewer);
          }
        } else {
          if (this.reported === "placed") this.handCamera?.clear();
          if (!this.pose.placed && this.reported === "placed")
            encounter.reset();
          else encounter.pause();
        }
        this.report(status);
        renderer.render(scene, camera);
      };
      renderer.setAnimationLoop((now, frame) => {
        if (!frame || this.session !== session || !this.active) return;
        try {
          draw(now, frame);
        } catch {
          this.fail(
            "Surface tracking stopped. Restart AR and scan the floor again.",
          );
        }
      });
    } catch (error) {
      if (generation === this.generation) await this.stop();
      throw error;
    } finally {
      if (generation === this.generation) this.requesting = false;
    }
  }

  private report(status: FloorStatus) {
    if (this.reported === status) return;
    this.reported = status;
    this.options.onStatus(status);
  }
  private referenceReset = () => {
    this.pose.referenceReset();
    this.handCamera?.clear();
    if (!this.pose.placed) this.encounter?.reset();
    else this.encounter?.pause();
  };
  private contextLost = (event: Event) => {
    event.preventDefault();
    this.fail(
      "The graphics session was interrupted. Restart AR to place Mossprout again.",
    );
  };
  private fail(message: string) {
    const listener = this.options.onError;
    if (listener && this.active) {
      this.active = false;
      listener(message);
    }
    void this.stop().catch(() => {});
  }
  // Native select supplies both actions if a browser omits DOM overlays.
  private select = () => {
    if (!this.pose.placed) this.place();
    else if (!this.session?.domOverlayState) this.reposition();
  };
  private beforeSelect = (event: Event) => event.preventDefault();
  private overlayClick = (event: MouseEvent) => {
    if (
      !(event.target instanceof Element) ||
      event.target.closest(
        "button,a,input,select,details,textarea,[role=button]",
      )
    )
      return;
    this.place();
  };
  place() {
    this.pose.place();
  }
  reposition() {
    this.pose.reset();
    this.handCamera?.clear();
    this.encounter?.reset();
    if (this.active) this.report("scanning");
  }
  restartEncounter() {
    this.encounter?.restart();
  }
  private finish = () => {
    const notify = this.active && !this.disposed;
    this.generation++;
    this.requesting = this.active = false;
    this.reported = undefined;
    this.session?.removeEventListener("end", this.finish);
    this.session?.removeEventListener("select", this.select);
    this.session = null;
    this.options.overlay.removeEventListener(
      "beforexrselect",
      this.beforeSelect,
    );
    this.options.overlay.removeEventListener("click", this.overlayClick);
    this.reference?.removeEventListener("reset", this.referenceReset);
    this.reference = null;
    try {
      this.source?.cancel();
    } catch {
      /* Session ended before cleanup. */
    }
    this.source = null;
    this.pose.reset();
    this.handCamera?.dispose();
    this.handCamera = null;
    this.encounter = null;
    if (this.scene) disposeScene(this.scene);
    this.scene = null;
    const renderer = this.renderer;
    this.renderer = null;
    if (renderer) {
      renderer.setAnimationLoop(null);
      renderer.domElement.removeEventListener(
        "webglcontextlost",
        this.contextLost,
      );
      renderer.domElement.remove();
      // Three releases its XR layer in its own session-end event listener.
      queueMicrotask(() => {
        renderer.dispose();
        renderer.forceContextLoss();
      });
    }
    if (notify) this.options.onEnd();
  };
  stop(): Promise<void> {
    const session = this.session;
    if (!session) {
      this.generation++;
      this.requesting = false;
      return Promise.resolve();
    }
    if (this.ending?.session === session) return this.ending.done;
    this.generation++;
    const done = Promise.resolve()
      .then(() => session.end())
      .finally(() => {
        if (this.session === session) this.finish();
        if (this.ending?.session === session) this.ending = null;
      });
    this.ending = { session, done };
    return done;
  }
  dispose() {
    this.disposed = true;
    void this.stop().catch(() => {});
  }
}
