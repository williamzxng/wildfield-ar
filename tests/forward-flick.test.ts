import test from "node:test";
import assert from "node:assert/strict";
import { ForwardFlick } from "../src/ar/forwardFlick";

function palm(across = 1, along = 1, fingers = 0) {
  const points = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  points[5].x -= 0.1 * across;
  points[17].x += 0.1 * across;
  points[0].y += 0.1 * along;
  points[4].x -= fingers;
  points[8].x += fingers;
  return points;
}

test("a short push toward the target registers even with no lateral palm travel", () => {
  const push = new ForwardFlick();
  push.record(palm(), 390, 844, 0);
  push.record(palm(0.92, 0.91), 390, 844, 65);
  push.record(palm(0.81, 0.79), 390, 844, 140);
  assert.equal(push.motion(220)?.style, "normal");
  assert.equal(push.motion(650), null);
  push.reset();
  assert.equal(push.motion(150), null);
});

test("a missed frame can preserve a measured push but cannot create one", () => {
  const push = new ForwardFlick();
  push.record(palm(), 390, 844, 0);
  push.miss();
  push.record(palm(0.8, 0.8), 390, 844, 130);
  assert.equal(push.motion(130), null);
  push.reset();
  push.record(palm(), 390, 844, 0);
  push.record(palm(0.8, 0.8), 390, 844, 110);
  push.miss();
  assert.ok(push.motion(150));
  assert.equal(push.motion(650), null);
});

test("a small forward extension survives uneven spans and the delay until the hand opens", () => {
  const push = new ForwardFlick();
  push.record(palm(), 390, 844, 0);
  push.record(palm(0.981, 0.97), 390, 844, 75);
  push.record(palm(0.942, 0.919), 390, 844, 180);
  assert.equal(push.motion(375)?.forward, true);
  assert.equal(push.motion(850), null);
});

test("a small contraction between sparse frames registers while an isolated one-axis twitch does not", () => {
  const push = new ForwardFlick();
  push.record(palm(), 390, 844, 0);
  push.record(palm(0.88, 0.9), 390, 844, 390);
  assert.equal(push.motion(635)?.forward, true);
  push.reset();
  push.record(palm(), 390, 844, 0);
  push.record(palm(0.94, 1.002), 390, 844, 90);
  assert.equal(push.motion(90, true), null);
});

test("a very small coherent push needs a brisk finger release", () => {
  const push = new ForwardFlick();
  push.record(palm(), 390, 844, 0);
  push.record(palm(0.96, 0.959), 390, 844, 100);
  assert.equal(push.motion(100), null);
  assert.equal(push.motion(160, true)?.forward, true);
  push.reset();
  push.record(palm(), 390, 844, 0);
  push.record(palm(0.988, 0.982), 390, 844, 100);
  assert.equal(push.motion(100, true), null, "ordinary landmark jitter");
});

test("an edge-on palm can use two long spans, while a tilt at fixed depth cannot launch it", () => {
  const pose = (scale: number, tilt: number) => {
    const world = palm(0.1, 1).map((p) => ({
      x: p.x - 0.5,
      y: (p.y - 0.5) * Math.cos(tilt),
      z: (p.y - 0.5) * Math.sin(tilt),
    }));
    world[17].z += 0.036;
    const image = world.map((p) => ({
      x: 0.5 + p.x * scale,
      y: 0.5 + p.y * scale,
    }));
    return { image, world };
  };
  const push = new ForwardFlick();
  const observe = (time: number, scale: number, tilt: number) => {
    const p = pose(scale, tilt);
    push.record(p.image, 390, 844, time, p.world);
  };
  observe(0, 1, 0.3);
  observe(140, 0.89, 0.3);
  assert.equal(push.motion(160)?.forward, true);
  push.reset();
  observe(0, 1, 0.3);
  observe(140, 1, 0.55);
  assert.equal(push.motion(160, true), null);
});

test("wrist rotation, opening fingers, and a slowly receding hand do not prime a push", () => {
  for (const [across, along, dt] of [
    [0.75, 0.99, 130],
    [1, 1, 100],
    [0.82, 0.81, 500],
  ]) {
    const push = new ForwardFlick();
    push.record(palm(), 390, 844, 0);
    push.record(palm(across, along, 0.14), 390, 844, dt);
    assert.equal(push.motion(dt), null);
  }
  const push = new ForwardFlick();
  push.record(palm(), 390, 844, 0);
  push.record(palm(0.8, 0.8), 390, 844, 150);
  push.record(palm(0.92, 0.91), 390, 844, 220);
  assert.equal(
    push.motion(220),
    null,
    "drawing the hand back cancels the push",
  );
});
