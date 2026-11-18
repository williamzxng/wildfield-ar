import { clamp } from "../game/encounter";
import type { CatchMotion } from "./catchGesture";
import type { HandPoint } from "./riggedHand";

type PalmSize = { time: number; across: number; along: number };

/** A push along the viewing ray has little screen travel. Two perpendicular
 * palm spans shrinking together provide evidence of forward motion. Neither
 * span depends on the thumb or index fingertip opening up. */
export class ForwardFlick {
  private samples: PalmSize[] = [];
  private impulse?: PalmSize & { speed: number };

  reset() {
    this.samples = [];
    this.impulse = undefined;
  }

  miss() {
    this.samples = [];
  }

  record(
    image: readonly HandPoint[],
    width: number,
    height: number,
    time: number,
  ) {
    if (
      image.length !== 21 ||
      !(width > 0 && height > 0) ||
      !Number.isFinite(time)
    )
      return;
    const span = (a: number, b: number) =>
      Math.hypot(
        (image[a].x - image[b].x) * width,
        (image[a].y - image[b].y) * height,
      );
    const sample = { time, across: span(5, 17), along: span(0, 9) };
    if (!(sample.across >= 12 && sample.along >= 12)) return;
    const previous = this.samples.at(-1);
    if (previous && time <= previous.time) return;
    if (
      this.impulse &&
      sample.across > this.impulse.across * 1.09 &&
      sample.along > this.impulse.along * 1.09
    )
      this.impulse = undefined;
    this.samples = this.samples.filter((point) => time - point.time <= 340);
    if (
      previous &&
      sample.across < previous.across * 0.995 &&
      sample.along < previous.along * 0.995
    ) {
      for (const from of this.samples) {
        const dt = time - from.time;
        if (dt < 45) continue;
        const across = 1 - sample.across / from.across;
        const along = 1 - sample.along / from.along;
        const shrink = Math.min(across, along);
        const speed = (1000 * shrink) / dt;
        if (
          shrink >= 0.13 &&
          shrink <= 0.48 &&
          Math.abs(across - along) <= 0.1 &&
          speed >= 0.65
        ) {
          this.impulse = { ...sample, speed: clamp(speed, 0.65, 2.2) };
          break;
        }
      }
    }
    this.samples.push(sample);
  }

  motion(time: number): CatchMotion | null {
    const pulse = this.impulse;
    if (!pulse || time < pulse.time || time - pulse.time > 190) return null;
    return { vx: 0, vy: 0, speed: pulse.speed, style: "normal", spin: 0 };
  }
}
