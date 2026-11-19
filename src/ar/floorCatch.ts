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
import { followPalm } from "./palmHold";

const torso = new THREE.Vector3(0, 0.83, 0);
const kind = "standard";
const restRotation = new THREE.Quaternion();

/** Six four-point glints in one camera-facing mesh. */
function catchGlints() {
  const shapes = Array.from({ length: 6 }, (_, i) => {
    const angle = 0.12 + (i / 5) * (Math.PI - 0.24);
    const x = Math.cos(angle) * 1.7;
    const y = 0.45 + Math.sin(angle) * 1.8;
    const radius = i % 2 ? 0.23 : 0.16;
    const star = new THREE.Shape();
    for (let j = 0; j < 8; j++) {
      const r = j % 2 ? radius * 0.24 : radius;
      const px = x + Math.cos((j * Math.PI) / 4) * r;
      const py = y + Math.sin((j * Math.PI) / 4) * r * 1.4;
      if (j) star.lineTo(px, py);
      else star.moveTo(px, py);
    }
    star.closePath();
    return star;
  });
  const mesh = new THREE.Mesh(
    new THREE.ShapeGeometry(shapes),
    new THREE.MeshBasicMaterial({
      color: 0xffeb9e,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    }),
  );
  mesh.name = "Catch glints";
  mesh.visible = false;
  return mesh;
}

