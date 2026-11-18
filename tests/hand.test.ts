import assert from "node:assert/strict";
import test from "node:test";
import {
  visibleCameraRect,
  HandGesture,
  type HandStatus,
} from "../src/input/hand";

// In square camera coordinates the wrist-to-middle-MCP distance here is 0.2.
function landmarks(gap: number, offsetY = 0) {
  const points = Array.from({ length: 21 }, () => ({
    x: 0.5,
    y: 0.5 + offsetY,
  }));
  points[0].y += 0.2;
  points[4].x -= gap / 2;
  points[8].x += gap / 2;
  for (const tip of [8, 12, 16, 20]) points[tip].y -= 0.12;
  points[4].y -= 0.12;
  return points;
}
function setup() {
  const events: string[] = [],
    statuses: HandStatus[] = [];
  const gesture = new HandGesture({
    grab: () => events.push("grab"),
    move: () => events.push("move"),
    release: () => events.push("release"),
    cancel: () => events.push("cancel"),
    update: (state) => statuses.push(state),
    error: () => assert.fail(),
  });
  const frame = (gap: number, t: number, dy = 0) =>
    gesture.frame(landmarks(gap, dy), 0.95, t, 100, 100);
  return { events, statuses, gesture, frame };
}

test("hand pins only after two close frames and releases only after two open frames", () => {
  const { events, statuses, frame } = setup();
  frame(0.15, 0);
  frame(0.03, 42);
  frame(0.15, 84);
  assert.deepEqual(events, []);
  assert.equal(statuses.at(-1)?.open, true);
  frame(0.03, 126);
  frame(0.03, 168);
  frame(0.07, 210, -0.03);
  frame(0.11, 252, -0.07);
  frame(0.07, 294, -0.11);
  frame(0.12, 336, -0.15);
  frame(0.12, 378, -0.19);
  assert.deepEqual(events, ["grab", "move", "move", "move", "move", "release"]);
  assert.equal(statuses.at(-1)?.pinch, false);
  assert.ok(statuses.at(-1)!.speed > 0.3);
});

test("brief detection gaps are tolerated and losing a held hand cancels without a throw", () => {
  const { events, statuses, frame, gesture } = setup();
  frame(0.03, 0);
  frame(0.03, 42);
  gesture.missing(100);
  frame(0.03, 150);
  gesture.missing(210);
  gesture.missing(360);
  gesture.missing(420);
  frame(0.15, 480);
  frame(0.15, 522);
  assert.deepEqual(events, ["grab", "move", "cancel"]);
  assert.equal(statuses.filter((s) => !s.detected).length, 1);
});

test("model input matches the centered cover-fit camera after rotation", () => {
  assert.deepEqual(visibleCameraRect(1920, 1080, 300, 600), {
    x: 690,
    y: 0,
    width: 540,
    height: 1080,
  });
  assert.deepEqual(visibleCameraRect(1080, 1920, 600, 300), {
    x: 0,
    y: 690,
    width: 1080,
    height: 540,
  });
  assert.deepEqual(visibleCameraRect(1280, 720, 640, 360), {
    x: 0,
    y: 0,
    width: 1280,
    height: 720,
  });
});

test("slow consecutive positive frames can still grab and release", () => {
  const { events, frame } = setup();
  frame(0.03, 0);
  frame(0.03, 240);
  frame(0.03, 480, -0.03);
  frame(0.15, 720, -0.12);
  frame(0.15, 960, -0.24);
  assert.deepEqual(events, ["grab", "move", "move", "release"]);
});
