import {
  clamp,
  readGesture,
  type BallKind,
  type Sample,
} from "../game/encounter";
import { grip, metricPinchGap, type HandBallView } from "./handBall";
import { maxHandGapMs, type HandPose } from "./handMotion";
import type { HandPoint } from "./riggedHand";
import { ForwardFlick } from "./forwardFlick";

export type CatchMotion = NonNullable<ReturnType<typeof readGesture>>;
export interface CatchTarget {
  kind: BallKind;
  x: number;
  y: number;
  radiusPx: number;
}
export interface CatchWorld {
  targets(width: number, height: number): readonly CatchTarget[];
  magnet?(kind: BallKind | null, x: number, y: number, strength: number): void;
  view?(width: number, height: number): CatchTarget | null;
  grab(
    kind: BallKind,
    x: number,
    y: number,
    radiusFraction?: number,
  ): boolean | void;
  move(x: number, y: number, radiusFraction?: number): void;
  release(
    x: number,
    y: number,
    motion: CatchMotion | null,
    radiusFraction?: number,
  ): void;
  cancel(): void;
}

// Widely spaced camera observations still provide an average velocity. Beyond
// this interval the intervening movement is too uncertain to launch a ball.
const flickWindow = 650;
const palmJoints = [0, 5, 9, 13, 17];
type Grip = NonNullable<ReturnType<typeof grip>>;

function palmSample(
  points: readonly HandPoint[],
  t: number,
  width: number,
  height: number,
): Sample {
  let x = 0,
    y = 0;
  for (const i of palmJoints) {
    x += points[i].x;
    y += points[i].y;
  }
  return {
    x: x / palmJoints.length,
    y: y / palmJoints.length,
    t,
    angle: Math.atan2(
      (points[9].y - points[0].y) * height,
      (points[9].x - points[0].x) * width,
    ),
  };
}

export class CatchGesture {
  private held?: BallKind;
  private radiusFraction = 0;
  private nearby?: BallKind;
  private sawOpen = false;
  private missing = 0;
  private pinchGap = 0;
  private recent?: { motion: CatchMotion; end: Sample };
  private readonly forward = new ForwardFlick();
  private votes = 0;
  private hand?: string;
  private lastCapture = -Infinity;
  private history: Sample[] = [];
  private anchor?: Grip;
  private opening?: {
    x: number;
    y: number;
    t: number;
    motion: CatchMotion | null;
  };

  constructor(private readonly world: CatchWorld) {}

  get holding() {
    return this.held !== undefined;
  }

  observe(
    pose: HandPose,
    width: number,
    height: number,
    time: number,
  ): boolean {
    if (!Number.isFinite(time) || time <= this.lastCapture) return false;
    const previous = this.held;
    if (
      (this.hand && pose.handedness && pose.handedness !== this.hand) ||
      time - this.lastCapture > maxHandGapMs
    ) {
      this.lose();
    } else if (time - this.lastCapture > flickWindow) {
      this.history = [];
      this.recent = undefined;
    }
    this.lastCapture = time;
    this.hand = pose.handedness ?? this.hand;
    const measured = grip(pose.image, width, height);
    if (!measured) {
      this.miss();
      return previous !== this.held;
    }
    this.missing = 0;
    const depth = metricPinchGap(pose.world);
    const sample = palmSample(pose.image, time, width, height);
    if (this.held) {
      this.forward.record(pose.image, width, height, time);
      this.carry(measured, sample, depth, width, height);
    } else if (this.approach(measured, depth, width, height)) {
      this.history = [sample];
      this.forward.reset();
      this.forward.record(pose.image, width, height, time);
    }
    return previous !== this.held;
  }

  private approach(
    measured: Grip,
    depth: number | undefined,
    width: number,
    height: number,
  ) {
    const short = Math.min(width, height);
    // A small or distant ball still has a comfortable reach area. The larger
    // exit radius avoids flickering cues on the edge of the magnetic field.
    const allowance = clamp(
      Math.max(short * 0.16, measured.palm * 0.9),
      36,
      short * 0.24,
    );
    let best: CatchTarget | undefined;
    let nearest = Infinity;
    for (const item of this.world.targets(width, height)) {
      const distance = Math.hypot(
        (measured.x - item.x) * width,
        (measured.y - item.y) * height,
      );
      const reach =
        item.radiusPx +
        allowance +
        (item.kind === this.nearby ? short * 0.045 : 0);
      if (item.radiusPx > 0 && distance <= reach && distance < nearest) {
        best = item;
        nearest = distance;
      }
    }
    if (!best) {
      this.clearMagnet();
      return false;
    }
    if (this.nearby !== best.kind) {
      this.votes = 0;
      this.sawOpen = false;
    }
    this.nearby = best.kind;
    const strength = clamp(
      1 - nearest / (best.radiusPx + allowance + short * 0.045),
      0,
      1,
    );
    this.world.magnet?.(best.kind, measured.x, measured.y, strength);
    const closed = measured.gap <= 0.5 && (depth === undefined || depth <= 0.7);
    if (!closed) {
      this.votes = 0;
      if (measured.gap >= 0.6 || (depth !== undefined && depth > 0.74))
        this.sawOpen = true;
      return false;
    }
    // An already-pinched approach takes two nearby observations. An observed
    // open-to-closed transition while hovering can attach at once.
    if (++this.votes < 2 && !this.sawOpen) return false;
    const radius = best.radiusPx / short;
    if (this.world.grab(best.kind, measured.x, measured.y, radius) === false)
      return false;
    this.held = best.kind;
    this.radiusFraction = radius;
    this.anchor = measured;
    this.pinchGap = measured.gap;
    this.clearMagnet();
    return true;
  }

