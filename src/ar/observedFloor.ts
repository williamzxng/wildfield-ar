import { Quaternion, Vector3, type Vector3Like } from "three";

export interface WorldHit {
  type: string;
  position: Vector3Like;
  rotation?: { x: number; y: number; z: number; w: number };
}

export interface WorldPoint {
  position: Vector3Like;
}

const finite = (point: Vector3Like) =>
  Number.isFinite(point.x) &&
  Number.isFinite(point.y) &&
  Number.isFinite(point.z);

/**
 * The engine's absolute scale puts its estimate of ground at Y=0. Accept a
 * measured upward-facing surface or infer one from nearby coplanar features.
 * An isolated point, a straight wall/floor seam, or an empty map is insufficient.
 */
export function observedFloor(
  eye: Vector3,
  direction: Vector3,
  hits: WorldHit[],
  points: WorldPoint[],
): Vector3 | null {
  if (direction.y > -0.16) return null;
  const nearGround = (point: Vector3Like) =>
    finite(point) && Math.abs(point.y) < 0.32 && eye.y - point.y > 0.16;
  for (const hit of hits) {
    if (
      hit.type !== "DETECTED_SURFACE" ||
      !hit.rotation ||
      !nearGround(hit.position)
    )
      continue;
    const normal = new Vector3(0, 1, 0).applyQuaternion(
      new Quaternion().copy(hit.rotation),
    );
    const position = new Vector3().copy(hit.position);
    if (normal.y >= 0.9 && position.distanceTo(eye) <= 5) return position;
  }

  // Seed heights from real mapped features near the center ray. Plane support
  // must span two floor dimensions, which rejects points running up a wall.
  const features = points.map(({ position }) => position).filter(nearGround);
  for (const hit of hits) {
    if (hit.type === "FEATURE_POINT" && nearGround(hit.position))
      features.push(hit.position);
  }
  const candidates = features
    .map((point) => {
      const offset = new Vector3().subVectors(point, eye);
      const along = offset.dot(direction);
      const across = offset.addScaledVector(direction, -along).lengthSq();
      return { point, along, across };
    })
    .filter(
      ({ along, across }) => along > 0.2 && along < 5 && across < 0.26 ** 2,
    )
    .sort((a, b) => a.across - b.across);

  for (const { point } of candidates.slice(0, 10)) {
    const distance = (point.y - eye.y) / direction.y;
    if (distance <= 0.2 || distance > 5) continue;
    const center = eye.clone().addScaledVector(direction, distance);
    const support = features.filter(
      (p) =>
        Math.abs(p.y - point.y) < 0.045 &&
        Math.hypot(p.x - center.x, p.z - center.z) < 0.65,
    );
    if (support.length < 3) continue;
    // Use the longest measured baseline from the seed to test actual triangle area.
    let far = point;
    let span = 0;
    for (const other of support) {
      const separation = Math.hypot(other.x - point.x, other.z - point.z);
      if (separation > span) {
        far = other;
        span = separation;
      }
    }
    if (span < 0.14) continue;
    const wide = support.some(
      (p) =>
        Math.abs(
          (far.x - point.x) * (p.z - point.z) -
            (far.z - point.z) * (p.x - point.x),
        ) /
          span >
        0.095,
    );
    if (wide) return center;
  }
  return null;
}
