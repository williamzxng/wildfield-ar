import assert from "node:assert/strict";
import test from "node:test";
import { HandBall } from "../src/ar/handBall";
import type { HandPose } from "../src/ar/handMotion";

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
  test(`pinch picks up, carries and releases a floating ball in ${w}×${h}`, () => {
    const ball = new HandBall();
    const start = ball.present(undefined, w, h);
    assert.ok(!start.held && start.radiusPx > 18);
    const grip = pose(start.x, start.y, 0.18, w, h);
    assert.equal(ball.observe(grip, w, h), false);
    for (let i = 0; i < 6; i++)
      assert.equal(ball.present(grip.image, w, h).held, false);
    ball.miss();
    assert.equal(ball.observe(grip, w, h), false);
    assert.equal(ball.observe(grip, w, h), true);
    const next = pose(0.37, 0.49, 0.35, w, h);
    ball.observe(next, w, h);
    const carried = ball.present(next.image, w, h);
    assert.ok(carried.held);
    assert.ok(Math.abs(carried.x - 0.37) < 1e-7);
    assert.ok(Math.abs(carried.y - (0.49 + (90 * 0.42) / h)) < 1e-7);
    const open = pose(0.37, 0.49, 0.68, w, h);
    assert.equal(ball.observe(open, w, h), false);
    assert.equal(ball.observe(open, w, h), true);
    const dropped = ball.present(pose(0.69, 0.2, 0.6, w, h).image, w, h);
    assert.equal(dropped.held, false);
    assert.equal(dropped.x, carried.x);
    assert.equal(dropped.y, carried.y);
    ball.observe(next, w, h);
    const closed = pose(dropped.x, dropped.y, 0.11, w, h);
    ball.observe(closed, w, h);
    assert.equal(ball.observe(closed, w, h), true);
  });
}

test("a distant pinch, an already-closed hand or separated fingertips in depth cannot pick up the ball", () => {
  const ball = new HandBall(),
    w = 400,
    h = 800;
  const start = ball.present(undefined, w, h);
  const pinch = pose(start.x, start.y, 0.15, w, h);
  const far = pose(0.04, 0.13, 0.12, w, h);
  ball.observe(far, w, h);
  ball.observe(far, w, h);
  ball.observe(pinch, w, h);
  assert.equal(ball.present(pinch.image, w, h).held, false);
  ball.lose();
  const world = pinch.image.map((p) => ({ x: p.x * 0.4, y: p.y * 0.8, z: 0 }));
  world[4].z = 0.09;
  ball.observe({ ...pinch, world }, w, h);
  ball.observe({ ...pinch, world }, w, h);
  assert.equal(ball.present(pinch.image, w, h).held, false);
});

test("leaving the camera or switching hands releases without losing the target off screen", () => {
  const ball = new HandBall(),
    w = 390,
    h = 844;
  const start = ball.present(undefined, w, h);
  const pinch = pose(start.x, start.y, 0.1, w, h);
  ball.observe(pinch, w, h);
  ball.observe(pinch, w, h);
  const edge = pose(1.12, -0.12, 0.12, w, h);
  assert.ok(ball.present(edge.image, w, h).held);
  ball.lose();
  const parked = ball.present(undefined, w, h);
  assert.equal(parked.held, false);
  assert.ok(parked.x * w <= w - parked.radiusPx);
  assert.ok(parked.y * h >= parked.radiusPx);
  const regrab = pose(parked.x, parked.y, 0.12, w, h);
  ball.observe(regrab, w, h);
  ball.observe(regrab, w, h);
  assert.ok(ball.present(regrab.image, w, h).held);
  assert.equal(ball.observe({ ...regrab, handedness: "Left" }, w, h), true);
  assert.equal(ball.present(regrab.image, w, h).held, false);
  const rotated = ball.present(undefined, h, w);
  assert.ok(rotated.x * h <= h - rotated.radiusPx);
  assert.ok(rotated.y * w >= rotated.radiusPx);
});
