import {
  clamp,
  readGesture,
  type BallKind,
  type Sample,
} from "../game/encounter";
import type { HandBallView } from "./handBall";
import { grip, metricPinchGap } from "./handGrip";
import { maxHandGapMs, type HandPose } from "./handMotion";
import type { HandPoint } from "./riggedHand";
import { ForwardFlick } from "./forwardFlick";
import { palmHold } from "./palmHold";
import { fingerExtension } from "./fingerExtension";
import type { Quaternion } from "three";

export type CatchMotion = NonNullable<ReturnType<typeof readGesture>> & {
  forward?: boolean;
};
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
  move(
    x: number,
    y: number,
    radiusFraction?: number,
    palmRotation?: Quaternion,
  ): void;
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
  private pinchDepth?: number;
  private lastClosedAt = 0;
  private curledExtension = 1;
  private recent?: { motion: CatchMotion; end: Sample };
  private readonly forward = new ForwardFlick();
  private votes = 0;
  private hand?: string;
  private lastCapture = -Infinity;
  private history: Sample[] = [];
  private anchor?: ReturnType<typeof palmHold>;
  private opening?: {
    x: number;
    y: number;
    t: number;
    spread: number;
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
    const extension = fingerExtension(pose, width, height);
    const carrying = this.holding;
    const sample = palmSample(pose.image, time, width, height);
    if (
      !carrying &&
      !this.approach(measured, sample, depth, extension, width, height)
    )
      return previous !== this.held;
    this.anchor = palmHold(
      pose.image,
      width,
      height,
      this.radiusFraction * Math.min(width, height),
      this.hand,
      pose.world,
    );
    if (!carrying) {
      this.history = [sample];
      this.forward.reset();
      this.lastClosedAt = time;
      this.curledExtension = extension ?? 1;
    }
    this.forward.record(pose.image, width, height, time, pose.world);
    if (carrying) this.carry(measured, sample, depth, extension, width, height);
    return previous !== this.held;
  }

  private approach(
    measured: Grip,
    palm: Sample,
    depth: number | undefined,
    extension: number | undefined,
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
    let contactX = measured.x,
      contactY = measured.y;
    const fingerX = (measured.x - palm.x) * width;
    const fingerY = (measured.y - palm.y) * height;
    const spanSquared = Math.max(1, fingerX * fingerX + fingerY * fingerY);
    for (const item of this.world.targets(width, height)) {
      // A player sees a hand covering the ball whether it lies under the
      // pinching fingertips or the pad of the palm.
      const along = clamp(
        ((item.x - palm.x) * width * fingerX +
          (item.y - palm.y) * height * fingerY) /
          spanSquared,
        0,
        1,
      );
      const x = palm.x + along * (measured.x - palm.x);
      const y = palm.y + along * (measured.y - palm.y);
      const distance = Math.hypot((x - item.x) * width, (y - item.y) * height);
      const reach =
        item.radiusPx +
        allowance +
        (item.kind === this.nearby ? short * 0.045 : 0);
      if (item.radiusPx > 0 && distance <= reach && distance < nearest) {
        best = item;
        nearest = distance;
        contactX = x;
        contactY = y;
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
    this.world.magnet?.(best.kind, contactX, contactY, strength);
    const scoop = this.sawOpen && extension !== undefined && extension <= 0.36;
    const closed =
      scoop || (measured.gap <= 0.5 && (depth === undefined || depth <= 0.7));
    if (!closed) {
      this.votes = 0;
      if (
        (extension === undefined || extension >= 0.62) &&
        (measured.gap >= 0.6 || (depth !== undefined && depth > 0.74))
      )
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
    this.pinchGap = measured.gap;
    this.pinchDepth = depth;
    this.clearMagnet();
    return true;
  }

  private carry(
    measured: Grip,
    sample: Sample,
    depth: number | undefined,
    extension: number | undefined,
    width: number,
    height: number,
  ) {
    const previous = this.history.at(-1);
    const short = Math.min(width, height);
    const spread = Math.max(measured.gap, depth ?? 0);
    if (this.opening) {
      this.opening.spread = Math.max(this.opening.spread, spread);
      // The player can pick up with a tight pinch, relax, then take a much
      // looser grip. Rearm from that new grip after a real closing excursion.
      if (
        this.curledExtension > 0.48 &&
        measured.gap <= 0.5 &&
        (depth === undefined || depth <= 0.58) &&
        this.opening.spread - spread >= 0.17
      ) {
        this.pinchGap = measured.gap;
        this.pinchDepth = depth;
        this.opening = undefined;
        this.votes = 0;
      }
    }
    // Compare with this hand's actual pinch so a relaxed grasp doesn't need
    // the same opening excursion as tightly touching fingertips.
    this.pinchGap = Math.min(this.pinchGap, measured.gap);
    if (depth !== undefined)
      this.pinchDepth = Math.min(this.pinchDepth ?? depth, depth);
    const gapChange = measured.gap - this.pinchGap;
    const depthChange = depth === undefined ? 0 : depth - this.pinchDepth!;
    const openingTravel = Math.max(gapChange, depthChange);
    if (extension !== undefined)
      this.curledExtension = Math.min(this.curledExtension, extension);
    const wrapped = this.curledExtension <= 0.48;
    const uncurled =
      wrapped &&
      extension !== undefined &&
      extension >= 0.62 &&
      extension - this.curledExtension >= 0.24;
    if (
      wrapped
        ? extension !== undefined && extension <= this.curledExtension + 0.12
        : openingTravel <= 0.1
    )
      this.lastClosedAt = sample.t;
    const briskOpening =
      (uncurled && sample.t - this.lastClosedAt <= 230) ||
      openingTravel >= Math.max(0.19, (sample.t - this.lastClosedAt) * 0.0012);
    const separated = measured.gap >= 0.32 && gapChange >= 0.14;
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
    // A real push has a little image wobble, particularly as the wrist tilts.
    // Keep significant sideways sweeps, but give a measured depth impulse
    // precedence over that wobble.
    const push = this.forward.motion(sample.t, briskOpening);
    if (push) {
      const start = this.history.find((p) => sample.t - p.t <= 250)!;
      const travel = Math.hypot(
        (sample.x - start.x) * width,
        (sample.y - start.y) * height,
      );
      if (!motion || (motion.speed < 0.72 && travel < short * 0.075))
        motion = push;
    }
    // Lifting the ball produces real screen velocity. Relaxing only the thumb
    // during that lift is a grip adjustment. A screen-directed throw must
    // also open the long fingers; a measured depth thrust can use a pinch snap.
    if (
      extension !== undefined &&
      extension - this.curledExtension < 0.16 &&
      !motion?.forward
    )
      motion = push;
    const openedInDepth =
      !!push && depth !== undefined && depth >= 0.4 && depthChange >= 0.16;
    const openingNow = wrapped
      ? uncurled
      : (extension === undefined || extension >= 0.64) &&
        (openedInDepth ||
          (separated && depthAgrees) ||
          measured.gap >= 0.59 ||
          (measured.gap >= 0.43 && depth !== undefined && depth >= 0.69));
    if (!openingNow) {
      this.votes = 0;
      this.opening = undefined;
      return;
    }
    // Opening the fingers leaves the palm socket at the same physical point.
    this.opening ??= {
      x: this.anchor!.x,
      y: this.anchor!.y,
      t: sample.t,
      spread,
      motion,
    };
    // Finger opening can arrive one inference before forward extension. Give
    // that next frame a chance to launch a pending, otherwise still release.
    if (!this.opening.motion && push && sample.t - this.opening.t <= 280)
      this.opening.motion = push;
    this.votes++;
    if (
      !this.opening.motion ||
      sample.t - this.opening.t > flickWindow ||
      (this.votes < 2 &&
        !(uncurled || (depthAgrees && (separated || openedInDepth))))
    )
      return;
    const { x, y, motion: release } = this.opening;
    this.world.release(x, y, release, this.radiusFraction);
    this.held = this.anchor = this.opening = this.recent = undefined;
    this.history = [];
    this.votes = 0;
    this.forward.reset();
  }

  present(
    image: readonly HandPoint[] | undefined,
    width: number,
    height: number,
    world?: readonly HandPoint[],
    handedness = this.hand,
  ): HandBallView | undefined {
    if (!this.held || !this.anchor || width <= 0 || height <= 0) return;
    const shown =
      image?.length === 21
        ? palmHold(
            image,
            width,
            height,
            this.radiusFraction * Math.min(width, height),
            handedness,
            world,
          )
        : this.anchor;
    this.world.move(shown.x, shown.y, this.radiusFraction, shown.rotation);
    const visible = this.world.view?.(width, height);
    return {
      x: visible?.x ?? shown.x,
      y: visible?.y ?? shown.y,
      depth: shown.depth,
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
