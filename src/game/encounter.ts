export type BallKind = "standard" | "advanced" | "premium";
export type ThrowStyle = "normal" | "curve" | "fast" | "soft";
export type Phase =
  | "ready"
  | "held"
  | "thrown"
  | "missed"
  | "impact"
  | "absorbing"
  | "landing"
  | "shaking"
  | "success"
  | "escaped"
  | "placing";
export type ForceResult = "auto" | "success" | "failure";
export type Vec3 = { x: number; y: number; z: number };
export type Sample = { x: number; y: number; t: number; angle?: number };
export type Launch = {
  velocity: Vec3;
  style: ThrowStyle;
  curve: number;
  spin: number;
};

export const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));
const zero = (): Vec3 => ({ x: 0, y: 0, z: 0 });
const gravity = 7.8;
const shakeTime = 0.98;

// Speeds are fractions of the viewport per second; travel is normalized screen distance.
export const throwThresholds = {
  minimumSpeed: 0.2,
  minimumTravel: 0.025,
  fastSpeed: 2.15,
  softSpeed: 0.85,
};

export const captureRules = {
  base: { standard: 0.45, advanced: 0.65, premium: 0.85 },
  bonus: { normal: 0, soft: 0, fast: 0.05, curve: 0.1 },
  center: 0.1,
  maximum: 0.95,
};
export function captureChance(
  kind: BallKind,
  style: ThrowStyle,
  center: boolean,
) {
  const chance =
    captureRules.base[kind] +
    captureRules.bonus[style] +
    (center ? captureRules.center : 0);
  return Math.min(captureRules.maximum, Math.round(100 * chance) / 100);
}

// Screen coordinates are fractions of the camera view. Time is monotonic milliseconds.
export function readGesture(
  history: Sample[],
  sensitivity = 1,
  maxPairGapMs = 300,
) {
  const release = history.at(-1);
  if (!release || history.length < 2) return null;
  // Pointer-up and pinch-open often repeat the last moving sample. On slower devices
  // that duplicate can arrive a full render frame later and hide a valid flick.
  let end = history.length - 1;
  while (
    end > 0 &&
    Math.hypot(history[end - 1].x - release.x, history[end - 1].y - release.y) <
      0.002
  )
    end--;
  const last = history[end];
  if (release.t - last.t > 200 || end === 0) return null;
  const recent = history.slice(0, end + 1).filter((p) => last.t - p.t <= 190);
  if (recent.length < 2 && last.t - history[end - 1].t <= maxPairGapMs)
    recent.unshift(history[end - 1]);
  if (recent.length < 2) return null;
  const first = recent[0];
  const dt = (last.t - first.t) / 1000;
  if (dt < 0.018) return null;
  // Least-squares slope handles irregular detector frames and noisy release landmarks.
  const meanT =
    recent.reduce((a, p) => a + (p.t - first.t) / 1000, 0) / recent.length;
  let tx = 0,
    ty = 0,
    tt = 0,
    pathLength = 0,
    sideways = 0;
  for (let i = 0; i < recent.length; i++) {
    const p = recent[i];
    const t = (p.t - first.t) / 1000 - meanT;
    tx += t * (p.x - first.x);
    ty += t * (p.y - first.y);
    tt += t * t;
    if (i) {
      const dx = p.x - recent[i - 1].x,
        dy = p.y - recent[i - 1].y;
      pathLength += Math.hypot(dx, dy);
      sideways += Math.abs(dx);
    }
  }
  if (!tt) return null;
  const vx = tx / tt,
    vy = ty / tt;
  const speed = Math.hypot(vx, vy) * clamp(sensitivity, 0.35, 2.5);
  const distance = Math.hypot(last.x - first.x, last.y - first.y);
  if (
    speed < throwThresholds.minimumSpeed ||
    distance < throwThresholds.minimumTravel
  )
    return null;
  const angle = (last.angle ?? 0) - (first.angle ?? 0);
  const twist = Math.atan2(Math.sin(angle), Math.cos(angle));
  const curve =
    (sideways > 0.12 &&
      (pathLength > distance * 1.12 || Math.abs(vx) > Math.abs(vy) * 0.7)) ||
    Math.abs(twist) > 0.65;
  const style: ThrowStyle = curve
    ? "curve"
    : speed > throwThresholds.fastSpeed
      ? "fast"
      : speed < throwThresholds.softSpeed
        ? "soft"
        : "normal";
  return { style, vx, vy, speed, spin: clamp(twist / dt + vx * 2, -15, 15) };
}

export function launchToward(
  from: Vec3,
  target: Vec3,
  style: ThrowStyle,
  spin: number,
  strength = 1.2,
): Launch {
  const duration =
    { soft: 1.12, normal: 0.84, curve: 0.9, fast: 0.56 }[style] /
    clamp(0.92 + strength * 0.065, 0.85, 1.22);
  const curve = style === "curve" ? (Math.sign(spin) || 1) * 4.8 : 0;
  return {
    velocity: {
      x: (target.x - from.x) / duration - (curve * duration) / 2,
      y: (target.y - from.y) / duration + (gravity * duration) / 2,
      z: (target.z - from.z) / duration,
    },
    curve,
    style,
    spin: style === "curve" ? (Math.sign(spin) || 1) * 17 : spin || 3,
  };
}

export function trajectory(from: Vec3, launch: Launch, t: number): Vec3 {
  return {
    x: from.x + launch.velocity.x * t + 0.5 * launch.curve * t * t,
    y: from.y + launch.velocity.y * t - 0.5 * gravity * t * t,
    z: from.z + launch.velocity.z * t,
  };
}

