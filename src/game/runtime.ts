import * as THREE from "three";
import { SVGRenderer } from "three/addons/renderers/SVGRenderer.js";
import { createMonster, createBall } from "./models";
import { clamp, Encounter, launchToward, readGesture } from "./encounter";
import type {
  BallKind,
  ForceResult,
  Phase,
  Sample,
  ThrowStyle,
  Vec3,
} from "./encounter";
import { FieldAudio, FieldEffects, contactShadow, groundMark } from "./effects";
import { SurfacePlacement } from "./xr";

export type { BallKind, ThrowStyle, Phase } from "./encounter";
export interface GameSnapshot {
  phase: Phase;
  kind: BallKind;
  style: ThrowStyle | null;
  speed: number;
  position: number[];
  velocity: number[];
  collision: "none" | "ground" | "creature";
  probability: number | null;
  shake: number;
  fps: number;
  xr: boolean;
}
type Options = {
  armed: boolean;
  sound: boolean;
  preview: boolean;
  scale: number;
  offsetX: number;
  offsetY: number;
  force: ForceResult;
  sensitivity: number;
};

function disposeTree(root: THREE.Object3D) {
  const disposed = new Set<
    THREE.BufferGeometry | THREE.Material | THREE.Texture
  >();
  function dispose(
    resource: THREE.BufferGeometry | THREE.Material | THREE.Texture,
  ) {
    if (!disposed.has(resource)) {
      resource.dispose();
      disposed.add(resource);
    }
  }
  root.traverse((obj) => {
    const drawable = obj as THREE.Mesh;
    if (drawable.geometry) dispose(drawable.geometry);
    if (!drawable.material) return;
    const materials = Array.isArray(drawable.material)
      ? drawable.material
      : [drawable.material];
    for (const m of materials) {
      for (const v of Object.values(m))
        if (v instanceof THREE.Texture) dispose(v);
      dispose(m);
    }
  });
}

// Reduce parametric surfaces for the software renderer when WebGL2 is unavailable.
// Keep vertex colors and all articulated components, so the same 3D animations still run.
function softwareDetail(group: THREE.Object3D) {
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const source = obj.geometry;
    let cols: number, rows: number;
    if (source instanceof THREE.SphereGeometry) {
      cols = source.parameters.widthSegments;
      rows = source.parameters.heightSegments;
    } else if (source.getAttribute("position").count === 625) {
      cols = 24;
      rows = 24;
    } else return;
    const indices: number[] = [];
    const xStep = cols > 30 ? 4 : 3,
      yStep = 3,
      stride = cols + 1;
    for (let y = 0; y < rows; y += yStep)
      for (let x = 0; x < cols; x += xStep) {
        const right = Math.min(x + xStep, cols),
          next = Math.min(y + yStep, rows);
        const a = y * stride + x,
          b = y * stride + right,
          c = next * stride + x,
          d = next * stride + right;
        if (source instanceof THREE.SphereGeometry)
          indices.push(b, a, d, a, c, d);
        else indices.push(a, c, b, b, c, d);
      }
    source.setIndex(indices);
  });
}

