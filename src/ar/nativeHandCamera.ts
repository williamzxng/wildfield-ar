import * as THREE from "three";
import { HandOverlay } from "./handOverlay";
import type { HandStatus } from "./types";
import type { CatchWorld } from "./catchGesture";

interface CameraImage {
  width: number;
  height: number;
}

interface CameraBinding {
  getCameraImage(camera: CameraImage): WebGLTexture | null;
}

/** Read the passthrough image inside the XR frame that owns its texture. */
export class NativeHandCamera {
  private readonly hands: HandOverlay;
  private readonly cameraTexture = new THREE.ExternalTexture();
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    stencilBuffer: false,
  });
  private readonly camera = new THREE.Camera();
  private readonly material = new THREE.ShaderMaterial({
    uniforms: { cameraImage: { value: null } },
    vertexShader: `
      varying vec2 imageUV;
      void main() {
        // WebGL reads the bottom row first. Sample the top row there so the
        // resulting ImageData is upright in the phone's current orientation.
        imageUV = vec2(uv.x, 1.0 - uv.y);
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      varying vec2 imageUV;
      uniform sampler2D cameraImage;
      void main() { gl_FragColor = vec4(texture2D(cameraImage, imageUV).rgb, 1.0); }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    this.material,
  );
  private readonly scene = new THREE.Scene();
  private readingSince: number | undefined;
  private useAsyncRead = true;
  private lastSyncRead = -Infinity;
  private syncReadInterval = 1000 / 15;
  private closed = false;
  private generation = 0;
  private imageData?: ImageData;
  private pixels = new Uint8Array(0);

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly session: XRSession,
    overlay: HTMLElement,
    private readonly report: (status: HandStatus) => void,
    world?: CatchWorld,
  ) {
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.hands = new HandOverlay(
      overlay,
      report,
      () => this.session.visibilityState === "visible",
      this.session,
      world,
    );
    this.hands.start();
    this.session.addEventListener("visibilitychange", this.visibility);
  }

  private visibility = () => {
    this.clear();
  };

  clear() {
    // Hidden sessions can stop issuing XR frames altogether. Invalidate in-
    // flight results and restart the readback deadline on a visible session.
    this.generation++;
    if (this.readingSince !== undefined) this.readingSince = performance.now();
    this.hands.clear();
  }

  update(now: number, frame: XRFrame, viewer: XRReferenceSpace) {
    if (this.closed || frame.session.visibilityState !== "visible") return;
    this.hands.presentSceneFrame(now);
    try {
      const view = frame.getViewerPose(viewer)?.views[0] as
        | (XRView & { camera?: CameraImage })
        | undefined;
      const image = view?.camera;
      // The session can omit the camera for many seconds (system UI, camera
      // warm-up, or a temporarily unavailable raw image). The detector reports
      // stalled input on its own and resumes on the next usable frame.
      if (!image?.width || !image.height) return;
      if (this.readingSince !== undefined) {
        if (now - this.readingSince < 3500) return;
        this.switchToSyncRead();
      }
      if (!this.useAsyncRead && now - this.lastSyncRead < this.syncReadInterval)
        return;
      if (!this.hands.wantsFrame(now)) return;
      // The Three XR manager only updates its cache on frames with a local
      // world pose. Read this viewer-space frame directly from the XR binding.
      const binding = this.renderer.xr.getBinding() as unknown as CameraBinding;
      const nativeTexture = binding.getCameraImage(image);
      if (!nativeTexture) return;
      const ratio = Math.min(1, 512 / Math.max(image.width, image.height));
      const width = Math.max(1, Math.round(image.width * ratio));
      const height = Math.max(1, Math.round(image.height * ratio));
      if (
        !this.imageData ||
        this.imageData.width !== width ||
        this.imageData.height !== height
      ) {
        this.imageData = new ImageData(width, height);
        this.pixels = new Uint8Array(this.imageData.data.buffer);
        this.target.setSize(width, height);
      }
      const imageData = this.imageData;
      const renderer = this.renderer;
      const previousTarget = renderer.getRenderTarget();
      const immersive = renderer.xr.enabled;
      const generation = this.generation;
      try {
        renderer.xr.enabled = false;
        renderer.setRenderTarget(this.target);
        this.cameraTexture.sourceTexture = nativeTexture;
        this.material.uniforms.cameraImage.value = this.cameraTexture;
        renderer.render(this.scene, this.camera);
        if (!this.useAsyncRead) {
          // On some WebGL drivers a PBO fence can remain pending despite new
          // camera textures. Use a bounded-rate synchronous read for this session.
          this.lastSyncRead = now;
          const readStarted = performance.now();
          const gl = renderer.getContext() as WebGL2RenderingContext;
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          renderer.readRenderTargetPixels(
            this.target,
            0,
            0,
            width,
            height,
            this.pixels,
          );
          this.syncReadInterval = Math.max(
            1000 / 15 - 2,
            Math.min(250, (performance.now() - readStarted) * 4),
          );
          this.hands.submit(imageData, now);
          return;
        }
        this.readingSince = now;
        // Issue the GPU copy while the camera image is valid. Only the small
        // owned output buffer is consumed asynchronously outside this XR frame.
        void renderer
          .readRenderTargetPixelsAsync(
            this.target,
            0,
            0,
            width,
            height,
            this.pixels,
          )
          .then(() => {
            if (this.closed || generation !== this.generation) return;
            this.hands.submit(imageData, now);
          })
          .catch(() => {
            if (!this.closed && this.useAsyncRead) this.switchToSyncRead();
          })
          .finally(() => {
            this.readingSince = undefined;
          });
      } finally {
        this.material.uniforms.cameraImage.value = null;
        this.cameraTexture.sourceTexture = null;
        renderer.setRenderTarget(previousTarget);
        renderer.xr.enabled = immersive;
      }
    } catch {
      this.unavailable();
    }
  }

  private switchToSyncRead() {
    this.useAsyncRead = false;
    this.readingSince = undefined;
    this.generation++;
    // An old async read may still resolve and write its original pixel buffer.
    // Leave it its own storage rather than allowing it to overwrite a fresh frame.
    this.imageData = undefined;
  }

  private unavailable() {
    if (this.closed) return;
    this.dispose();
    this.report("camera-unavailable");
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.session.removeEventListener("visibilitychange", this.visibility);
    this.hands.dispose();
    this.target.dispose();
    this.quad.geometry.dispose();
    this.material.dispose();
  }
}