/** One floor-anchored mesh represents the ball from placement through capture. */
export class FloorCatch implements CatchWorld {
  readonly root = createFloorCreature();
  private readonly game: Encounter;
  private readonly ball = createFieldBall(kind);
  private readonly shadow = this.root.shadow.clone();
  private readonly fingertipSpot = this.root.shadow.clone();
  private readonly glints = catchGlints();
  private readonly reach = new THREE.Mesh(
    new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0xe1ffbe,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    }),
  );
  private readonly home = new THREE.Vector3();
  private readonly aimPoint = new THREE.Vector2();
  private readonly carryStart = new THREE.Vector3();
  private readonly carry = new THREE.Vector2();
  private attraction = 0;
  private handoff = 1;
  private pickupRadiusFraction = 0;
  private carryRadiusFraction = 0;
  private camera?: THREE.Camera;
  private width = 1;
  private height = 1;
  private active = false;
  private arranged = false;
  private lastTime?: number;
  private lastPhase?: Phase;
  private lastShake = -1;
  private readonly ray = new THREE.Ray();
  private readonly point = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly inverse = new THREE.Matrix4();
  private readonly cameraRotation = new THREE.Quaternion();
  private palmView?: THREE.Quaternion;
  private gripOffset?: THREE.Quaternion;
  private readonly palmLocal = new THREE.Quaternion();

  constructor(
    private readonly report?: (
      phase: Phase,
      kind: BallKind,
      shake: number,
    ) => void,
    random?: () => number,
  ) {
    this.game = new Encounter(random);
    this.shadow.material = this.shadow.material.clone();
    this.shadow.name = "Capsule floor shadow";
    this.fingertipSpot.material = this.fingertipSpot.material.clone();
    this.fingertipSpot.name = "Fingertip floor guide";
    this.fingertipSpot.visible = false;
    this.reach.name = "Pickup proximity ring";
    this.reach.visible = false;
    this.root.add(
      this.ball,
      this.shadow,
      this.fingertipSpot,
      this.reach,
      this.glints,
    );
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

  /** Camera-forward distance in game units. Rotation and translation of the
   * floor anchor are already in the world matrix. */
  private depth(center: THREE.Vector3) {
    return (
      -this.point
        .copy(center)
        .applyMatrix4(this.root.matrixWorld)
        .applyMatrix4(this.camera!.matrixWorldInverse).z /
      this.root.matrixWorld.getMaxScaleOnAxis()
    );
  }

  private radiusPx(depth: number) {
    return depth > 0.001
      ? (this.game.ballRadius *
          Math.abs(this.camera!.projectionMatrix.elements[5]) *
          this.height) /
          (2 * depth)
      : 0;
  }

  private atDepth(x: number, y: number, depth: number) {
    const ray = this.localRay(x, y);
    return ray.at(
      depth / Math.max(0.1, ray.direction.dot(this.forward)),
      this.point,
    );
  }

  private arrange() {
    // Register the ball on the actual floor in the foreground once. Walking
    // with the phone afterwards changes its projection, not its floor position.
    const ray = this.localRay(0.5, 0.72);
    const t = -ray.origin.y / ray.direction.y;
    if (ray.direction.y < -0.025 && t > 0 && t < 40) {
      ray.at(t, this.home);
      const focal =
        (Math.abs(this.camera!.projectionMatrix.elements[5]) * this.height) / 2;
      this.game.ballRadius = clamp(
        (0.055 * Math.min(this.width, this.height) * this.depth(this.home)) /
          focal,
        0.16,
        0.58,
      );
      ray.at(
        Math.max(0, (this.game.ballRadius - ray.origin.y) / ray.direction.y),
        this.home,
      );
    } else {
      this.game.ballRadius = 0.22;
      this.home.set(0, this.game.ballRadius, 1.45);
    }
    this.ball.scale.setScalar(this.game.ballRadius / 0.3);
    this.ball.position.copy(this.home);
    this.arranged = true;
  }

  private project(
    center: THREE.Vector3,
    width: number,
    height: number,
  ): CatchTarget | null {
    if (!this.camera || width <= 0 || height <= 0) return null;
    const radiusPx = (this.radiusPx(this.depth(center)) * height) / this.height;
    const p = this.point
      .copy(center)
      .applyMatrix4(this.root.matrixWorld)
      .project(this.camera);
    if (radiusPx <= 0 || p.z < -1 || p.z > 1) return null;
    return { kind, x: (1 + p.x) / 2, y: (1 - p.y) / 2, radiusPx };
  }

  targets(width: number, height: number): CatchTarget[] {
    if (!this.active || this.game.phase !== "ready") return [];
    const target = this.project(this.home, width, height);
    return target &&
      target.x >= 0 &&
      target.x <= 1 &&
      target.y >= 0 &&
      target.y <= 1
      ? [target]
      : [];
  }

  creatureTarget() {
    if (!this.active || !this.camera || this.game.phase !== "held") return null;
    const p = this.point
      .copy(torso)
      .applyMatrix4(this.root.matrixWorld)
      .project(this.camera);
    if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1)
      return null;
    return { x: (1 + p.x) / 2, y: (1 - p.y) / 2 };
  }

  /** Actual rendered projection for the glove's depth-only occluder. */
  view(width: number, height: number) {
    if (!this.active || this.game.phase !== "held") return null;
    const view = this.project(this.ball.position, width, height);
    if (!view) return null;
    const camera = this.camera!;
    const center = this.point
      .copy(this.ball.position)
      .applyMatrix4(this.root.matrixWorld)
      .applyMatrix4(camera.matrixWorldInverse);
    const r = this.game.ballRadius * this.root.matrixWorld.getMaxScaleOnAxis();
    const depth = -center.z;
    const h = depth * depth - r * r;
    const gripProgress = 1 - (1 - this.handoff) ** 3;
    if (h <= 0) return { ...view, gripProgress };
    // Tangent rays to a sphere bound an ellipse. Its center is displaced
    // outwards from the projected 3D center when the hand is off-axis.
    const fx = (width * camera.projectionMatrix.elements[0]) / 2;
    const fy = (height * camera.projectionMatrix.elements[5]) / 2;
    const factor = (r * r) / h;
    const xx = factor * fx * fx * (1 + (center.x * center.x) / h);
    const yy = factor * fy * fy * (1 + (center.y * center.y) / h);
    const xy = (factor * fx * fy * center.x * center.y) / h;
    const difference = Math.hypot(xx - yy, 2 * xy);
    return {
      ...view,
      gripProgress,
      mask: {
        x: view.x + (factor * fx * center.x) / (width * depth),
        y: view.y - (factor * fy * center.y) / (height * depth),
        majorPx: Math.sqrt((xx + yy + difference) / 2),
        minorPx: Math.sqrt((xx + yy - difference) / 2),
        angle: 0.5 * Math.atan2(2 * xy, xx - yy),
      },
    };
  }

  magnet(target: BallKind | null, x: number, y: number, strength: number) {
    if (!this.active || this.game.phase !== "ready") return;
    this.attraction = target === kind ? clamp(strength, 0, 1) : 0;
    if (this.attraction > 0) this.aimPoint.set(x, y);
  }

  grab(selected: BallKind, x: number, y: number, radiusFraction?: number) {
    if (
      selected !== kind ||
      !this.active ||
      this.game.phase !== "ready" ||
      !this.targets(this.width, this.height).length
    )
      return false;
    // The handoff starts at the actual floor center and radius on the frame
    // ownership changes. The ball's physical radius stays fixed thereafter.
    this.pickupRadiusFraction =
      this.radiusPx(this.depth(this.ball.position)) /
      Math.min(this.width, this.height);
    this.carryRadiusFraction = this.pickupRadiusFraction;
    this.carry.set(x, y);
    this.carryStart.copy(this.ball.position);
    this.palmView = this.gripOffset = undefined;
    this.handoff = 0;
    this.attraction = 0;
    this.game.hold(this.ball.position);
    this.setCarryRadius(radiusFraction);
    this.render(0);
    this.publish();
    return true;
  }

  private carryBall() {
    // Solve depth from the tracked palm's apparent size. The sphere moves
    // closer as the hand approaches the camera and keeps its world scale.
    const pixels = this.carryRadiusFraction * Math.min(this.width, this.height);
    const goal = this.atDepth(
      this.carry.x,
      this.carry.y,
      this.radiusPx(1) / pixels,
    );
    this.ball.position.lerpVectors(
      this.carryStart,
      goal,
      1 - (1 - this.handoff) ** 3,
    );
    this.game.hold(this.ball.position);
    if (this.palmView) {
      // Convert the glove's camera-relative frame to the ball's floor anchor
      // each render, including when the phone or the tracked anchor moves.
      this.root
        .getWorldQuaternion(this.palmLocal)
        .invert()
        .multiply(this.camera!.getWorldQuaternion(this.cameraRotation))
        .multiply(this.palmView);
      this.gripOffset = followPalm(
        this.ball.quaternion,
        this.palmLocal,
        this.gripOffset,
      );
    }
  }

  private setCarryRadius(fraction?: number) {
    if (fraction !== undefined && Number.isFinite(fraction) && fraction > 0)
      this.carryRadiusFraction = Math.max(
        this.pickupRadiusFraction,
        Math.min(fraction, 0.48),
      );
  }

  move(
    x: number,
    y: number,
    radiusFraction?: number,
    palmRotation?: THREE.Quaternion,
  ) {
    if (!this.active || this.game.phase !== "held") return;
    this.carry.set(x, y);
    this.setCarryRadius(radiusFraction);
    if (palmRotation) this.palmView = palmRotation;
    this.carryBall();
  }

  release(
    x: number,
    y: number,
    motion: CatchMotion | null,
    _radiusFraction?: number,
  ) {
    if (!this.active || this.game.phase !== "held") return;
    if (!motion) {
      this.cancel();
      return;
    }
    // Use the most recently *shown* center as the physical launch origin. The
    // observed release point and velocity supply the direction separately.
    this.game.hold(this.ball.position);
    const aim = this.flickAim(x, y, motion);
    const ray = this.localRay(aim.x, aim.y);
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

  private flickAim(x: number, y: number, motion: CatchMotion) {
    const aim = this.aimPoint.set(
      x + clamp(motion.vx * 0.022, -0.04, 0.04),
      y + clamp(motion.vy * 0.022, -0.04, 0.04),
    );
    const target = this.creatureTarget();
    if (!target) return aim;
    const { x: targetX, y: targetY } = target;
    if (motion.aimed) {
      // This release already matched wrist and palm travel to Mossprout. The
      // launch still starts at the visible shell, including an off-axis grip.
      aim.x += 0.94 * (targetX - aim.x);
      aim.y += 0.94 * (targetY - aim.y);
      return aim;
    }
    const dx = (targetX - x) * this.width,
      dy = (targetY - y) * this.height;
    const distance = Math.hypot(dx, dy),
      short = Math.min(this.width, this.height);
    if (motion.forward) {
      // A push into the scene can start low or in the throwing hand's side
      // of the frame. Use phone aim and the hand's horizontal lane together.
      const laneX = 0.72 * x + 0.28 * 0.5;
      const sideways = (Math.abs(targetX - laneX) * this.width) / short;
      const above = ((targetY - y) * this.height) / short;
      const assist =
        0.96 *
        (1 - THREE.MathUtils.smoothstep(sideways, 0.15, 0.4)) *
        (1 - THREE.MathUtils.smoothstep(above, 0.18, 0.5));
      aim.x += (targetX - aim.x) * assist;
      aim.y += (targetY - aim.y) * assist;
      return aim;
    }
    const vx = motion.vx * this.width,
      vy = motion.vy * this.height;
    const speed = Math.hypot(vx, vy);
    if (distance < 1 || distance > short * 0.78) return aim;
    // A short flick can end below the target while its direction still passes
    // through the torso. The cone is measured in pixels so portrait and
    // landscape admit the same physical angle. Sideways throws can still miss.
    let assist = 0;
    if (speed >= short * 0.15) {
      const alignment = (dx * vx + dy * vy) / (distance * speed);
      const miss = Math.abs(dx * vy - dy * vx) / speed;
      const corridor = Math.min(
        short * 0.22,
        short * 0.065 +
          this.radiusPx(this.depth(torso)) * (0.55 / this.game.ballRadius),
      );
      if (alignment > 0.84 && miss < corridor)
        assist =
          0.94 *
          clamp((alignment - 0.84) / 0.12, 0, 1) *
          (1 - (0.4 * miss) / corridor);
    } else {
      // A forward flick with little sideways travel follows the player's aim.
      assist = 0.72 * clamp(1 - distance / (short * 0.18), 0, 1);
    }
    aim.x += (targetX - aim.x) * assist;
    aim.y += (targetY - aim.y) * assist;
    return aim;
  }

  cancel() {
    if (this.game.phase !== "held") return;
    this.game.reset();
    this.attraction = 0;
    this.render(0);
    this.publish();
  }

  pause() {
    if (!this.active) return;
    this.active = false;
    this.root.visible = false;
    this.lastTime = undefined;
    this.attraction = 0;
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
    this.ball.position.copy(this.home);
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

    const { ball, reach, shadow, glints } = this;
    const radius = g.ballRadius;
    const near = phase === "ready" ? this.attraction : 0;
    reach.visible = this.fingertipSpot.visible = false;
    glints.visible = false;
    if (phase === "ready") {
      // Proximity gives visual reach feedback. Only a confirmed grab moves the sphere.
      ball.position.copy(this.home);
      if (near > 0) {
        // The fingertip midpoint defines a pick ray. Its intersection with the
        // registered floor gives the player a contact cue in the real camera view.
        const ray = this.localRay(this.aimPoint.x, this.aimPoint.y);
        const distance = -ray.origin.y / ray.direction.y;
        if (ray.direction.y < -0.025 && distance > 0 && distance < 45) {
          reach.visible = this.fingertipSpot.visible = true;
          ray.at(distance, reach.position);
          reach.position.y = 0.009;
          reach.scale.setScalar(radius * (0.55 + near * 0.22));
          reach.material.opacity = 0.18 + near * 0.46;
          this.fingertipSpot.position.copy(reach.position).y = 0.007;
          this.fingertipSpot.material.opacity = 0.35 + 0.3 * near;
          this.fingertipSpot.scale.setScalar(radius * 1.8);
        }
      }
    } else if (phase === "held") {
      this.handoff = Math.min(1, this.handoff + dt / 0.095);
      this.carryBall();
    } else {
      ball.position.copy(g.position);
    }
    if (phase === "thrown" || phase === "missed")
      ball.rotateX(dt * (3 + g.speed * 0.15));
    else if (phase === "impact" || phase === "absorbing")
      ball.quaternion.rotateTowards(restRotation, 15 * dt);
    else if (phase !== "held") ball.quaternion.identity();
    if (phase === "shaking") {
      const f = clamp((t - 0.12) / 0.56, 0, 1);
      ball.rotation.z =
        Math.sin(f * Math.PI * 2) * Math.sin(f * Math.PI) * 0.54;
      ball.position.x -= Math.sin(ball.rotation.z) * radius;
    }

    if (phase === "success" && t < 1.05) {
      const burst = clamp((t - 0.09) / 0.94, 0, 1);
      glints.visible = burst > 0 && burst < 1;
      if (glints.visible) {
        glints.position.copy(ball.position);
        glints.scale.setScalar(radius * (0.65 + 1.28 * burst));
        glints.material.opacity = Math.sin(burst * Math.PI) ** 0.7;
        glints.quaternion
          .copy(this.root.getWorldQuaternion(this.cameraRotation))
          .invert();
        glints.quaternion.multiply(
          this.camera!.getWorldQuaternion(this.cameraRotation),
        );
      }
    }
    let open = 0;
    if (phase === "impact") open = clamp(t / 0.2, 0, 1);
    else if (phase === "absorbing") open = clamp((0.92 - t) / 0.19, 0, 1);
    else if (phase === "escaped") open = clamp(t / 0.095, 0, 1);
    ball.userData.setOpen(open);
    ball.userData.setGlow(
      phase === "success"
        ? 0.72
        : phase === "shaking"
          ? Math.max(0, Math.sin(t * 8))
          : Math.max(open, near * 0.2),
    );
    const lift = Math.max(0, (ball.position.y - radius) / radius);
    shadow.position.set(ball.position.x, 0.005, ball.position.z);
    shadow.scale.setScalar(radius * (2.2 + Math.min(1.6, lift * 0.25)));
    shadow.material.opacity = 0.82 / (1 + lift * 0.42);
  }

  private publish() {
    const { phase, shake } = this.game;
    if (phase === this.lastPhase && shake === this.lastShake) return;
    this.lastPhase = phase;
    this.lastShake = shake;
    this.report?.(phase, kind, shake);
  }
}