export class GameRuntime {
  private game = new Encounter();
  private renderer: THREE.WebGLRenderer | null = null;
  private software: SVGRenderer | null = null;
  private surface: SurfacePlacement | null = null;
  private scene = new THREE.Scene();
  private stage = new THREE.Group();
  private camera = new THREE.PerspectiveCamera(34, 1, 0.04, 80);
  private monster = createMonster();
  private balls = new Map<BallKind, THREE.Group>();
  private effects = new FieldEffects();
  private shadow = contactShadow();
  private ballShadow = this.shadow.clone();
  private illuminatedMaterials: Array<{
    material: THREE.MeshStandardMaterial;
    emissive: THREE.Color;
    intensity: number;
  }> = [];
  private absorptionLight = new THREE.Color("#ffe2a0");
  private lastGlow = 0;
  private audio = new FieldAudio();
  private opts: Options = {
    armed: false,
    sound: true,
    preview: false,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    force: "auto",
    sensitivity: 1,
  };
  private samples: Sample[] = [];
  private activePointer: number | null = null;
  private currentFloorShift = new THREE.Vector2();
  private targetFloorShift = new THREE.Vector2();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly projectionRay = new THREE.Raycaster();
  private readonly screenPoint = new THREE.Vector2();
  private readonly inverseStage = new THREE.Matrix4();
  private readonly gripPoint = new THREE.Vector3();
  private observer: ResizeObserver;
  private last = 0;
  private clock = 0;
  private fps = 60;
  private lastSent = 0;
  private raf = 0;
  private lost = false;
  private disposed = false;
  private get ball() {
    return this.balls.get(this.game.kind)!;
  }
  private point = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private ray = new THREE.Ray();
  private host: HTMLElement;
  private notify: (s: GameSnapshot) => void;

