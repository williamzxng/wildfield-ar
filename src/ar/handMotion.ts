import type { HandPoint } from "./riggedHand";

export interface HandPose {
  image: readonly HandPoint[];
  world?: readonly HandPoint[];
  handedness?: string;
}

const palmJoints = [0, 5, 9, 13, 17];
// Misses, viewport changes and shorter per-device expiry reset immediately
// through HandOverlay. Also discard stale samples after a suspended event loop.
export const maxHandGapMs = 1200;
const buffer = () => Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));

// Only suppress subpixel image tremor and submillimetre metric noise. Compare
// with the last filtered observation so deliberate slow motion can accumulate.
function filtered(
  points: readonly HandPoint[],
  previous: readonly HandPoint[],
  noise: number,
) {
  let changed = false;
  const result = points.map((p, i) => {
    const before = previous[i];
    const dx = p.x - before.x,
      dy = p.y - before.y,
      dz = (p.z ?? 0) - (before.z ?? 0);
    const distance = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
    if (distance <= noise) return before;
    changed = true;
    const amount = Math.min(1, 0.5 + (distance - noise) / (2 * noise));
    if (amount === 1) return p;
    return {
      x: before.x + dx * amount,
      y: before.y + dy * amount,
      z: (before.z ?? 0) + dz * amount,
    };
  });
  return changed ? result : previous;
}

