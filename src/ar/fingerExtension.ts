import type { HandPose } from "./handMotion";
import type { HandPoint } from "./riggedHand";
import { clamp } from "../game/encounter";

/** Median extension of the four long fingers, from folded to fully open. */
export function fingerExtension(pose: HandPose, width: number, height: number) {
  function measure(points: readonly HandPoint[], sx: number, sy: number) {
    if (points.length !== 21) return;
    const distance = (a: number, b: number) =>
      Math.hypot(
        (points[a].x - points[b].x) * sx,
        (points[a].y - points[b].y) * sy,
        ((points[a].z ?? 0) - (points[b].z ?? 0)) * sx,
      );
    const scores: number[] = [];
    const palm = Math.max(distance(0, 9), distance(5, 17));
    for (const base of [5, 9, 13, 17]) {
      const first = distance(base, base + 1);
      const middle = distance(base + 1, base + 2);
      const last = distance(base + 2, base + 3);
      const length = first + middle + last;
      if (
        !(Math.min(first, middle, last) > palm * 0.035 && length > palm * 0.35)
      )
        continue;
      // Straightness catches bent finger joints. Reach from the wrist also
      // catches a straight finger folded over at its knuckle.
      const straight = distance(base, base + 3) / length;
      const reach = (distance(0, base + 3) - distance(0, base)) / length;
      scores.push(clamp(((straight + reach) * 0.5 - 0.32) / 0.6, 0, 1));
    }
    if (scores.length < 3) return;
    scores.sort((a, b) => a - b);
    return (scores[1] + scores[scores.length - 2]) * 0.5;
  }
  return (
    (pose.world && measure(pose.world, 1, 1)) ??
    measure(pose.image, width, height)
  );
}
