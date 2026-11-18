import * as THREE from "three";
import {
  Encounter,
  clamp,
  launchToward,
  type BallKind,
  type Phase,
} from "../game/encounter";
import type { CatchMotion, CatchTarget, CatchWorld } from "./catchGesture";
import { createFloorCreature } from "./creature";
import { createFieldBall } from "./fieldBallModel";

const kinds: BallKind[] = ["standard", "advanced", "premium"];
const ballRadius = 0.16;
const torso = new THREE.Vector3(0, 0.83, 0);

/** Every collider, resting ball and projectile lives in the original game's
 * creature-sized coordinate system, beneath the live floor anchor. */
export class FloorCatch implements CatchWorld {
  readonly root = createFloorCreature();
  private readonly game: Encounter;
  private readonly balls = kinds.map((kind) => {
    const mesh = createFieldBall(kind);
    const shadow = this.root.shadow.clone();
    this.root.add(mesh, shadow);
    return {
      kind,
      mesh,
      shadow,
      home: new THREE.Vector3(),
      radius: ballRadius,
    };
  });
  private camera?: THREE.Camera;
  private width = 1;
  private height = 1;
  private active = false;
  private arranged = false;
  private lastTime?: number;
  private lastPhase?: Phase;
  private lastShake = -1;
  private heldSize = 0.055;
  private readonly ray = new THREE.Ray();
  private readonly point = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly inverse = new THREE.Matrix4();

  constructor(
    private readonly report?: (
      phase: Phase,
      kind: BallKind,
      shake: number,
    ) => void,
    random?: () => number,
  ) {
    this.game = new Encounter(random);
    this.root.visible = false;
  }

  private localRay(x: number, y: number) {
    const camera = this.camera!;
    this.inverse.copy(this.root.matrixWorld).invert();
    this.ray.origin
      .setFromMatrixPosition(camera.matrixWorld)
      .applyMatrix4(this.inverse);
    this.ray.direction
      .set(x * 2 - 1, 1 - y * 2, 0.5)
      .unproject(camera)
      .applyMatrix4(this.inverse)
      .sub(this.ray.origin)
      .normalize();
    this.forward
      .set(0, 0, -1)
      .transformDirection(camera.matrixWorld)
      .transformDirection(this.inverse);
    return this.ray;
  }

  private projectedRadius(center: THREE.Vector3, radius: number) {
    const camera = this.camera!;
    const depth = -this.point
      .copy(center)
      .applyMatrix4(this.root.matrixWorld)
      .applyMatrix4(camera.matrixWorldInverse).z;
    return depth > 0.01
      ? (radius *
          this.root.scale.x *
          Math.abs(camera.projectionMatrix.elements[5]) *
          this.height) /
          (2 * depth)
      : 0;
  }

  private arrange() {
    // Project three foreground positions onto the actual tapped floor once.
    // The row stays there when the player walks or turns their phone.
    this.balls.forEach((ball, i) => {
      const ray = this.localRay(0.23 + i * 0.27, 0.72);
      const t = -ray.origin.y / ray.direction.y;
      if (ray.direction.y < -0.025 && t > 0 && t < 40) {
        ray.at(t, ball.home);
        const unit = this.projectedRadius(ball.home, 1);
        ball.radius = clamp(
          (0.055 * Math.min(this.width, this.height)) / Math.max(1, unit),
          ballRadius,
          0.58,
        );
        ray.at(
          Math.max(0, (ball.radius - ray.origin.y) / ray.direction.y),
          ball.home,
        );
      } else {
        ball.radius = 0.22;
        ball.home.set((i - 1) * 0.9, ball.radius, 1.45);
      }
    });
    this.arranged = true;
  }

  targets(width: number, height: number): CatchTarget[] {
    if (!this.active || !this.camera || this.game.phase !== "ready") return [];
    const targets: CatchTarget[] = [];
    for (const ball of this.balls) {
      const radiusPx =
        (this.projectedRadius(ball.home, ball.radius) * height) / this.height;
      const p = this.point
        .copy(ball.home)
        .applyMatrix4(this.root.matrixWorld)
        .project(this.camera);
      if (
        radiusPx <= 0 ||
        p.z < -1 ||
        p.z > 1 ||
        Math.abs(p.x) > 1 ||
        Math.abs(p.y) > 1
      )
        continue;
      targets.push({
        kind: ball.kind,
        x: (1 + p.x) / 2,
        y: (1 - p.y) / 2,
        radiusPx,
      });
    }
    return targets;
  }

  grab(kind: BallKind, x: number, y: number) {
    if (!this.active || this.game.phase !== "ready") return false;
    const target = this.targets(this.width, this.height).find(
      (item) => item.kind === kind,
    );
    if (!target) return false;
    this.heldSize = target.radiusPx / Math.min(this.width, this.height);
    this.game.kind = kind;
    this.game.hold(this.gripPoint(x, y));
    this.render(0);
    this.publish();
    return true;
  }

  private gripPoint(x: number, y: number) {
    const ray = this.localRay(x, y);
    const radiusPx = Math.min(this.width, this.height) * this.heldSize;
    const depth =
      (ballRadius *
        Math.abs(this.camera!.projectionMatrix.elements[5]) *
        this.height) /
      (2 * Math.max(1, radiusPx));
    let t = Math.min(
      depth / Math.max(0.15, ray.direction.dot(this.forward)),
      ray.origin.distanceTo(torso) * 0.65,
    );
    if (ray.direction.y < 0 && ray.origin.y > ballRadius)
      t = Math.min(t, (ballRadius - ray.origin.y) / ray.direction.y);
    return ray.at(t, this.point);
  }

