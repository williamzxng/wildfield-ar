import { clamp } from "../game/encounter";
import type { CatchMotion } from "./catchGesture";
import type { HandPoint } from "./riggedHand";
import type { Quaternion } from "three";

type PalmSize = {
  time: number;
  across: number;
  along: number;
  diagonal: number;
  indexDiagonal: number;
  ringDiagonal: number;
  wristSpans: number[];
  knuckleDepthSpan: number;
  rotation?: Quaternion;
};
type Span = "across" | "along" | "diagonal" | "indexDiagonal" | "ringDiagonal";
const palmSpans: readonly Span[] = [
  "across",
  "along",
  "diagonal",
  "indexDiagonal",
  "ringDiagonal",
];

// Edge-on, the width of the knuckles is visible in depth even when it covers
// few screen pixels. Two overlapping bone pairs estimate the apparent length
// of the wrist-to-middle-knuckle bone from image and metric landmark depth.
function knuckleDepthSpan(
  image: readonly HandPoint[],
  world: readonly HandPoint[] | undefined,
  width: number,
) {
  if (world?.length !== 21) return 0;
  const length = (a: number, b: number) =>
    Math.hypot(
      world[a].x - world[b].x,
      world[a].y - world[b].y,
      (world[a].z ?? 0) - (world[b].z ?? 0),
    );
  const middle = length(0, 9);
  const estimate = (a: number, b: number) => {
    const z = (world[a].z ?? 0) - (world[b].z ?? 0);
    if (image[a].z === undefined || image[b].z === undefined) return 0;
    const pixels = (image[a].z! - image[b].z!) * width;
    if (!z || Math.abs(z) < 0.5 * length(a, b) || Math.abs(pixels) < 9)
      return 0;
    return Math.abs(pixels / z) * middle;
  };
  const a = estimate(5, 13),
    b = estimate(9, 17);
  return Math.min(a, b) > 0.82 * Math.max(a, b) ? (a + b) / 2 : 0;
}

// Different knuckles remain visible as the palm turns edge-on. Require
// agreement across the useful wrist-to-knuckle spans when the fingers open.
function openingPush(
  from: PalmSize,
  previous: PalmSize,
  to: PalmSize,
  dt: number,
  turn: number,
) {
  if (dt > 350 || turn > 0.32) return 0;
  const depthShrink =
    Math.min(
      to.knuckleDepthSpan,
      previous.knuckleDepthSpan,
      from.knuckleDepthSpan,
    ) > 20 && to.knuckleDepthSpan < previous.knuckleDepthSpan
      ? 1 - to.knuckleDepthSpan / from.knuckleDepthSpan
      : 0;
  let smallest = Infinity,
    largest = -Infinity,
    smallestTravel = Infinity,
    total = 0,
    advancing = 0,
    agreeingWithDepth = 0,
    count = 0;
  for (let i = 0; i < to.wristSpans.length; i++) {
    const a = from.wristSpans[i],
      b = to.wristSpans[i];
    const usableLength = Math.min(a, b, previous.wristSpans[i]);
    if (usableLength < 14) continue;
    count++;
    const fraction = 1 - b / a;
    smallestTravel = Math.min(smallestTravel, a - b);
    smallest = Math.min(smallest, fraction);
    largest = Math.max(largest, fraction);
    total += fraction;
    if (b < previous.wristSpans[i]) {
      advancing++;
      if (
        usableLength >= 16 &&
        a - b >= 1 &&
        fraction >= Math.max(0.014, depthShrink * 0.38) &&
        fraction <= depthShrink * 1.8
      )
        agreeingWithDepth++;
    }
  }
  // Off-center, turning a little can lengthen one projected diagonal during
  // a real push. Two shortening bones plus matching depth still resolve it.
  const depthSpeed = (1000 * depthShrink) / dt;
  if (
    agreeingWithDepth >= 2 &&
    depthShrink >= 0.03 &&
    depthShrink < 0.14 &&
    depthSpeed >= 0.15
  )
    return depthSpeed;
  if (count < 2 || smallestTravel < 1.1) return 0;
  const shrink = total / count;
  const speed = (1000 * shrink) / dt;
  return advancing >= 2 &&
    smallest >= 0.019 &&
    largest - smallest <= 0.04 &&
    shrink >= 0.028 &&
    shrink < 0.15 &&
    speed >= 0.115
    ? speed
    : 0;
}

/** A push along the viewing ray has little screen travel. Two perpendicular
 * palm spans shrinking together provide evidence of forward motion. Neither
 * span depends on the thumb or index fingertip opening up. */
export class ForwardFlick {
  private samples: PalmSize[] = [];
  private impulse?: PalmSize & {
    speed: number;
    expires: number;
    needsSnap: boolean;
    spans: [Span, Span];
  };

  reset() {
    this.samples = [];
    this.impulse = undefined;
  }

  miss() {
    this.samples = [];
  }

  discardTurn() {
    const latest = this.samples.at(-1);
    this.samples = latest ? [latest] : [];
    this.impulse = undefined;
  }

