import {
  clamp,
  readGesture,
  type BallKind,
  type Sample,
} from "../game/encounter";
import type { HandBallView } from "./handBall";
import { grip, metricPinchGap, palmBallRadius } from "./handGrip";
import { maxHandGapMs, type HandPose } from "./handMotion";
import type { HandPoint } from "./riggedHand";
import { ForwardFlick } from "./forwardFlick";
import { palmHold } from "./palmHold";
import { fingerExtension } from "./fingerExtension";
import type { Quaternion } from "three";

export type CatchMotion = NonNullable<ReturnType<typeof readGesture>> & {
  forward?: boolean;
  aimed?: boolean;
};
type ScreenPoint = { x: number; y: number };
export interface CatchTarget {
  kind: BallKind;
  x: number;
  y: number;
  radiusPx: number;
  mask?: HandBallView["mask"];
  gripProgress?: number;
}
export interface CatchWorld {
  targets(width: number, height: number): readonly CatchTarget[];
  creatureTarget?(): ScreenPoint | null;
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
type PalmSample = Sample & {
  wristX: number;
  wristY: number;
  rotation?: Quaternion;
  target?: ScreenPoint | null;
  extension?: number;
  gap: number;
};

function palmSample(
  points: readonly HandPoint[],
  t: number,
  width: number,
  height: number,
  gap: number,
  extension?: number,
): PalmSample {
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
    wristX: points[0].x,
    wristY: points[0].y,
    gap,
    extension,
    angle: Math.atan2(
      (points[9].y - points[0].y) * height,
      (points[9].x - points[0].x) * width,
    ),
  };
}

// On a short throw the hand may barely change apparent size. Compare hand
// travel with the creature's projection so panning the phone cannot aim a throw.
function motionTowardTarget(
  from: PalmSample,
  tail: PalmSample,
  to: PalmSample,
  width: number,
  height: number,
  palm: number,
): CatchMotion | undefined {
  if (!from.target || !to.target) return;
  const tx = (from.target.x - from.x) * width,
    ty = (from.target.y - from.y) * height;
  const distance = Math.hypot(tx, ty);
  if (distance < 5) return;
  const x = (to.x - from.x) * width,
    y = (to.y - from.y) * height;
  const travel = Math.hypot(x, y);
  const along = (x * tx + y * ty) / distance;
  const wx = (to.wristX - from.wristX) * width,
    wy = (to.wristY - from.wristY) * height;
  const shared = Math.min(along, (wx * tx + wy * ty) / distance);
  const dt = (to.t - from.t) / 1000,
    short = Math.min(width, height);
  const threshold = Math.max(6, short * 0.018, Math.min(14, palm * 0.09));
  const remaining = Math.hypot(
    (to.target.x - to.x) * width,
    (to.target.y - to.y) * height,
  );
  const recent =
    ((to.x - tail.x) * width * tx + (to.y - tail.y) * height * ty) / distance;
  if (
    shared < threshold ||
    along < travel * 0.76 ||
    distance - remaining < threshold * 0.65 ||
    recent < 1.5 ||
    shared < travel * 0.6 ||
    shared / dt < short * 0.085 ||
    rotationDominates(from, to, width, height, palm)
  )
    return;
  return {
    vx: x / width / dt,
    vy: y / height / dt,
    speed: Math.max(0.82, travel / short / dt),
    spin: 0,
    style: "normal",
    aimed: true,
  };
}

function loosenedGrip(from: PalmSample, to: PalmSample, settledPinch: boolean) {
  if (
    to.extension !== undefined &&
    from.extension !== undefined &&
    to.extension >= 0.34 &&
    to.extension - from.extension >= 0.18
  )
    return true;
  // A pickup lift often shifts just the thumb. Allow a pinch release once
  // the ball has settled, with long fingers visibly free and a fresh separation.
  return (
    settledPinch &&
    (to.extension === undefined || to.extension >= 0.62) &&
    from.gap <= 0.48 &&
    to.gap >= 0.4 &&
    to.gap - from.gap >= 0.18
  );
}

