import { clamp, type BallKind } from "../game/encounter";
import { CatchGesture } from "./catchGesture";
import type { HandPose } from "./handMotion";
import type { HandPoint } from "./riggedHand";
import { Euler, Quaternion } from "three";
import { followPalm } from "./palmHold";

export interface HandBallView {
  x: number;
  y: number;
  radiusPx: number;
  mask?: {
    x: number;
    y: number;
    majorPx: number;
    minorPx: number;
    angle: number;
  };
  held: boolean;
  kind?: BallKind;
  /** Glove-space depth in CSS pixels, positive toward the camera. */
  depth?: number;
  rotation?: Quaternion;
}

/** The practice ball uses the encounter grip. With no grounded target,
 * a release parks it where it was last shown for another pickup. */
export class HandBall {
  private x = 0.5;
  private y = 0.61;
  private parkedRadiusFraction?: number;
  private readonly rotation = new Quaternion().setFromEuler(
    new Euler(0.08, -0.18, -0.12),
  );
  private gripOffset?: Quaternion;
  private readonly gesture = new CatchGesture({
    targets: (width, height) => [
      { ...this.parked(width, height), kind: "standard" },
    ],
    grab: () => {
      this.gripOffset = undefined;
      return true;
    },
    move: (x, y, radiusFraction, palm) => {
      this.x = x;
      this.y = y;
      this.parkedRadiusFraction = radiusFraction;
      if (palm)
        this.gripOffset = followPalm(this.rotation, palm, this.gripOffset);
    },
    release: () => {},
    cancel: () => {},
  });

  get holding() {
    return this.gesture.holding;
  }

  observe(
    pose: HandPose,
    width: number,
    height: number,
    time = performance.now(),
  ) {
    return this.gesture.observe(pose, width, height, time);
  }

  present(
    image: readonly HandPoint[] | undefined,
    width: number,
    height: number,
    world?: readonly HandPoint[],
    handedness?: string,
  ): HandBallView {
    const view = this.gesture.present(image, width, height, world, handedness);
    return view
      ? { ...view, rotation: this.rotation }
      : this.parked(width, height);
  }

  private parked(width: number, height: number): HandBallView {
    const short = Math.min(width, height);
    const radiusPx =
      short <= 0
        ? 0
        : this.parkedRadiusFraction !== undefined
          ? this.parkedRadiusFraction * short
          : Math.min(short / 4, clamp(short * 0.07, 18, 54));
    if (radiusPx) {
      const margin = radiusPx * 1.18;
      this.x = clamp(this.x, margin / width, 1 - margin / width);
      this.y = clamp(this.y, margin / height, 1 - margin / height);
    }
    return {
      x: this.x,
      y: this.y,
      radiusPx,
      held: false,
      rotation: this.rotation,
    };
  }

  miss() {
    this.gesture.miss();
  }
  lose() {
    this.gesture.lose();
  }
}
