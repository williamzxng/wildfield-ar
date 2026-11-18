import assert from "node:assert/strict";
import test from "node:test";
import { HandBall } from "../src/ar/handBall";
import type { HandPose } from "../src/ar/handMotion";
import { Quaternion, Vector3 } from "three";

function pose(
  x: number,
  y: number,
  gap: number,
  w: number,
  h: number,
  palm = 90,
): HandPose {
  const image = Array.from({ length: 21 }, () => ({ x, y, z: 0 }));
  image[4].x -= (gap * palm) / (2 * w);
  image[8].x += (gap * palm) / (2 * w);
  image[0].y += palm / h;
  image[5].x -= (palm * 0.35) / w;
  image[17].x += (palm * 0.35) / w;
  return { image, handedness: "Right" };
}

for (const [w, h] of [
  [390, 844],
  [844, 390],
]) {
  test(`practice keeps a floating ball through a relaxed grip and releases on a flick in ${w}×${h}`, () => {
    const ball = new HandBall();
    let time = 0;
    const read = (p: HandPose) => ball.observe(p, w, h, (time += 65));
    const start = ball.present(undefined, w, h);
    assert.ok(!start.held && start.radiusPx > 18);
    const grip = pose(start.x, start.y, 0.18, w, h);
    assert.equal(read(grip), false);
    for (let i = 0; i < 6; i++)
      assert.equal(ball.present(grip.image, w, h).held, false);
    assert.equal(read(grip), true);
    ball.miss();
    assert.ok(ball.holding);
    const next = pose(0.37, 0.49, 0.35, w, h);
    read(next);
    const carried = ball.present(next.image, w, h);
    assert.ok(carried.held);
    assert.ok(Math.abs(carried.x - 0.37) < 1e-7);
    assert.ok(Math.abs(carried.y - (0.49 + (90 * 0.42) / h)) < 1e-7);
    for (let i = 0; i < 12; i++) read(next);
    const open = pose(0.37, 0.49, 0.85, w, h);
    for (let i = 0; i < 5; i++) read(open);
    assert.ok(
      ball.holding,
      "opening a stationary hand keeps the ball attached",
    );
    for (let i = 0; i < 4; i++) read(next);
    const flick = pose(0.37, 0.42, 0.83, w, h, 75);
    read(flick);
    read(flick);
    const dropped = ball.present(undefined, w, h);
    assert.equal(dropped.held, false);
    assert.equal(dropped.x, carried.x);
    assert.equal(dropped.y, carried.y);
    read(next);
    const closed = pose(dropped.x, dropped.y, 0.11, w, h);
    read(closed);
    read(closed);
    assert.ok(ball.holding);
  });
}

test("the practice ball keeps its button orientation at pickup, follows wrist roll and parks in its last pose", () => {
  const w = 390,
    h = 844,
    ball = new HandBall();
  const before = ball.present(undefined, w, h);
  const initial = before.rotation!.clone();
  const pinch = pose(before.x, before.y, 0.15, w, h);
  ball.observe(pinch, w, h, 0);
  ball.observe(pinch, w, h, 60);
  assert.ok(ball.present(pinch.image, w, h).rotation!.angleTo(initial) < 1e-6);
  const twist = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.71);
  const rolled = pinch.image.map((p) => {
    const v = new Vector3(
      (p.x - before.x) * w,
      (before.y - p.y) * h,
      0,
    ).applyQuaternion(twist);
    return { x: before.x + v.x / w, y: before.y - v.y / h, z: 0 };
  });
  const expected = twist.multiply(initial);
  assert.ok(ball.present(rolled, w, h).rotation!.angleTo(expected) < 1e-6);
  ball.lose();
  assert.ok(ball.present(undefined, w, h).rotation!.angleTo(expected) < 1e-6);
});

test("practice allows an already-pinched approach and rejects a distant pinch or fingertips separated in depth", () => {
  const ball = new HandBall(),
    w = 400,
    h = 800;
  const start = ball.present(undefined, w, h);
  const pinch = pose(start.x, start.y, 0.15, w, h);
  const far = pose(0.04, 0.13, 0.12, w, h);
  ball.observe(far, w, h, 0);
  ball.observe(far, w, h, 70);
  assert.equal(ball.holding, false);
  ball.observe(pinch, w, h, 150);
  ball.observe(pinch, w, h, 220);
  assert.ok(ball.holding);
  ball.lose();
  const world = pinch.image.map((p) => ({ x: p.x * 0.4, y: p.y * 0.8, z: 0 }));
  world[4].z = 0.09;
  ball.observe({ ...pinch, world }, w, h, 300);
  ball.observe({ ...pinch, world }, w, h, 380);
  assert.equal(ball.present(pinch.image, w, h).held, false);
});

test("leaving the camera or switching hands releases without losing the target off screen", () => {
  const ball = new HandBall(),
    w = 390,
    h = 844;
  const start = ball.present(undefined, w, h);
  const pinch = pose(start.x, start.y, 0.1, w, h);
  ball.observe(pinch, w, h, 0);
  ball.observe(pinch, w, h, 70);
  const edge = pose(1.12, -0.12, 0.12, w, h);
  assert.ok(ball.present(edge.image, w, h).held);
  ball.lose();
  const parked = ball.present(undefined, w, h);
  assert.equal(parked.held, false);
  assert.ok(parked.x * w <= w - parked.radiusPx);
  assert.ok(parked.y * h >= parked.radiusPx);
  const regrab = pose(parked.x - 0.03, parked.y, 0.12, w, h);
  ball.observe(regrab, w, h, 150);
  ball.observe(regrab, w, h, 220);
  assert.ok(ball.present(regrab.image, w, h).held);
  assert.equal(
    ball.observe({ ...regrab, handedness: "Left" }, w, h, 300),
    true,
  );
  assert.equal(ball.present(regrab.image, w, h).held, false);
  const rotated = ball.present(undefined, h, w);
  assert.ok(rotated.x * h <= h - rotated.radiusPx);
  assert.ok(rotated.y * w >= rotated.radiusPx);
});
