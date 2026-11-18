import {
  clamp,
  readGesture,
  type BallKind,
  type Sample,
} from "../game/encounter";
import { pinchSettings } from "../input/hand";
import {
  grip,
  metricPinchGap,
  pinchPosture,
  type HandBallView,
} from "./handBall";
import { maxHandGapMs, type HandPose } from "./handMotion";
import type { HandPoint } from "./riggedHand";

export type CatchMotion = NonNullable<ReturnType<typeof readGesture>>;
export interface CatchTarget {
  kind: BallKind;
  x: number;
  y: number;
  radiusPx: number;
}
export interface CatchWorld {
  targets(width: number, height: number): readonly CatchTarget[];
  grab(kind: BallKind, x: number, y: number): boolean | void;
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
function heldRadius(palm: number, short: number) {
  return clamp(palm * 0.31, short * 0.046, Math.min(short * 0.106, 56));
}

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
  private pinching = false;
  private votes = 0;
  private hand?: string;
  private lastCapture = -Infinity;
  private history: Sample[] = [];
  private anchor?: { x: number; y: number; palm: number };
  private opening?: {
    x: number;
    y: number;
    t: number;
    motion: CatchMotion | null;
  };

  constructor(private readonly world: CatchWorld) {}

  observe(
    pose: HandPose,
    width: number,
    height: number,
    time: number,
  ): boolean {
    if (!Number.isFinite(time) || time <= this.lastCapture) return false;
    const previousKind = this.held;
    if (
      (this.hand && pose.handedness && pose.handedness !== this.hand) ||
      time - this.lastCapture > maxHandGapMs
    ) {
      this.lose();
    } else if (time - this.lastCapture > flickWindow) this.history = [];
    this.lastCapture = time;
    this.hand = pose.handedness ?? this.hand;
    const measured = grip(pose.image, width, height);
    if (!measured) {
      this.miss();
      return previousKind !== this.held;
    }

    const sample = palmSample(pose.image, time, width, height);
    const depthGap = metricPinchGap(pose.world);
    const posture = pinchPosture(measured.gap, depthGap);
    const transition = posture === (this.pinching ? "open" : "closed");
    this.votes = transition ? this.votes + 1 : 0;
    if (this.held && this.anchor) {
      if (posture === "open") {
        if (!this.opening) {
          // Finger separation moves the pinch midpoint even when the hand
          // is still. Carry the last grip offset with the measured palm.
          const last = this.history.at(-1);
          this.record(sample);
          const motion = readGesture(this.history, 1, flickWindow);
          this.opening = {
            x: this.anchor.x + (last ? sample.x - last.x : 0),
            y: this.anchor.y + (last ? sample.y - last.y : 0),
            t: time,
            motion: motion && motion.speed >= 0.48 ? motion : null,
          };
          // A deliberate flick can leave the camera before a second open
          // sample. Require observed palm travel and clearly separated tips.
          const from =
            this.history.find((p) => p.t < time && time - p.t <= 190) ?? last;
          const travel = from
            ? Math.hypot(
                (sample.x - from.x) * width,
                (sample.y - from.y) * height,
              )
            : 0;
          const open =
            depthGap === undefined
              ? measured.gap >= 0.88
              : measured.gap >= 0.62 && depthGap >= 0.58;
          if (
            open &&
            motion &&
            motion.speed >= 0.85 &&
            travel >= Math.max(18, measured.palm * 0.32)
          ) {
            this.votes = pinchSettings.confirmationFrames;
          }
        }
      } else {
        this.opening = undefined;
        this.anchor = measured;
        this.record(sample);
        const short = Math.min(width, height);
        this.world.move(
          measured.x,
          measured.y,
          heldRadius(measured.palm, short) / short,
        );
      }
    }
    if (this.votes < pinchSettings.confirmationFrames)
      return previousKind !== this.held;
    this.votes = 0;
    this.pinching = !this.pinching;
    if (this.pinching) {
      const allowance = clamp(measured.palm * 0.21, 12, 28);
      let best: CatchTarget | undefined;
      let nearest = Infinity;
      for (const target of this.world.targets(width, height)) {
        const distance = Math.hypot(
          (target.x - measured.x) * width,
          (target.y - measured.y) * height,
        );
        if (
          target.radiusPx > 0 &&
          distance < nearest &&
          distance <= target.radiusPx + allowance
        ) {
          best = target;
          nearest = distance;
        }
      }
      if (
        best &&
        this.world.grab(best.kind, measured.x, measured.y) !== false
      ) {
        this.held = best.kind;
        this.anchor = measured;
        this.history = [sample];
      }
    } else if (this.held && this.opening) {
      const { x, y, motion, t } = this.opening;
      const short = Math.min(width, height);
      const radiusFraction = heldRadius(this.anchor!.palm, short) / short;
      this.held = this.anchor = this.opening = undefined;
      this.history = [];
      this.world.release(
        x,
        y,
        time - t <= flickWindow ? motion : null,
        radiusFraction,
      );
    }
    return previousKind !== this.held;
  }

  private record(sample: Sample) {
    this.history.push(sample);
    this.history = this.history
      .filter((p) => sample.t - p.t <= flickWindow + 200)
      .slice(-54);
  }

  present(
    image: readonly HandPoint[] | undefined,
    width: number,
    height: number,
  ): HandBallView | undefined {
    if (!this.held || !this.anchor || width <= 0 || height <= 0) return;
    const shown = (image && grip(image, width, height)) || this.anchor;
    const short = Math.min(width, height);
    const radiusPx = heldRadius(shown.palm, short);
    return { x: shown.x, y: shown.y, radiusPx, held: true, kind: this.held };
  }

  miss(): void {
    this.votes = 0;
    this.opening = undefined;
    this.history = [];
  }

  lose(): void {
    if (this.held) this.world.cancel();
    this.held = this.hand = this.anchor = undefined;
    this.pinching = false;
    this.lastCapture = -Infinity;
    this.miss();
  }
}