// First intersection along the swept segment, including ball radius in the ellipsoid.
function creatureContact(from: Vec3, to: Vec3, ballRadius: number) {
  const rx = 0.52 + ballRadius,
    ry = 0.69 + ballRadius,
    rz = 0.42 + ballRadius;
  const px = from.x / rx,
    py = (from.y - 0.83) / ry,
    pz = from.z / rz;
  const dx = (to.x - from.x) / rx,
    dy = (to.y - from.y) / ry,
    dz = (to.z - from.z) / rz;
  const a = dx * dx + dy * dy + dz * dz;
  const b = px * dx + py * dy + pz * dz;
  const c = px * px + py * py + pz * pz - 1;
  if (c <= 0) return 0;
  const d = b * b - a * c;
  if (a === 0 || d < 0) return null;
  const u = (-b - Math.sqrt(d)) / a;
  return u >= 0 && u <= 1 ? u : null;
}

export class Encounter {
  ballRadius = 0.16;
  phase: Phase = "ready";
  kind: BallKind = "standard";
  style: ThrowStyle | null = null;
  force: ForceResult = "auto";
  collision: "none" | "ground" | "creature" = "none";
  position = zero();
  velocity = zero();
  probability: number | null = null;
  speed = 0;
  time = 0;
  shake = 0;
  spin = 0;
  private curve = 0;
  private caught = false;
  private escapeAt = 3;
  private bounced = false;
  private random: () => number;
  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  private enter(phase: Phase) {
    this.phase = phase;
    this.time = 0;
  }
  reset() {
    this.enter("ready");
    this.style = null;
    this.probability = null;
    this.shake = 0;
    this.collision = "none";
    this.velocity = zero();
    this.position = zero();
    this.speed = 0;
    this.curve = 0;
    this.spin = 0;
    this.bounced = false;
  }
  hold(p: Vec3) {
    if (this.phase === "ready" || this.phase === "held") {
      this.position = { ...p };
      if (this.phase !== "held") this.enter("held");
    }
  }
  throw(launch: Launch) {
    if (this.phase !== "held") return;
    this.velocity = { ...launch.velocity };
    this.speed = Math.hypot(this.velocity.x, this.velocity.y, this.velocity.z);
    this.style = launch.style;
    this.curve = launch.curve;
    this.spin = launch.spin;
    this.enter("thrown");
  }
  private hit() {
    this.velocity = zero();
    this.collision = "creature";
    const center =
      Math.hypot(this.position.x / 0.52, (this.position.y - 0.83) / 0.69) <
      0.68;
    this.probability = captureChance(this.kind, this.style ?? "normal", center);
    this.caught =
      this.force === "auto"
        ? this.random() < this.probability
        : this.force === "success";
    this.escapeAt = this.caught
      ? 3
      : 1 + Math.min(2, Math.floor(this.random() * 3));
    this.enter("impact");
  }
  step(dt: number) {
    const ballRadius = this.ballRadius;
    this.time += dt;
    const p = this.position,
      v = this.velocity;
    switch (this.phase) {
      case "thrown": {
        const next = {
          x: p.x + v.x * dt + 0.5 * this.curve * dt * dt,
          y: p.y + v.y * dt - 0.5 * gravity * dt * dt,
          z: p.z + v.z * dt,
        };
        const u = creatureContact(p, next, ballRadius);
        if (u !== null) {
          p.x += (next.x - p.x) * u;
          p.y += (next.y - p.y) * u;
          p.z += (next.z - p.z) * u;
          this.hit();
          break;
        }
        this.position = next;
        v.y -= gravity * dt;
        v.x += this.curve * dt;
        if (next.y <= ballRadius && v.y < 0) {
          next.y = ballRadius;
          v.y *= -0.28;
          v.x *= 0.45;
          v.z *= 0.45;
          this.collision = "ground";
          this.enter("missed");
        }
        break;
      }
      case "missed":
        p.x += v.x * dt;
        p.z += v.z * dt;
        p.y += v.y * dt;
        v.y -= gravity * dt;
        if (p.y < ballRadius) {
          p.y = ballRadius;
          v.y = Math.max(0, -v.y * 0.18);
        }
        v.x *= Math.exp(-3 * dt);
        v.z *= Math.exp(-3 * dt);
        if (this.time > 1.05) this.reset();
        break;
      case "impact":
        if (this.time > 0.26) this.enter("absorbing");
        break;
      case "absorbing":
        if (this.time > 0.92) {
          v.y = 1.2;
          v.z = 0.38;
          this.enter("landing");
        }
        break;
      case "landing":
        p.y += v.y * dt;
        p.z += v.z * dt;
        v.y -= gravity * dt;
        if (p.y <= ballRadius) {
          p.y = ballRadius;
          if (this.bounced) {
            this.velocity = zero();
            this.shake = 1;
            this.enter("shaking");
          } else {
            this.bounced = true;
            v.y = Math.abs(v.y) * 0.24;
            v.z *= 0.35;
          }
        }
        break;
      case "shaking":
        if (this.time >= shakeTime) {
          if (!this.caught && this.shake >= this.escapeAt)
            this.enter("escaped");
          else if (this.shake === 3) this.enter("success");
          else {
            this.shake++;
            this.time = 0;
          }
        }
        break;
      case "escaped":
        if (this.time > 1.7) this.reset();
        break;
    }
  }
}
