import assert from "node:assert/strict";
import test from "node:test";
import { Matrix4, Vector3 } from "three";
import { palmHold } from "../src/ar/palmHold";

const width = 390,
  height = 844,
  radius = 24;
function seat(points: Vector3[], hand: string, metric = true) {
  const world = points.map((p) => ({
    x: p.x / 1200,
    y: -p.y / 1200,
    z: -p.z / 1200,
  }));
  const image = points.map((p) => ({
    x: 0.5 + p.x / width,
    y: 0.7 - p.y / height,
    z: -p.z / width,
  }));
  const held = palmHold(
    image,
    width,
    height,
    radius,
    hand,
    metric ? world : undefined,
  );
  return new Vector3(
    (held.x - 0.5) * width,
    (0.7 - held.y) * height,
    held.depth,
  );
}
function hand() {
  const points = Array.from({ length: 21 }, () => new Vector3());
  points[5].set(-32, 88, 0);
  points[9].set(-8, 96, 0);
  points[13].set(14, 90, 0);
  points[17].set(36, 77, 0);
  points[4].set(-39, 104, 64);
  points[8].copy(points[4]);
  return points;
}

test("the sphere sits in the palm hollow and stays there as the pinching fingertips move", () => {
  const points = hand();
  const center = seat(points, "Left");
  assert.ok(Math.abs(center.x) < 4 && center.y > 45 && center.y < 57);
  assert.ok(center.z - radius < 16 && center.z > radius);
  assert.ok(
    points[4].z > center.z + radius,
    "curled fingers can cover the front of the sphere",
  );
  assert.ok(center.distanceTo(points[4]) > radius * 2);
  points[4].set(-75, 80, 16);
  points[8].set(-46, 184, -3);
  assert.ok(center.distanceTo(seat(points, "Left")) < 1e-8);
});

test("the same socket follows wrist roll and handedness in metric and image-only poses", () => {
  const points = hand();
  const rest = seat(points, "Left");
  for (const rad of [0, 0.8, 1.47, 2.3, Math.PI]) {
    const rotation = new Matrix4().makeRotationY(rad);
    for (const mirrored of [false, true]) {
      const transform = (v: Vector3) => {
        const p = v.clone().applyMatrix4(rotation);
        if (mirrored) p.x *= -1;
        return p;
      };
      const pose = points.map(transform);
      for (const metric of [true, false])
        assert.ok(
          seat(pose, mirrored ? "Right" : "Left", metric).distanceTo(
            transform(rest),
          ) < 1e-5,
        );
    }
  }
});
