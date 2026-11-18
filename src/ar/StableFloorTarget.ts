import { Vector3 } from "three";

// A real floor observation is required to acquire a target. Once acquired,
// its world position stays useful through a short gap in surface hit tests.
const acquireMs = 180;
const maxSampleGapMs = 250;
const holdMs = 600;

export class StableFloorTarget {
  private readonly position = new Vector3();
  private readonly seed = new Vector3();
  private confirmedAt = -Infinity;
  private seedSince = -Infinity;
  private seedSeenAt = -Infinity;
  /** True when this frame's observed surface belongs to the displayed target. */
  updated = false;

  reset() {
    this.updated = false;
    this.confirmedAt = this.seedSince = this.seedSeenAt = -Infinity;
  }

  targetAt(now: number): Vector3 | null {
    return now - this.confirmedAt <= holdMs ? this.position : null;
  }

  observe(point: Vector3 | null, now: number): Vector3 | null {
    this.updated = false;
    if (!point) return this.targetAt(now);
    const current = this.targetAt(now);
    if (
      current &&
      Math.abs(current.y - point.y) <= 0.12 &&
      current.distanceToSquared(point) <= 0.35 ** 2
    ) {
      // Keep pointer smoothing consistent across camera frame rates.
      const alpha = 1 - Math.exp(-(now - this.confirmedAt) / 55);
      current.lerp(point, alpha);
    } else {
      if (
        now - this.seedSeenAt > maxSampleGapMs ||
        this.seed.distanceToSquared(point) > 0.1 ** 2
      ) {
        this.seed.copy(point);
        this.seedSince = now;
      }
      this.seedSeenAt = now;
      if (now - this.seedSince < acquireMs) return current;
      this.position.copy(point);
    }
    this.updated = true;
    this.confirmedAt = now;
    this.seedSeenAt = -Infinity;
    return this.position;
  }
}
