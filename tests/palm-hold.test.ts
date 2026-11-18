import assert from "node:assert/strict";
import test from "node:test";
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { palmHold } from "../src/ar/palmHold";
import { PalmDepthContinuity } from "../src/ar/palmDepth";

const width = 390,
  height = 844,
  radius = 24;
function socket(
  points: Vector3[],
  hand: string,
  metric = true,
  shellRadius = radius,
  priorRotation?: Quaternion,
) {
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
  return palmHold(
    image,
    width,
    height,
    shellRadius,
    hand,
    metric ? world : undefined,
    priorRotation,
  );
}
function seat(points: Vector3[], hand: string, metric = true) {
  const held = socket(points, hand, metric);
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
  assert.ok(center.z - radius > 15 && center.z - radius < 19);
  assert.ok(
    points[4].z + 2 > center.z + radius,
    "curled fingers can cover the front of the sphere",
  );
  assert.ok(center.distanceTo(points[4]) > radius * 2);
  points[4].set(-75, 80, 16);
  points[8].set(-46, 184, -3);
  assert.ok(center.distanceTo(seat(points, "Left")) < 1e-8);
});

test("a palm-filling ball contacts the same palm pad as a small ball during wrist roll", () => {
  const points = hand();
  for (const angle of [0, 1.53, Math.PI]) {
    const rotated = points.map((p) =>
      p.clone().applyMatrix4(new Matrix4().makeRotationY(angle)),
    );
    const normal = new Vector3(0, 0, 1).applyMatrix4(
      new Matrix4().makeRotationY(angle),
    );
    const innerFace = (r: number) => {
      const s = socket(rotated, "Left", true, r);
      return new Vector3(
        (s.x - 0.5) * width,
        (0.7 - s.y) * height,
        s.depth,
      ).addScaledVector(normal, -r);
    };
    assert.ok(
      innerFace(48).distanceTo(innerFace(22)) < 2,
      "a larger ball must not sink farther into the palm",
    );
  }
});

test("both palms turn the button with their wrist as fingertips wrap, even when viewed edge-on", () => {
  const roll = new Quaternion().setFromEuler(new Euler(-0.44, 1.51, 0.72));
  for (const side of ["Left", "Right"]) {
    const points = hand();
    if (side === "Right") for (const p of points) p.x *= -1;
    for (const metric of [true, false]) {
      const initial = socket(points, side, metric).rotation!;
      const wrapped = points.map((p) => p.clone().applyQuaternion(roll));
      wrapped[4].set(24, 18, 22);
      wrapped[8].set(3, 33, 13);
      const final = socket(wrapped, side, metric).rotation!;
      assert.ok(final.angleTo(roll.clone().multiply(initial)) < 1e-6);
    }
  }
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

test("an edge-on grip keeps the shell on the same side when knuckle depth briefly drops out", () => {
  const shellRadius = 44;
  for (const side of ["Right", "Left"]) {
    const points = hand();
    if (side === "Right") for (const p of points) p.x *= -1;
    const rolled = (angle: number) =>
      points.map((p) => p.clone().applyAxisAngle(new Vector3(0, 1, 0), angle));
    const before = socket(rolled(1.5), side, true, shellRadius);
    const occluded = rolled(1.6);
    for (const p of occluded) {
      p.z = 0;
      p.x += 12;
      p.y += 8;
    }
    const held = socket(occluded, side, false, shellRadius, before.rotation);
    assert.ok(held.rotation && held.rotation.angleTo(before.rotation!) < 1e-6);
    assert.ok(Math.abs((held.x - before.x) * width - 12) < 2);
    assert.ok(Math.abs((before.y - held.y) * height - 8) < 2);
    const restored = socket(
      rolled(1.68),
      side,
      true,
      shellRadius,
      held.rotation,
    );
    assert.ok(
      restored.rotation!.angleTo(before.rotation!) > 0.12,
      "valid roll resumes immediately",
    );
  }
});

test("the glove and ball retain the same palm face through an isolated edge-on depth reversal", () => {
  const axis = new Vector3(0, 1, 0);
  const measured = (
    angle: number,
    invertMetric: boolean,
    invertImage: boolean,
    side: string,
  ) => {
    const points = hand().map((p) => {
      if (side === "Right") p.x = -p.x;
      return p.applyAxisAngle(axis, angle);
    });
    const image = points.map((p) => ({
      x: 0.5 + p.x / width,
      y: 0.7 - p.y / height,
      z: 0.04 + ((invertImage ? 1 : -1) * p.z) / width,
    }));
    const world = points.map((p) => ({
      x: p.x / 1200,
      y: -p.y / 1200,
      z: 0.013 + ((invertMetric ? 1 : -1) * p.z) / 1200,
    }));
    return { image, world, handedness: side };
  };
  for (const [metric, image] of [
    [true, false],
    [false, true],
    [true, true],
  ]) {
    for (const side of ["Right", "Left"]) {
      const continuity = new PalmDepthContinuity();
      const socketFor = (pose: ReturnType<typeof measured>) =>
        palmHold(pose.image, width, height, 44, side, pose.world);
      for (const [step, angle] of [
        0, 0.43, 0.92, 1.32, 1.52, 1.68, 2.09, 2.53, 3,
      ].entries()) {
        const clean = measured(angle, false, false, side);
        const corrupt = step === 4;
        const raw = corrupt ? measured(angle, metric, image, side) : clean;
        const result = continuity.observe(raw, width, height, step * 80);
        if (!corrupt)
          assert.equal(
            result,
            raw,
            "a genuine turn should pass through untouched",
          );
        else {
          const original = socketFor(raw),
            expected = socketFor(clean);
          if (metric)
            assert.ok(
              Math.abs(original.x - expected.x) * width > 100,
              "depth reversal reproduces a palm-side jump",
            );
          assert.ok(Math.abs(result.world![17].z! - clean.world[17].z) < 1e-10);
          assert.ok(Math.abs(result.image[17].z! - clean.image[17].z) < 1e-10);
          const held = palmHold(
            result.image,
            width,
            height,
            44,
            side,
            result.world,
          );
          assert.ok(held.rotation!.angleTo(expected.rotation!) < 1e-6);
          assert.ok(Math.abs(held.x - expected.x) * width < 0.01);
        }
      }
      // The previous track must not dictate the facing of a replacement hand.
      continuity.reset();
      const newTrack = measured(1.54, true, true, side);
      assert.equal(continuity.observe(newTrack, width, height, 800), newTrack);
    }
  }
  const side = "Right";
  const continuity = new PalmDepthContinuity();
  const start = measured(1.35, false, false, side);
  const wrong = measured(1.5, false, true, side);
  const fallback = { ...wrong, world: undefined };
  continuity.observe({ ...start, world: undefined }, width, height, 0);
  assert.notEqual(
    continuity.observe(fallback, width, height, 110).image,
    fallback.image,
  );
  assert.equal(
    continuity.observe(fallback, width, height, 1000),
    fallback,
    "a long tracking gap starts a new track",
  );
  continuity.reset();
  continuity.observe(start, width, height, 0);
  const distant = {
    ...wrong,
    image: wrong.image.map((p) => ({ ...p, x: p.x + 0.35 })),
  };
  assert.equal(continuity.observe(distant, width, height, 88), distant);
});