// Turning about the wrist moves the knuckles; turning around the middle of
// the palm moves the wrist. A translational throw moves both in one direction.
function rotationDominates(
  from: PalmSample,
  to: PalmSample,
  width: number,
  height: number,
  palm: number,
) {
  if (!from.rotation || !to.rotation) return false;
  const angle = from.rotation.angleTo(to.rotation);
  const dx = (to.x - from.x) * width,
    dy = (to.y - from.y) * height;
  const distance = Math.hypot(dx, dy);
  const wx = (to.wristX - from.wristX) * width,
    wy = (to.wristY - from.wristY) * height;
  // A turn can move the knuckles fast enough to resemble a lateral sweep
  // within one camera interval while the wrist stays planted.
  if (
    angle < 0.29 &&
    !(angle >= 0.09 && distance > 3 && Math.hypot(wx, wy) < 0.4 * distance)
  )
    return false;
  const sharedTravel = Math.min(
    distance,
    (dx * wx + dy * wy) / Math.max(1, distance),
  );
  return sharedTravel < Math.max(12, 0.85 * angle * palm);
}

export class CatchGesture {
  private held?: BallKind;
  private groundRadiusFraction = 0;
  private heldRadiusFraction = 0;
  private nearby?: BallKind;
  private lastOpenAt = -Infinity;
  private pinchedApproachAt = -Infinity;
  private closing?: Sample;
  private missing = 0;
  private pinchGap = 0;
  private pinchDepth?: number;
  private lastClosedAt = 0;
  private pickedUpAt = -Infinity;
  private curledExtension = 1;
  private recent?: { motion: CatchMotion; end: Sample };
  private readonly forward = new ForwardFlick();
  private votes = 0;
  private hand?: string;
  private lastCapture = -Infinity;
  private history: PalmSample[] = [];
  private previousPalm?: PalmSample;
  private anchor?: ReturnType<typeof palmHold>;
  private displayedRotation?: Quaternion;
  private opening?: {
    x: number;
    y: number;
    t: number;
    spread: number;
    brisk: boolean;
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
    const sample = palmSample(
      pose.image,
      time,
      width,
      height,
      depth ?? measured.gap,
      extension,
    );
    if (
      !carrying &&
      [0, 4, 5, 8, 9, 17].some((i) => {
        const { x, y } = pose.image[i];
        return !(x >= 0 && x <= 1 && y >= 0 && y <= 1);
      })
    ) {
      this.clearMagnet();
      this.pinchedApproachAt = -Infinity;
      return false;
    }
    if (
      !carrying &&
      !this.approach(measured, sample, depth, extension, width, height)
    )
      return previous !== this.held;
    const short = Math.min(width, height);
    this.heldRadiusFraction = Math.max(
      this.groundRadiusFraction,
      palmBallRadius(pose.image, width, height, pose.world) / short,
    );
    this.anchor = palmHold(
      pose.image,
      width,
      height,
      this.heldRadiusFraction * short,
      this.hand,
      pose.world,
      carrying ? this.anchor?.rotation : undefined,
    );
    if (!carrying) {
      this.displayedRotation = undefined;
      this.history = [sample];
      this.forward.reset();
      this.pickedUpAt = time;
      this.lastClosedAt = time;
      this.curledExtension = extension ?? 1;
    }
    sample.rotation = this.anchor.rotation;
    sample.target = this.world.creatureTarget?.();
    this.forward.record(
      pose.image,
      width,
      height,
      time,
      pose.world,
      sample.rotation,
    );
    if (carrying) this.carry(measured, sample, depth, extension, width, height);
    this.previousPalm = sample;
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
      if (measured.gap <= 0.42 && (depth === undefined || depth <= 0.5))
        this.pinchedApproachAt = palm.t;
      else this.pinchedApproachAt = -Infinity;
      return false;
    }
    if (this.nearby !== best.kind) {
      this.votes = 0;
      this.lastOpenAt = -Infinity;
      this.closing = undefined;
    }
    this.nearby = best.kind;
    const strength = clamp(
      1 - nearest / (best.radiusPx + allowance + short * 0.045),
      0,
      1,
    );
    this.world.magnet?.(best.kind, contactX, contactY, strength);
    const wasOpen = palm.t - this.lastOpenAt <= 1000;
    const scoop = wasOpen && extension !== undefined && extension <= 0.36;
    const tight =
      measured.gap <= 0.23 && (depth === undefined || depth <= 0.38);
    const relaxed =
      measured.gap <= 0.46 && (depth === undefined || depth <= 0.56);
    const approached = palm.t - this.pinchedApproachAt <= 1000;
    if (!scoop && !tight && !(relaxed && (wasOpen || approached))) {
      this.closing = undefined;
      if (
        (extension === undefined || extension >= 0.62) &&
        (measured.gap >= 0.64 || (depth !== undefined && depth > 0.74))
      )
        this.lastOpenAt = palm.t;
      return false;
    }
    // A stable local closing confirms a grab. A loose hand crossing the
    // target is only a reach. An already-pinched approach can pause to pick up.
    const tolerance = clamp(measured.palm * 0.23, 8, short * 0.055);
    if (
      !this.closing ||
      Math.hypot(
        (palm.x - this.closing.x) * width,
        (palm.y - this.closing.y) * height,
      ) > tolerance
    )
      this.closing = palm;
    const dwell = wasOpen ? 32 : tight ? 55 : 150;
    if (palm.t - this.closing.t < dwell) return false;
    const radius = best.radiusPx / short;
    if (this.world.grab(best.kind, measured.x, measured.y, radius) === false)
      return false;
    this.held = best.kind;
    this.groundRadiusFraction = radius;
    this.pinchedApproachAt = -Infinity;
    this.pinchGap = measured.gap;
    this.pinchDepth = depth;
    this.clearMagnet();
    return true;
  }

  private carry(
    measured: Grip,
    sample: PalmSample,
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
    // A sparse camera may see the grip and the fully open hand on successive
    // readings. Attribute a small push only to the opening edge or its next
    // observation; an already-open hand must not turn later jitter into a throw.
    const sinceClosed = sample.t - this.lastClosedAt;
    const nextAfterGrip =
      this.previousPalm?.t === this.lastClosedAt && sinceClosed <= 350;
    const briskOpening = this.opening
      ? this.opening.brisk &&
        this.votes === 1 &&
        sample.t - this.opening.t <= 350
      : (uncurled && (sinceClosed <= 230 || nextAfterGrip)) ||
        openingTravel >= Math.max(0.19, sinceClosed * 0.0012);
    const separated = measured.gap >= 0.32 && gapChange >= 0.14;
    const depthAgrees = depth === undefined || depth >= 0.32;
    const inspecting =
      (this.previousPalm &&
        sample.t - this.previousPalm.t <= flickWindow &&
        rotationDominates(
          this.previousPalm,
          sample,
          width,
          height,
          measured.palm,
        )) ||
      this.history.some(
        (p) =>
          sample.t - p.t <= 230 &&
          rotationDominates(p, sample, width, height, measured.palm),
      );
    if (inspecting) {
      this.history = [];
      this.recent = undefined;
      if (!this.forward.motion(sample.t, briskOpening)) {
        this.forward.discardTurn();
        if (this.opening) this.opening.motion = null;
      } else if (this.opening?.motion && !this.opening.motion.forward)
        this.opening.motion = null;
    }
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
    const assisted = inspecting
      ? undefined
      : this.openingFlick(sample, width, height, measured.palm);
    const openingNow = wrapped
      ? uncurled
      : (extension === undefined || extension >= 0.64) &&
        (openedInDepth ||
          (separated && depthAgrees) ||
          measured.gap >= 0.59 ||
          (measured.gap >= 0.43 && depth !== undefined && depth >= 0.69));
    if (
      assisted &&
      (!openingNow ||
        !motion ||
        this.opening ||
        (assisted.aimed && motion.speed < 0.85))
    ) {
      this.release(this.anchor!.x, this.anchor!.y, assisted);
      return;
    }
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
      brisk: briskOpening,
      motion,
    };
    // Finger opening can arrive one inference before forward extension. Give
    // that next frame a chance to launch a pending, otherwise still release.
    if (
      !this.opening.motion &&
      push &&
      (sample.t - this.opening.t <= 280 ||
        (this.votes === 1 && sample.t - this.opening.t <= 400))
    )
      this.opening.motion = push;
    this.votes++;
    if (
      !this.opening.motion ||
      (inspecting && this.votes < 2) ||
      sample.t - this.opening.t > flickWindow ||
      (this.votes < 2 &&
        !(uncurled || (depthAgrees && (separated || openedInDepth))))
    )
      return;
    const { x, y, motion: release } = this.opening;
    this.release(x, y, release);
  }

  private openingFlick(
    sample: PalmSample,
    width: number,
    height: number,
    palm: number,
  ) {
    // One observation can show the fingers opening before the push. Once
    // several samples have shown an open hand, a later reach is a new action.
    const earlier = this.history.at(-3);
    const push = this.forward.motion(sample.t, true);
    for (const from of this.history) {
      const dt = sample.t - from.t;
      const settledPinch = from.t - this.pickedUpAt >= 210;
      if (dt < 24 || dt > 320 || !loosenedGrip(from, sample, settledPinch))
        continue;
      const tail = earlier && earlier.t > from.t ? earlier : from;
      if (loosenedGrip(from, tail, settledPinch)) continue;
      const toward = motionTowardTarget(
        from,
        tail,
        sample,
        width,
        height,
        palm,
      );
      if (toward || push) return toward ?? push;
    }
  }

  private release(x: number, y: number, release: CatchMotion) {
    this.world.release(x, y, release, this.heldRadiusFraction);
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
    const short = Math.min(width, height);
    const radius =
      image?.length === 21
        ? Math.max(
            this.groundRadiusFraction * short,
            palmBallRadius(image, width, height, world),
          )
        : this.heldRadiusFraction * short;
    const shown =
      image?.length === 21
        ? palmHold(
            image,
            width,
            height,
            radius,
            handedness,
            world,
            this.displayedRotation ?? this.anchor.rotation,
          )
        : this.anchor;
    this.displayedRotation = shown.rotation;
    this.world.move(shown.x, shown.y, radius / short, shown.rotation);
    const visible = this.world.view?.(width, height);
    const radiusPx = visible?.radiusPx ?? radius;
    let depth = shown.depth;
    if (image?.length === 21 && Math.abs(radiusPx - radius) > 0.5)
      depth = palmHold(
        image,
        width,
        height,
        radiusPx,
        handedness,
        world,
        shown.rotation,
      ).depth;
    // While it travels from the floor to the hand, the ball starts behind the palm.
    depth -= (1 - (visible?.gripProgress ?? 1)) * radius * 3;
    return {
      x: visible?.x ?? shown.x,
      y: visible?.y ?? shown.y,
      depth,
      radiusPx,
      mask: visible?.mask,
      held: true,
      kind: this.held,
    };
  }

  private clearMagnet() {
    if (this.nearby) this.world.magnet?.(null, 0, 0, 0);
    this.nearby = undefined;
    this.closing = undefined;
    this.lastOpenAt = -Infinity;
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
    this.previousPalm = undefined;
    this.pinchedApproachAt = -Infinity;
    this.missing = 0;
    this.forward.reset();
  }
}