  private carry(
    measured: Grip,
    sample: Sample,
    depth: number | undefined,
    width: number,
    height: number,
  ) {
    const previous = this.history.at(-1);
    const short = Math.min(width, height);
    // Compare with this hand's actual pinch so a relaxed grasp doesn't need
    // the same opening excursion as tightly touching fingertips.
    this.pinchGap = Math.min(this.pinchGap, measured.gap);
    const separated =
      measured.gap >= 0.32 && measured.gap - this.pinchGap >= 0.14;
    const depthAgrees = depth === undefined || depth >= 0.32;
    this.history.push(sample);
    this.history = this.history
      .filter((p) => sample.t - p.t <= flickWindow + 200)
      .slice(-54);
    // Classify physical travel in short-side units on both axes. Restore
    // width/s and height/s for the world's release ray.
    const scaled = this.history.map((p) => ({
      ...p,
      x: (p.x * width) / short,
      y: (p.y * height) / short,
    }));
    const measuredMotion = readGesture(scaled, 1, flickWindow);
    let motion: CatchMotion | null = null;
    if (measuredMotion && measuredMotion.speed >= 0.24 && previous) {
      motion = {
        ...measuredMotion,
        vx: (measuredMotion.vx * short) / width,
        vy: (measuredMotion.vy * short) / height,
      };
      if (
        Math.hypot(
          (sample.x - previous.x) * width,
          (sample.y - previous.y) * height,
        ) >= 2
      )
        this.recent = { motion, end: sample };
    }
    if (!motion && this.recent && sample.t - this.recent.end.t <= 260) {
      const d = Math.hypot(
        (sample.x - this.recent.end.x) * width,
        (sample.y - this.recent.end.y) * height,
      );
      if (d <= Math.max(short * 0.13, measured.palm * 0.7))
        motion = this.recent.motion;
    }
    motion ??= this.forward.motion(sample.t);
    const openingNow =
      (separated && motion && depthAgrees) ||
      measured.gap >= 0.59 ||
      (measured.gap >= 0.43 && depth !== undefined && depth >= 0.69);
    if (!openingNow) {
      this.votes = 0;
      this.opening = undefined;
      this.anchor = measured;
      return;
    }
    // Finger separation moves the pinch midpoint even on a still palm. Aim
    // from the last closed grip transported with the measured palm instead.
    this.opening ??= {
      x: previous ? this.anchor!.x + sample.x - previous.x : measured.x,
      y: previous ? this.anchor!.y + sample.y - previous.y : measured.y,
      t: sample.t,
      motion,
    };
    this.votes++;
    if (this.votes < 2 && !(depthAgrees && separated)) return;
    const { x, y, t, motion: release } = this.opening;
    this.world.release(
      x,
      y,
      sample.t - t <= flickWindow ? release : null,
      this.radiusFraction,
    );
    this.held = this.anchor = this.opening = this.recent = undefined;
    this.history = [];
    this.votes = 0;
    this.forward.reset();
  }

  present(
    image: readonly HandPoint[] | undefined,
    width: number,
    height: number,
  ): HandBallView | undefined {
    if (!this.held || !this.anchor || width <= 0 || height <= 0) return;
    const shown = (image && grip(image, width, height)) || this.anchor;
    this.world.move(shown.x, shown.y, this.radiusFraction);
    const visible = this.world.view?.(width, height);
    return {
      x: visible?.x ?? shown.x,
      y: visible?.y ?? shown.y,
      radiusPx:
        visible?.radiusPx ?? this.radiusFraction * Math.min(width, height),
      held: true,
      kind: this.held,
    };
  }

  private clearMagnet() {
    if (this.nearby) this.world.magnet?.(null, 0, 0, 0);
    this.nearby = undefined;
    this.sawOpen = false;
    this.votes = 0;
  }

  miss(): void {
    this.missing++;
    this.forward.miss();
    // Never bridge absent positions when estimating velocity. A recently
    // measured flick may survive one miss if the hand reappears nearby.
    this.history = [];
    if (this.missing > 1) {
      this.recent = this.opening = undefined;
      this.forward.reset();
      this.clearMagnet();
    }
  }

  lose(): void {
    if (this.held) this.world.cancel();
    this.clearMagnet();
    this.held =
      this.hand =
      this.anchor =
      this.opening =
      this.recent =
        undefined;
    this.history = [];
    this.lastCapture = -Infinity;
    this.missing = 0;
    this.forward.reset();
  }
}
