import type { HandPoint } from "./riggedHand";
import { pixelsPerMetre } from "./palmHold";

/** Apparent radius of a ball that fills the palm between the thumb and curled fingers.
 * Stable wrist/knuckle spans also work when the thumb and fingertips are touching. */
export function palmBallRadius(
  image: readonly HandPoint[],
  width: number,
  height: number,
  world?: readonly HandPoint[],
) {
  const scale = pixelsPerMetre(image, world, width, height);
  const span = (a: number, b: number) => {
    const dz =
      world && scale
        ? ((world[a].z ?? 0) - (world[b].z ?? 0)) * scale
        : ((image[a].z ?? 0) - (image[b].z ?? 0)) * width;
    return Math.hypot(
      (image[a].x - image[b].x) * width,
      (image[a].y - image[b].y) * height,
      dz,
    );
  };
  return Math.min(
    Math.min(width, height) * 0.34,
    Math.max(0.54 * span(5, 17), 0.44 * span(0, 9)),
  );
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
