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
  assert.equal(push.motion(350), null);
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
  assert.equal(push.motion(360), null);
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