  record(
    image: readonly HandPoint[],
    width: number,
    height: number,
    time: number,
    world?: readonly HandPoint[],
    rotation?: Quaternion,
  ) {
    if (
      image.length !== 21 ||
      !(width > 0 && height > 0) ||
      !Number.isFinite(time)
    )
      return;
    // Remove foreshortening at every wrist angle. On a diagonal wrist turn
    // both *projected* spans can shrink together even at constant distance.
    const span = (a: number, b: number) => {
      const pixels = Math.hypot(
        (image[a].x - image[b].x) * width,
        (image[a].y - image[b].y) * height,
      );
      if (world?.length !== 21) {
        return Math.hypot(
          pixels,
          ((image[a].z ?? 0) - (image[b].z ?? 0)) * width,
        );
      }
      const dx = world[a].x - world[b].x,
        dy = world[a].y - world[b].y;
      const dz = (world[a].z ?? 0) - (world[b].z ?? 0);
      const facing = Math.hypot(dx, dy) / Math.hypot(dx, dy, dz);
      return pixels >= 10 && facing >= 0.5 ? pixels / facing : 0;
    };
    const along = span(0, 9),
      diagonal = span(0, 17),
      indexDiagonal = span(0, 5),
      ringDiagonal = span(0, 13);
    const focal = 0.7 * Math.max(width, height);
    const atWristDepth = (index: number, length: number) => {
      // Foreshortening alone leaves a perspective change: the near and far
      // knuckles sit at different lens distances during a wrist inspection.
      if (world?.length !== 21 || !length) return length;
      const p = world[index],
        wrist = world[0];
      const z = (p.z ?? 0) - (wrist.z ?? 0);
      const fraction = z / Math.hypot(p.x - wrist.x, p.y - wrist.y, z);
      const denominator = 1 - (length * fraction) / focal;
      return denominator > 0.25 && Number.isFinite(denominator)
        ? length / denominator
        : 0;
    };
    const sample: PalmSize = {
      time,
      across: span(5, 17),
      along,
      diagonal,
      indexDiagonal,
      ringDiagonal,
      wristSpans: [
        atWristDepth(5, indexDiagonal),
        atWristDepth(9, along),
        atWristDepth(13, ringDiagonal),
        atWristDepth(17, diagonal),
      ],
      rotation,
      knuckleDepthSpan: knuckleDepthSpan(image, world, width),
    };
    if (palmSpans.filter((key) => sample[key] >= 12).length < 2)
      return this.miss();
    const previous = this.samples.at(-1);
    if (previous && time <= previous.time) return;
    if (previous && time - previous.time < 150) {
      // At video cadence a noisy wrist moves all four lengths together. Smooth
      // only the weak-release evidence, leaving strong and sparse samples immediate.
      const alpha = 1 - Math.exp(-(time - previous.time) / 70);
      if (sample.knuckleDepthSpan && previous.knuckleDepthSpan)
        sample.knuckleDepthSpan =
          previous.knuckleDepthSpan +
          alpha * (sample.knuckleDepthSpan - previous.knuckleDepthSpan);
      sample.wristSpans.forEach((raw, i) => {
        const last = previous.wristSpans[i];
        if (raw && last) sample.wristSpans[i] = last + alpha * (raw - last);
      });
    }
    const pulse = this.impulse;
    if (pulse) {
      // Repositioning a closed hand can prime a push. If the player then
      // rolls their wrist to inspect it, that earlier push is no longer a throw.
      // Continued extension through the turn can produce its own impulse below.
      const turned =
        rotation && pulse.rotation && rotation.angleTo(pulse.rotation) > 0.52;
      if (
        turned ||
        pulse.spans.every((key) => sample[key] > pulse[key] * 1.055)
      )
        this.impulse = undefined;
    }
    this.samples = this.samples.filter((point) => time - point.time <= 440);
    if (previous) {
      for (const from of this.samples) {
        const dt = time - from.time;
        if (dt < 35) continue;
        // Keep the same anatomical lengths on both ends of a comparison. If
        // a wrist turns edge-on during the throw, the wrist and its diagonal
        // are still observed on both frames, including the last face-on one.
        const [a, b] = palmSpans.filter(
          (key) => Math.min(sample[key], previous[key], from[key]) >= 12,
        );
        if (!a || !b) continue;
        const across = 1 - sample[a] / from[a];
        const along = 1 - sample[b] / from[b];
        const turn =
          from.rotation && rotation ? from.rotation.angleTo(rotation) : 0;
        // Turning about the wrist changes how far the knuckles sit from the
        // lens. Discount the contraction this much angular travel of a palm
        // at this apparent size can explain before looking for a push.
        const pivot =
          Math.max(from[a], from[b]) / (0.7 * Math.max(width, height));
        const shrink = (across + along) / 2 - 2 * Math.sin(turn / 2) * pivot;
        const speed = (1000 * shrink) / dt;
        const clearPush =
          shrink >= 0.055 &&
          speed >= 0.26 &&
          sample[a] < previous[a] &&
          sample[b] < previous[b] &&
          Math.min(across, along) >= 0.025 &&
          Math.max(across, along) <= 0.48 &&
          Math.abs(across - along) <= Math.min(0.12, shrink * 1.1) &&
          Math.min(from[a] - sample[a], from[b] - sample[b]) >= 1.3;
        const needsSnap = !clearPush;
        const measuredSpeed = clearPush
          ? speed
          : openingPush(from, previous, sample, dt, turn);
        if (!measuredSpeed) continue;
        if (
          needsSnap &&
          this.impulse &&
          !this.impulse.needsSnap &&
          time <= this.impulse.expires
        )
          continue;
        this.impulse = {
          ...sample,
          spans: [a, b],
          speed: clamp(0.72 + measuredSpeed, 0.9, 2.4),
          needsSnap,
          expires:
            time +
            (needsSnap
              ? clamp((time - previous.time) * 1.7, 100, 350)
              : clamp((time - previous.time) * 2.5, 230, 380)),
        };
        break;
      }
    }
    this.samples.push(sample);
  }

  motion(time: number, briskOpening = false): CatchMotion | null {
    const pulse = this.impulse;
    if (
      !pulse ||
      time < pulse.time ||
      time > pulse.expires ||
      (pulse.needsSnap && !briskOpening)
    )
      return null;
    return {
      vx: 0,
      vy: 0,
      speed: pulse.speed,
      style: "normal",
      spin: 0,
      forward: true,
    };
  }
}
