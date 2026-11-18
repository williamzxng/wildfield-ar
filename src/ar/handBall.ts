import { clamp, type BallKind } from "../game/encounter";
import { pinchSettings } from "../input/hand";
import type { HandPose } from "./handMotion";
import type { HandPoint } from "./riggedHand";
import { palmHold } from "./palmHold";

export interface HandBallView {
  x: number;
  y: number;
  radiusPx: number;
  held: boolean;
  kind?: BallKind;
  /** Glove-space depth in CSS pixels, positive toward the camera. */
  depth?: number;
}

export function grip(
  image: readonly HandPoint[],
  width: number,
  height: number,
) {
  if (image.length !== 21 || width <= 0 || height <= 0) return;
  const distance = (a: number, b: number) =>
    Math.hypot(
      (image[a].x - image[b].x) * width,
      (image[a].y - image[b].y) * height,
    );
  const palm = Math.max(distance(0, 9), distance(5, 17));
  const x = (image[4].x + image[8].x) / 2;
  const y = (image[4].y + image[8].y) / 2;
  const gap = distance(4, 8) / palm;
  if (palm >= 6 && [x, y, gap].every(Number.isFinite))
    return { palm, x, y, gap };
}

export function metricPinchGap(world?: readonly HandPoint[]) {
  if (world?.length !== 21) return;
  const distance = (a: number, b: number) =>
    Math.hypot(
      world[a].x - world[b].x,
      world[a].y - world[b].y,
      (world[a].z ?? 0) - (world[b].z ?? 0),
    );
  const palm = Math.max(distance(0, 9), distance(5, 17));
  const ratio = distance(4, 8) / palm;
  if (palm >= 0.008 && Number.isFinite(ratio)) return ratio;
}

export function pinchPosture(gap: number, depth?: number) {
  const close = pinchSettings.closeFractionOfPalm;
  if (
    gap > close + pinchSettings.releaseHysteresis ||
    (depth !== undefined && depth > 0.7)
  )
    return "open";
  if (gap < close && (depth === undefined || depth < 0.48)) return "closed";
  return "between";
}

/** The unheld capsule floats in view space. Only camera measurements may
 * change the grip; the display poses keep an attached ball with the glove. */
export class HandBall {
  private x = 0.5;
  private y = 0.61;
  private radiusFraction = 0.07;
  private radiusPerPalm = 0;
  private held = false;
  private pinching = false;
  private votes = 0;
  private hand?: string;

  miss(): void {
    this.votes = 0;
  }

  /** Call once for each real, camera-registered measured pose. */
  observe(pose: HandPose, width: number, height: number): boolean {
    const wasHeld = this.held;
    if (this.hand && pose.handedness && this.hand !== pose.handedness)
      this.lose();
    this.hand = pose.handedness ?? this.hand;
    const measured = grip(pose.image, width, height);
    if (!measured) {
      this.votes = 0;
      return wasHeld !== this.held;
    }
    const posture = pinchPosture(measured.gap, metricPinchGap(pose.world));
    const change = posture === (this.pinching ? "open" : "closed");
    this.votes = change ? this.votes + 1 : 0;
    if (this.votes < pinchSettings.confirmationFrames)
      return wasHeld !== this.held;
    this.votes = 0;
    this.pinching = !this.pinching;
    if (this.pinching) {
      const parked = this.present(undefined, width, height);
      const distance = Math.hypot(
        (measured.x - parked.x) * width,
        (measured.y - parked.y) * height,
      );
      // Include a small finger-pad allowance around the visible sphere.
      if (
        distance <=
        parked.radiusPx + Math.min(parked.radiusPx * 0.65, measured.palm * 0.21)
      ) {
        this.held = true;
        this.radiusPerPalm = parked.radiusPx / measured.palm;
      }
    } else {
      this.held = false;
    }
    return wasHeld !== this.held;
  }

  /** Called at display cadence. The ball keeps its last displayed position on release. */
  present(
    image: readonly HandPoint[] | undefined,
    width: number,
    height: number,
    world?: readonly HandPoint[],
    handedness = this.hand,
  ): HandBallView {
    const shortSide = Math.min(width, height);
    if (!(shortSide > 0))
      return { x: this.x, y: this.y, radiusPx: 0, held: this.held };
    const anchor = this.held && image ? grip(image, width, height) : undefined;
    if (anchor) {
      this.radiusFraction = clamp(
        (anchor.palm * this.radiusPerPalm) / shortSide,
        0.048,
        0.105,
      );
    }
    const radiusPx = Math.min(
      shortSide / 4,
      clamp(shortSide * this.radiusFraction, 18, 54),
    );
    let depth: number | undefined;
    if (anchor && image) {
      const seat = palmHold(image, width, height, radiusPx, handedness, world);
      this.x = seat.x;
      this.y = seat.y;
      depth = seat.depth;
    }
    if (!this.held) {
      const margin = radiusPx * 1.18;
      this.x = clamp(this.x, margin / width, 1 - margin / width);
      this.y = clamp(this.y, margin / height, 1 - margin / height);
    }
    return { x: this.x, y: this.y, radiusPx, held: this.held, depth };
  }

  lose(): void {
    this.held = this.pinching = false;
    this.votes = 0;
    this.hand = undefined;
  }
}