  move(x: number, y: number, radiusFraction?: number) {
    if (!this.active || this.game.phase !== "held") return;
    if (radiusFraction && Number.isFinite(radiusFraction))
      this.heldSize = clamp(radiusFraction, 0.015, 0.18);
    this.game.hold(this.gripPoint(x, y));
  }

  release(
    x: number,
    y: number,
    motion: CatchMotion | null,
    radiusFraction?: number,
  ) {
    if (!this.active || this.game.phase !== "held") return;
    if (!motion) {
      this.cancel();
      return;
    }
    this.move(x, y, radiusFraction);
    // Intersect the flick's screen ray with a plane through the torso facing
    // the current camera. This also works from the side or looking down.
    const ray = this.localRay(
      x + clamp(motion.vx * 0.018, -0.035, 0.035),
      y + clamp(motion.vy * 0.018, -0.035, 0.035),
    );
    const depth = this.point.copy(torso).sub(ray.origin).dot(this.forward);
    const target = ray
      .at(
        Math.max(0.5, depth) / Math.max(0.15, ray.direction.dot(this.forward)),
        this.point,
      )
      .lerp(torso, 0.17);
    this.game.throw(
      launchToward(
        this.game.position,
        target,
        motion.style,
        motion.spin,
        motion.speed,
      ),
    );
    this.render(0);
    this.publish();
  }

  cancel() {
    if (this.game.phase !== "held") return;
    this.game.reset();
    this.render(0);
    this.publish();
  }

  /** Suspend physics on pose loss; a held ball returns to its rack slot. */
  pause() {
    if (!this.active) return;
    this.active = false;
    this.root.visible = false;
    this.lastTime = undefined;
    this.cancel();
  }

  reset() {
    this.pause();
    this.game.reset();
    this.lastPhase = undefined;
    this.arranged = false;
  }

  restart() {
    if (!this.active || this.game.phase !== "success") return;
    this.game.reset();
    this.render(0);
    this.publish();
  }

  update(camera: THREE.Camera, now: number, width: number, height: number) {
    this.active = this.root.visible = true;
    this.camera = camera;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.root.updateWorldMatrix(true, false);
    if (!this.arranged) this.arrange();
    const dt =
      this.lastTime === undefined
        ? 0
        : clamp((now - this.lastTime) / 1000, 0, 0.2);
    this.lastTime = now;
    // Swept hits and small landing steps stay consistent on slower phones.
    const steps = Math.ceil(dt * 60);
    for (let i = 0; i < steps; i++) this.game.step(dt / steps);
    this.root.userData.pose(now / 1000);
    this.render(dt);
    this.publish();
  }

  private render(dt: number) {
    const g = this.game,
      phase = g.phase,
      t = g.time;
    const monster = this.root.model;
    let size = 1;
    monster.position.set(0, 0, 0);
    monster.rotation.z = 0;
    if (phase === "impact") {
      monster.position.y = Math.sin(Math.PI * clamp(t / 0.26, 0, 1)) * 0.15;
      monster.rotation.z = Math.sin(t * 24) * 0.12;
    } else if (phase === "absorbing") {
      const absorbed = clamp(t / 0.88, 0, 1) ** 2;
      size = 1 - absorbed;
      monster.position.copy(g.position).multiplyScalar(absorbed);
      monster.rotation.z = absorbed * 0.38;
    } else if (phase === "escaped") {
      const f = clamp(t / 0.38, 0, 1);
      size = 1 - (1 - f) ** 3 + 0.12 * Math.sin(f * Math.PI);
      monster.position.y = 0.25 * Math.sin(f * Math.PI);
    } else if (
      phase === "landing" ||
      phase === "shaking" ||
      phase === "success"
    )
      size = 0;
    monster.scale.setScalar(Math.max(0.001, size));
    this.root.shadow.visible = monster.visible = size > 0.003;

    for (const ball of this.balls) {
      const { mesh, shadow, radius } = ball;
      const flying =
        ball.kind === g.kind && phase !== "ready" && phase !== "held";
      mesh.visible = shadow.visible = phase === "ready" || flying;
      if (!mesh.visible) continue;
      mesh.position.copy(flying ? g.position : ball.home);
      mesh.scale.setScalar((flying ? ballRadius : radius) / 0.3);
      mesh.rotation.z = 0;
      if (flying && (phase === "thrown" || phase === "missed"))
        mesh.rotation.x += dt * (3 + g.speed * 0.15);
      else mesh.rotation.x = 0;
      if (flying && phase === "shaking") {
        const f = clamp((t - 0.12) / 0.56, 0, 1);
        mesh.rotation.z =
          Math.sin(f * Math.PI * 2) * Math.sin(f * Math.PI) * 0.54;
        mesh.position.x -= Math.sin(mesh.rotation.z) * ballRadius;
      }
      let open = 0;
      if (flying && phase === "impact") open = clamp(t / 0.2, 0, 1);
      else if (flying && phase === "absorbing")
        open = clamp((0.92 - t) / 0.19, 0, 1);
      else if (flying && phase === "escaped") open = clamp(t / 0.095, 0, 1);
      mesh.userData.setOpen(open);
      mesh.userData.setGlow(
        flying && phase === "success"
          ? 1
          : flying && phase === "shaking"
            ? Math.max(0, Math.sin(t * 8))
            : open,
      );
      shadow.position.set(mesh.position.x, 0.005, mesh.position.z);
      shadow.scale.setScalar((flying ? ballRadius : radius) * 2.5);
    }
  }

  private publish() {
    const { phase, kind, shake } = this.game;
    if (phase === this.lastPhase && shake === this.lastShake) return;
    this.lastPhase = phase;
    this.lastShake = shake;
    this.report?.(phase, kind, shake);
  }
}