  constructor(host: HTMLElement, onSnapshot: (s: GameSnapshot) => void) {
    this.host = host;
    this.notify = onSnapshot;
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
        premultipliedAlpha: true,
      });
      this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.8));
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1;
      this.surface = new SurfacePlacement(
        this.renderer,
        this.stage,
        this.scene,
      );
      this.renderer.domElement.addEventListener(
        "webglcontextlost",
        this.contextLost,
      );
      this.renderer.domElement.addEventListener(
        "webglcontextrestored",
        this.contextRestored,
      );
    } catch {
      this.software = new SVGRenderer();
      this.software.setPrecision(2);
      this.effects.useSoftwareParticles();
      softwareDetail(this.monster);
      this.shadow.material.map?.dispose();
      this.shadow.material.map = null;
      this.shadow.geometry.dispose();
      const circle = new THREE.CircleGeometry(0.53, 32);
      this.shadow.geometry = circle as unknown as THREE.PlaneGeometry;
      this.shadow.scale.y = 0.54;
      this.shadow.material.color.set(0x162914);
      this.shadow.material.opacity = 0.27;
    }
    const element = (this.renderer ?? this.software)!.domElement;
    Object.assign(element.style, {
      display: "block",
      width: "100%",
      height: "100%",
      pointerEvents: "none",
    });
    element.setAttribute("aria-label", "Animated 3D Mossprout encounter");
    host.appendChild(element);
    host.style.touchAction = "none";
    this.scene.add(this.stage);
    this.ballShadow.geometry = this.shadow.geometry;
    this.ballShadow.material = this.shadow.material.clone();
    this.ballShadow.visible = false;
    this.stage.add(
      this.shadow,
      this.ballShadow,
      groundMark(),
      this.monster,
      this.effects.group,
    );
    const paints = new Set<THREE.MeshStandardMaterial>();
    this.monster.traverse((part) => {
      if (
        part instanceof THREE.Mesh &&
        part.material instanceof THREE.MeshStandardMaterial
      )
        paints.add(part.material);
    });
    this.illuminatedMaterials = [...paints].map((material) => ({
      material,
      emissive: material.emissive.clone(),
      intensity: material.emissiveIntensity,
    }));
    this.monster.rotation.y = -0.12;
    this.ensureBall("standard");
    const hemi = new THREE.HemisphereLight(0xfff5d6, 0x91a880, 0.96);
    const key = new THREE.DirectionalLight(0xffedc6, 2.0);
    key.position.set(-3.4, 5.2, 3.7);
    const rim = new THREE.DirectionalLight(0xf9f4bd, 1.75);
    rim.position.set(-1.2, 2.7, -3.4);
    const fill = new THREE.DirectionalLight(0xd2eee9, 0.45);
    fill.position.set(3.4, 1.6, 2);
    this.scene.add(hemi, key, rim, fill);
    this.frameCamera();
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(host);
    this.resize();
    host.addEventListener("pointerdown", this.pointerDown);
    host.addEventListener("pointermove", this.pointerMove);
    host.addEventListener("pointerup", this.pointerUp);
    host.addEventListener("pointercancel", this.pointerCancel);
    host.addEventListener("lostpointercapture", this.pointerCancel);
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("pointerdown", this.unlockAudio, { passive: true });
    if (this.renderer) this.renderer.setAnimationLoop(this.frame);
    else this.raf = requestAnimationFrame(this.softwareFrame);
    this.publish();
  }
  private ensureBall(kind: BallKind) {
    if (this.balls.has(kind)) return;
    const ball = createBall(kind);
    if (this.software) softwareDetail(ball);
    ball.scale.setScalar(0.16 / 0.3);
    ball.visible = false;
    this.stage.add(ball);
    this.balls.set(kind, ball);
  }
  private applyPlacement() {
    if (this.surface?.active) return;
    this.stage.position.set(
      this.opts.offsetX + this.currentFloorShift.x,
      this.opts.offsetY + this.currentFloorShift.y,
      0,
    );
    this.stage.rotation.set(0, 0, 0);
    this.stage.scale.setScalar(this.opts.scale);
    this.stage.updateMatrixWorld(true);
  }
  private frameCamera() {
    this.camera.position.set(0, 2.23, 5.66);
    this.camera.lookAt(0, 0.73, 0);
    this.camera.updateMatrixWorld(true);
  }
  private resize = () => {
    if (this.renderer?.xr.isPresenting) return;
    const { width, height } = this.host.getBoundingClientRect();
    if (width < 1 || height < 1) return;
    this.camera.aspect = width / height;
    this.camera.fov = THREE.MathUtils.radToDeg(
      2 *
        Math.atan(
          Math.tan((17 * Math.PI) / 180) *
            Math.max(1, 0.77 / this.camera.aspect),
        ),
    );
    this.camera.updateProjectionMatrix();
    if (this.renderer) this.renderer.setSize(width, height, false);
    else this.software?.setSize(width, height);
  };
  configure(options: Partial<Options>) {
    Object.assign(this.opts, options);
    if (options.armed === false) this.cancel();
    this.game.force = this.opts.force;
    this.audio.enabled = this.opts.sound;
    this.applyPlacement();
  }
  floorSample() {
    this.stage.getWorldPosition(this.point).project(this.viewingCamera());
    return { x: (1 + this.point.x) * 0.5, y: (1 - this.point.y) * 0.5 };
  }
  setFloorSample(x: number, y: number) {
    if (this.surface?.active || !Number.isFinite(x) || !Number.isFinite(y))
      return;
    this.projectionRay.setFromCamera(
      this.screenPoint.set(x * 2 - 1, 1 - y * 2),
      this.camera,
    );
    const hit = this.projectionRay.ray.intersectPlane(
      this.floorPlane,
      this.point,
    );
    if (!hit) return;
    this.targetFloorShift.set(
      hit.x - this.opts.offsetX,
      hit.y - this.opts.offsetY,
    );
    if (this.game.phase === "ready") {
      this.currentFloorShift.copy(this.targetFloorShift);
      this.applyPlacement();
    }
  }
  clearFloorSample() {
    this.currentFloorShift.set(0, 0);
    this.targetFloorShift.set(0, 0);
    this.applyPlacement();
  }
  select(kind: BallKind) {
    if (this.game.phase !== "ready" && this.game.phase !== "held") return;
    this.ball.visible = false;
    this.ensureBall(kind);
    this.game.kind = kind;
    this.publish();
  }
  private viewingCamera() {
    return this.renderer?.xr.isPresenting
      ? (this.renderer.xr.getCamera().cameras[0] ?? this.camera)
      : this.camera;
  }
  private localRay(x: number, y: number) {
    const camera = this.viewingCamera();
    camera.getWorldPosition(this.ray.origin);
    this.point.set(2 * x - 1, 1 - 2 * y, 0.5).unproject(camera);
    this.stage.worldToLocal(this.ray.origin);
    this.stage.worldToLocal(this.point);
    this.ray.direction.copy(this.point).sub(this.ray.origin).normalize();
    return this.ray;
  }
  private handPoint(x: number, y: number) {
    const ray = this.localRay(x, y);
    // A calibrated camera-relative plane approximates hand depth from monocular video.
    // Intersecting the ray preserves the on-screen fingertip position as the hand moves.
    const camera = this.viewingCamera();
    camera.getWorldDirection(this.dir);
    this.dir.transformDirection(
      this.inverseStage.copy(this.stage.matrixWorld).invert(),
    );
    const distance = this.surface?.active ? 1.45 : 2.5 / this.opts.scale;
    let t = distance / Math.max(0.3, this.dir.dot(ray.direction));
    // Looking steeply down can intersect the floor before the holding plane.
    // Slide along the same ray so the ball remains under the visible fingertip.
    if (ray.direction.y < 0 && ray.origin.y > 0.17)
      t = Math.min(t, (0.17 - ray.origin.y) / ray.direction.y);
    return ray.at(t, this.gripPoint);
  }
  private aim(x: number, y: number, vx = 0, vy = -1) {
    const ray = this.localRay(x, y);
    const t =
      Math.abs(ray.direction.z) > 0.035 ? -ray.origin.z / ray.direction.z : -1;
    // At extreme viewing angles, aim at a vertical plane through the target facing the camera.
    const horizontal = new THREE.Vector3(ray.origin.x, 0, ray.origin.z);
    const range = horizontal.length();
    let p: THREE.Vector3;
    if (this.surface?.active && range > 0.1) {
      horizontal.normalize();
      const denominator = horizontal.dot(ray.direction);
      const depth = denominator < -0.02 ? -range / denominator : 12;
      p = ray.at(depth, new THREE.Vector3());
    } else p = ray.at(t > 0 ? t : 6, new THREE.Vector3());
    // A small aim assist around the torso keeps short upward flicks playable.
    // The projected target and release direction still allow genuine high, low, and wide misses.
    p.x = clamp(p.x * 0.77 + clamp(vx, -3, 3) * 0.085, -5, 5);
    p.y = clamp(
      0.83 + (p.y - 0.83) * 0.48 + clamp(-vy - 1, -2, 3) * 0.045,
      -1,
      3.2,
    );
    return p;
  }
  grab(x: number, y: number, t = performance.now(), angle?: number) {
    if (this.activePointer !== null) return;
    this.beginGrip(x, y, t, angle);
  }
  private beginGrip(x: number, y: number, t: number, angle?: number) {
    if (!this.opts.armed) return;
    if (this.game.phase !== "ready") return;
    if (this.surface?.active && !this.surface.placed) return;
    this.audio.unlock();
    this.samples = [{ x, y, t, angle }];
    this.game.hold(this.handPoint(x, y));
    this.ball.rotation.set(0, 0, 0);
    this.audio.play("held");
    this.publish();
  }
  move(x: number, y: number, t = performance.now(), angle?: number) {
    if (this.activePointer !== null) return;
    this.moveGrip(x, y, t, angle);
  }
  private moveGrip(x: number, y: number, t: number, angle?: number) {
    if (this.game.phase !== "held") return;
    this.record({ x, y, t, angle });
    this.game.hold(this.handPoint(x, y));
  }
  private record(p: Sample) {
    const previous = this.samples.at(-1);
    if (previous && p.t < previous.t) return;
    if (previous?.t === p.t) this.samples[this.samples.length - 1] = p;
    else this.samples.push(p);
    this.samples = this.samples.filter((s) => p.t - s.t <= 360).slice(-48);
  }
  release(x: number, y: number, t = performance.now(), angle?: number) {
    if (this.activePointer !== null) return;
    this.releaseGrip(x, y, t, angle);
  }
  private releaseGrip(x: number, y: number, t: number, angle?: number) {
    if (this.game.phase !== "held") return;
    this.moveGrip(x, y, t, angle);
    const motion = readGesture(this.samples, this.opts.sensitivity);
    if (!motion) {
      this.cancel();
      return;
    }
    const target = this.aim(x, y, motion.vx, motion.vy);
    this.game.throw(
      launchToward(
        this.game.position,
        target,
        motion.style,
        motion.spin,
        motion.speed,
      ),
    );
    this.audio.play("thrown");
    this.samples = [];
    this.publish();
  }
  cancel() {
    if (this.game.phase === "held") this.reset();
  }
  cancelHand() {
    if (this.activePointer === null) this.cancel();
  }
  simulate(style: ThrowStyle = "normal") {
    if (this.game.phase !== "ready" && this.game.phase !== "held") return;
    if (this.surface?.active && !this.surface.placed) return;
    this.audio.unlock();
    this.game.hold(this.handPoint(0.5, 0.8));
    this.game.throw(
      launchToward(
        this.game.position,
        { x: 0, y: 0.84, z: 0 },
        style,
        style === "curve" ? 9 : 2,
      ),
    );
    this.audio.play("thrown");
    this.samples = [];
    this.publish();
  }
  reset() {
    this.samples = [];
    this.game.reset();
    this.activePointer = null;
    this.setMonsterGlow(0);
    this.ball.rotation.set(0, 0, 0);
    this.publish();
  }
  private pointerCoords(e: PointerEvent) {
    const r = this.host.getBoundingClientRect();
    return [
      clamp((e.clientX - r.left) / r.width, -0.2, 1.2),
      clamp((e.clientY - r.top) / r.height, -0.2, 1.2),
    ] as const;
  }
  private pointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || this.activePointer !== null) return;
    if (this.surface?.active && !this.surface.placed) {
      this.surface.requestPlacement();
      return;
    }
    if (!this.opts.armed || this.game.phase !== "ready") return;
    e.preventDefault();
    this.host.setPointerCapture(e.pointerId);
    this.activePointer = e.pointerId;
    this.beginGrip(...this.pointerCoords(e), e.timeStamp);
  };
  private pointerMove = (e: PointerEvent) => {
    if (this.activePointer !== e.pointerId) return;
    const events = e.getCoalescedEvents?.();
    for (const sample of events?.length ? events : [e])
      this.moveGrip(...this.pointerCoords(sample), sample.timeStamp);
  };
  private pointerUp = (e: PointerEvent) => {
    if (this.activePointer !== e.pointerId) return;
    this.activePointer = null;
    this.releaseGrip(...this.pointerCoords(e), e.timeStamp);
  };
  private pointerCancel = (e: PointerEvent) => {
    if (this.activePointer !== e.pointerId) return;
    this.activePointer = null;
    this.cancel();
  };
  private unlockAudio = () => this.audio.unlock();
  private visibility = () => {
    this.last = 0;
    if (document.hidden) this.cancel();
  };
  private contextLost = (event: Event) => {
    event.preventDefault();
    this.lost = true;
    this.cancel();
  };
  private contextRestored = () => {
    this.lost = false;
    this.last = 0;
    this.resize();
  };
  private softwareFrame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.softwareFrame);
    if (now - this.last >= 90) this.frame(now);
  };
  private frame = (now: number, frame?: XRFrame) => {
    if (this.disposed || this.lost || document.hidden) return;
    if (frame) this.surface?.update(frame, now);
    const raw = this.last ? Math.max(0, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    const dt = Math.min(0.15, raw);
    this.clock += dt;
    if (
      !this.surface?.active &&
      !this.currentFloorShift.equals(this.targetFloorShift)
    ) {
      this.currentFloorShift.lerp(this.targetFloorShift, 1 - Math.exp(-dt * 8));
      if (
        this.currentFloorShift.distanceToSquared(this.targetFloorShift) < 1e-8
      )
        this.currentFloorShift.copy(this.targetFloorShift);
      this.applyPlacement();
      const sample = this.samples.at(-1);
      if (this.game.phase === "held" && sample)
        this.game.hold(this.handPoint(sample.x, sample.y));
    }
    if (raw > 0.001) this.fps += (Math.min(144, 1 / raw) - this.fps) * 0.05;
    const phase = this.game.phase,
      shake = this.game.shake;
    // Small substeps keep collision, gravity, and landing stable across browser frame rates.
    const steps = Math.max(1, Math.ceil(dt * 100));
    for (let i = 0; i < steps; i++) this.game.step(dt / steps);
    const changed = phase !== this.game.phase || shake !== this.game.shake;
    if (changed) this.audio.play(this.game.phase);
    this.animate(dt);
    if (this.renderer) this.renderer.render(this.scene, this.camera);
    else if (this.software) {
      this.software.render(this.scene, this.camera);
      this.software.domElement.style.backgroundColor = "transparent";
    }
    if (changed || now - this.lastSent > 280) {
      this.lastSent = now;
      this.publish();
    }
  };
  private setMonsterGlow(amount: number) {
    if (amount === this.lastGlow) return;
    this.lastGlow = amount;
    for (const { material, emissive, intensity } of this.illuminatedMaterials) {
      material.emissive.copy(emissive).lerp(this.absorptionLight, amount);
      material.emissiveIntensity = intensity + amount * 0.45;
    }
  }

  private animate(dt: number) {
    const g = this.game,
      phase = g.phase,
      t = g.time,
      p = g.position,
      ball = this.ball;
    this.monster.userData.pose(this.clock);
    this.monster.position.set(0, 0, 0);
    this.monster.rotation.z = 0;
    let scale = 1;
    if (phase === "thrown") {
      const proximity = clamp(1 - Math.hypot(p.x, p.y - 0.83, p.z) / 2, 0, 1);
      this.monster.rotation.z = -0.1 * proximity;
      this.monster.position.y = proximity * 0.048;
    } else if (phase === "impact") {
      this.monster.position.y =
        Math.sin(Math.PI * clamp(t / 0.26, 0, 1)) * 0.15;
      this.monster.rotation.z = 0.12 * Math.sin(t * 24);
    } else if (phase === "absorbing") {
      const f = clamp(t / 0.88, 0, 1),
        eased = f * f;
      scale = 1 - eased;
      this.monster.position.set(p.x * eased, p.y * eased, p.z * eased);
      this.monster.rotation.z = 0.38 * eased;
    } else if (phase === "escaped") {
      const f = clamp(t / 0.38, 0, 1);
      scale = 1 - Math.pow(1 - f, 3) + 0.12 * Math.sin(f * Math.PI);
      this.monster.position.y = Math.sin(f * Math.PI) * 0.25;
    } else if (
      phase === "landing" ||
      phase === "shaking" ||
      phase === "success"
    )
      scale = 0;
    this.monster.visible = scale > 0.003;
    this.monster.scale.setScalar(Math.max(0.001, scale));
    this.setMonsterGlow(
      phase === "absorbing"
        ? Math.sin(Math.PI * clamp(t / 0.92, 0, 1)) * 0.8
        : 0,
    );
    this.shadow.visible = this.monster.visible;
    ball.visible = phase === "ready" ? this.opts.armed : phase !== "placing";
    if (phase === "ready" && this.opts.armed) {
      ball.position.copy(this.handPoint(0.5, 0.8));
      ball.quaternion.copy(this.viewingCamera().quaternion);
      ball.rotateZ(-0.14);
    } else ball.position.set(p.x, p.y, p.z);
    this.ballShadow.visible = ball.visible && phase !== "ready";
    if (this.ballShadow.visible) {
      const altitude = Math.max(0, p.y - 0.16);
      const spread = 0.29 + Math.min(altitude, 3) * 0.12;
      this.ballShadow.position.set(p.x, 0.006, p.z);
      this.ballShadow.scale.set(
        spread,
        spread * (this.software ? 0.62 : 1.2),
        1,
      );
      this.ballShadow.material.opacity =
        (this.software ? 0.34 : 0.88) * Math.exp(-altitude * 1.1);
    }
    if (phase === "thrown" || phase === "missed") {
      ball.rotation.x += dt * (phase === "thrown" ? 4 : 1.5);
      ball.rotation.z += dt * g.spin * (phase === "thrown" ? 1 : 0.25);
    } else if (phase === "shaking") {
      const rock = clamp((t - 0.12) / 0.56, 0, 1);
      ball.rotation.set(
        0,
        0,
        Math.sin(rock * Math.PI * 2) * Math.sin(rock * Math.PI) * 0.54,
      );
      ball.position.x += Math.sin(ball.rotation.z) * -0.13;
    } else if (phase !== "ready")
      ball.rotation.set(
        0,
        0,
        phase === "held" ? 0.07 * Math.sin(this.clock * 2) : 0,
      );
    let open = 0;
    if (phase === "impact") open = clamp(t / 0.2, 0, 1);
    if (phase === "absorbing") open = clamp((0.92 - t) / 0.19, 0, 1);
    if (phase === "escaped") open = clamp(t / 0.095, 0, 1);
    ball.userData.setOpen(open);
    ball.userData.setGlow(
      phase === "success"
        ? 1
        : phase === "shaking"
          ? Math.max(0, Math.sin(t * 8)) * 0.9
          : open,
    );
    const last = this.samples.at(-1);
    if (phase === "held" && last && this.opts.preview) {
      const motion = readGesture(this.samples, this.opts.sensitivity);
      const aim = this.aim(last.x, last.y, motion?.vx, motion?.vy);
      this.effects.preview(
        p,
        launchToward(
          p,
          aim,
          motion?.style ?? "normal",
          motion?.spin ?? 0,
          motion?.speed,
        ),
      );
    } else this.effects.preview(p, null);
    this.effects.update(g, this.clock, dt);
  }
  private publish() {
    if (this.disposed) return;
    const g = this.game;
    this.notify({
      phase: this.surface?.active && !this.surface.placed ? "placing" : g.phase,
      kind: g.kind,
      style: g.style,
      speed: g.speed,
      position: [g.position.x, g.position.y, g.position.z],
      velocity: [g.velocity.x, g.velocity.y, g.velocity.z],
      collision: g.collision,
      probability: g.probability,
      shake: g.shake,
      fps: this.fps,
      xr: !!this.surface?.active,
    });
  }
  async enterXR(overlay: HTMLElement, onEnd: () => void) {
    if (!this.surface)
      throw new Error("Spatial AR requires a WebGL-capable browser.");
    this.reset();
    let started = false;
    await this.surface.start(
      overlay,
      () => this.publish(),
      () => this.simulate(),
      () => {
        if (this.disposed) return;
        this.frameCamera();
        this.applyPlacement();
        this.resize();
        this.reset();
        if (started) onEnd();
      },
    );
    started = true;
    this.publish();
  }
  async endXR() {
    await this.surface?.end();
  }
  dispose() {
    this.disposed = true;
    this.observer.disconnect();
    cancelAnimationFrame(this.raf);
    this.host.removeEventListener("pointerdown", this.pointerDown);
    this.host.removeEventListener("pointermove", this.pointerMove);
    this.host.removeEventListener("pointerup", this.pointerUp);
    this.host.removeEventListener("pointercancel", this.pointerCancel);
    this.host.removeEventListener("lostpointercapture", this.pointerCancel);
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("pointerdown", this.unlockAudio);
    void this.endXR().catch(() => {});
    this.renderer?.setAnimationLoop(null);
    this.renderer?.domElement.removeEventListener(
      "webglcontextlost",
      this.contextLost,
    );
    this.renderer?.domElement.removeEventListener(
      "webglcontextrestored",
      this.contextRestored,
    );
    this.audio.dispose();
    disposeTree(this.scene);
    this.renderer?.dispose();
    (this.renderer ?? this.software)?.domElement.remove();
  }
}