function blendPoints(
  from: readonly HandPoint[],
  to: readonly HandPoint[],
  output: HandPoint[],
  t: number,
  leadX = 0,
  leadY = 0,
) {
  for (let i = 0; i < to.length; i++) {
    const a = from[i],
      b = to[i],
      p = output[i];
    p.x = a.x + (b.x - a.x) * t + leadX;
    p.y = a.y + (b.y - a.y) * t + leadY;
    p.z = (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * t;
  }
}

/** Retarget the camera-registered pose on inference, skin it on display frames. */
export class HandMotion {
  private observed?: HandPose;
  private shown?: HandPose;
  private readonly fromImage = buffer();
  private readonly fromWorld = buffer();
  private readonly displayImage = buffer();
  private readonly displayWorld = buffer();
  private readonly displayPose: HandPose = { image: this.displayImage };
  private captured = -Infinity;
  private received = -Infinity;
  private displayedAt = -Infinity;
  private transitionStart = 0;
  private duration = 0;
  private correctionDuration = 0;
  private leadAtReceipt = 0;
  private velocityX = 0;
  private velocityY = 0;
  private leadX = 0;
  private leadY = 0;

  get moving() {
    return this.duration > 0;
  }

  reset() {
    this.shown = this.observed = undefined;
    this.velocityX =
      this.velocityY =
      this.leadX =
      this.leadY =
      this.duration =
        0;
  }

  /** A new track is immediately visible. Continuous tracks start from the
   * last displayed position, even if the next observation arrived early. */
  observe(pose: HandPose, captured: number, now: number): HandPose | undefined {
    const last = this.observed;
    const interval = captured - this.captured;
    const previousArrival = this.received;
    this.captured = captured;
    this.received = now;
    const wrist = pose.image[0];
    const palmLength = Math.hypot(
      wrist.x - pose.image[9].x,
      wrist.y - pose.image[9].y,
    );
    const jump =
      last && Math.hypot(wrist.x - last.image[0].x, wrist.y - last.image[0].y);
    if (
      !last ||
      !this.shown ||
      interval <= 0 ||
      interval >= maxHandGapMs ||
      now - previousArrival >= maxHandGapMs ||
      last.handedness !== pose.handedness ||
      !!last.world !== !!pose.world ||
      (jump !== undefined && jump > Math.max(0.18, palmLength * 1.6))
    ) {
      this.reset();
      this.displayedAt = now;
      this.observed = this.shown = pose;
      return pose;
    }

    const image = filtered(pose.image, last.image, 0.0007);
    const world =
      pose.world && last.world
        ? filtered(pose.world, last.world, 0.0004)
        : undefined;
    // Predict only coherent palm translation. Using the same small offset
    // for every joint preserves the measured wrist roll and finger lengths.
    let vx = 0,
      vy = 0;
    for (const i of palmJoints) {
      vx += image[i].x - last.image[i].x;
      vy += image[i].y - last.image[i].y;
    }
    vx /= palmJoints.length * interval;
    vy /= palmJoints.length * interval;
    const speed = Math.hypot(vx, vy);
    const oldSpeed = Math.hypot(this.velocityX, this.velocityY);
    const age = Math.max(0, now - captured);
    const direction = vx * this.velocityX + vy * this.velocityY;
    const aligned = direction > 0.8 * oldSpeed * speed;
    // Only compensate recent, consistent translation. An old inference has
    // little predictive value, particularly when the hand can change direction.
    const ageAllowance = Math.min(20, age * 0.4);
    const horizon = Math.min(45, interval * 0.45) + ageAllowance;
    const freshness = Math.max(0, Math.min(1, (200 - age) / 80));
    const distance =
      aligned && interval < 240
        ? Math.min(
            Math.min(speed, oldSpeed) * horizon * freshness,
            palmLength * 0.13,
            0.012,
          )
        : 0;
    const leadX = distance ? (vx / speed) * distance : 0;
    const leadY = distance ? (vy / speed) * distance : 0;
    this.velocityX = vx;
    this.velocityY = vy;
    if (
      image === last.image &&
      world === last.world &&
      leadX === this.leadX &&
      leadY === this.leadY
    ) {
      // An unchanged observation must not restart the active transition.
      return;
    }

    // The previous curve can still move on the display tick that coincides
    // with a result. Advance by at most one frame before retargeting it.
    const stopped = image === last.image && world === last.world;
    const from =
      stopped || direction < 0
        ? this.shown
        : (this.sample(Math.min(now, this.displayedAt + 1000 / 60)) ??
          this.shown);
    this.leadX = leadX;
    this.leadY = leadY;
    this.observed = { image, world, handedness: pose.handedness };
    from.image.forEach((p, i) => Object.assign(this.fromImage[i], p));
    from.world?.forEach((p, i) => Object.assign(this.fromWorld[i], p));
    this.transitionStart = now;
    // When XR delivers only a dozen display frames per second, a slower
    // observation still needs two display ticks to reach its measured pose.
    const maxTransition = Math.max(96, Math.min(160, interval * 0.2));
    this.duration = stopped
      ? Math.min(28, interval)
      : Math.max(12, Math.min(maxTransition, interval * 0.88));
    this.correctionDuration =
      interval < 240
        ? Math.max(12, this.duration - Math.min(age, this.duration * 0.65))
        : this.duration;
    this.leadAtReceipt = Math.min(0.8, age / horizon);
    this.displayPose.world = world ? this.displayWorld : undefined;
    this.displayPose.handedness = pose.handedness;
  }

  sample(now: number): HandPose | undefined {
    if (!this.observed || !this.moving) return;
    const elapsed = Math.max(0, now - this.transitionStart);
    const t = Math.min(1, elapsed / this.duration);
    // Correct an already-aged measurement promptly. Keep a small residual
    // moving for the rest of the interval so fingers flex between observations.
    const correction = Math.min(1, elapsed / this.correctionDuration);
    const measured = 0.85 * correction + 0.15 * t;
    const lead = t + (correction - t) * this.leadAtReceipt;
    blendPoints(
      this.fromImage,
      this.observed.image,
      this.displayImage,
      measured,
      this.leadX * lead,
      this.leadY * lead,
    );
    if (this.observed.world)
      blendPoints(
        this.fromWorld,
        this.observed.world,
        this.displayWorld,
        measured,
      );
    if (t === 1) this.duration = 0;
    this.displayedAt = now;
    this.shown = this.displayPose;
    return this.shown;
  }
}
