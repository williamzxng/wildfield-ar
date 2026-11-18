import assert from "node:assert/strict";
import test from "node:test";
import { HandMotion } from "../src/ar/handMotion";

function pose(x: number, finger = 0, handedness = "Right") {
  const image = Array.from({ length: 21 }, (_, i) => ({
    x: x + i * 0.004,
    y: 0.8 - i * 0.012,
    z: i === 8 ? -finger : 0,
  }));
  const world = image.map((p) => ({
    x: (p.x - x) * 0.1,
    y: p.y * 0.1,
    z: p.z * 0.1,
  }));
  return { image, world, handedness };
}

test("a 10 Hz moving pose updates across 60 Hz display frames with bounded lead", (t) => {
  const motion = new HandMotion();
  const rate = 0.0002; // A lateral pass across 20% of the view per second.
  let shown = 0.2,
    largestStep = 0,
    largestLag = 0,
    draws = 0;
  for (let frame = 0; frame <= 120; frame++) {
    const now = (frame * 1000) / 60;
    if (frame % 6 === 0) {
      const snap = motion.observe(pose(0.2 + now * rate), now, now);
      if (snap) shown = snap.image[0].x;
    }
    const next = motion.sample(now);
    if (!next) continue;
    const x = next.image[0].x;
    assert.ok(x >= shown - 1e-9, "a regular lateral pass never moves backward");
    if (frame > 12) {
      if (x - shown > 1e-7) draws++;
      largestStep = Math.max(largestStep, x - shown);
      largestLag = Math.max(largestLag, (0.2 + now * rate - x) / rate);
    }
    shown = x;
  }
  t.diagnostic(
    `10 Hz input, 60 Hz display: ${(draws / 1.8).toFixed(1)} distinct positions/s, maximum step ${(largestStep / rate).toFixed(1)} ms, maximum lag ${largestLag.toFixed(1)} ms of steady hand travel`,
  );
  assert.ok(
    draws >= 88,
    "at least 49 distinct positions per second for the 1.8 s steady pass",
  );
  assert.ok(
    largestStep < rate * 35,
    "the largest jump spans fewer than 35 ms of hand travel",
  );
  assert.ok(
    largestLag < 90,
    "steady motion stays within 90 ms of the simulated hand",
  );
  const last = motion.sample(2400)!;
  assert.ok(last.image[0].x <= 0.6 + rate * 45 + 1e-9);
  assert.equal(
    motion.sample(2500),
    undefined,
    "no extrapolation continues without a new result",
  );
});

test("image and metric articulation use one timeline, retarget smoothly, and settle", () => {
  const motion = new HandMotion();
  motion.observe(pose(0.3), 0, 0);
  motion.observe(pose(0.3, 0.06), 100, 118);
  const middle = motion.sample(162)!;
  assert.ok(middle.image[8].z! < -0.03 && middle.image[8].z! > -0.06);
  assert.ok(Math.abs(middle.world![8].z! * 10 - middle.image[8].z!) < 1e-8);
  const previousZ = middle.image[8].z!;
  motion.observe(pose(0.3, 0.02), 150, 163);
  assert.ok(Math.abs(motion.sample(163)!.image[8].z! - previousZ) < 0.001);
  const settled = motion.sample(220)!;
  assert.equal(settled.image[8].z, -0.02);
  assert.equal(settled.world![8].z, -0.002);
  for (let i = 1; i <= 10; i++) {
    assert.equal(
      motion.observe(pose(0.3002, 0.0203), 150 + i * 100, 163 + i * 100),
      undefined,
    );
    assert.equal(
      motion.moving,
      false,
      "subpixel stationary jitter requires no redraw",
    );
  }
});

test("a changed hand, a spatial jump, a tracking pause, and a reset each snap to the camera", () => {
  const motion = new HandMotion();
  motion.observe(pose(0.3), 0, 0);
  motion.observe(pose(0.33), 70, 70);
  assert.ok(motion.moving);
  for (const [x, stamp, name] of [
    [0.34, 100, "Left"],
    [0.82, 160, "Left"],
    [0.79, 1400, "Left"],
  ] as const) {
    const measured = pose(x, 0, name);
    assert.equal(motion.observe(measured, stamp, stamp), measured);
    assert.equal(motion.moving, false);
  }
  motion.reset();
  assert.equal(motion.sample(1450), undefined);
  const seen = pose(0.71, 0.08, "Left");
  assert.equal(motion.observe(seen, 1480, 1490), seen);
});

test("continuous slower inference eases over a bounded display window", () => {
  const motion = new HandMotion();
  motion.observe(pose(0.3), 100, 320);
  assert.equal(motion.observe(pose(0.36), 450, 675), undefined);
  assert.ok(motion.sample(715)!.image[0].x > 0.31);
  assert.equal(motion.sample(780)!.image[0].x, 0.36);
  assert.equal(motion.moving, false);
});

test("750–800 ms observations still articulate across 12 Hz XR display ticks", () => {
  const motion = new HandMotion();
  motion.observe(pose(0.3), 0, 400);
  for (const [captured, received, flexion] of [
    [750, 1165, 0.07],
    [1550, 1935, 0.02],
    [2310, 2730, 0.08],
  ]) {
    const observed = pose(0.3, flexion);
    assert.equal(motion.observe(observed, captured, received), undefined);
    const before = motion.sample(received)!.image[8].z!;
    const middle = motion.sample(received + 1000 / 12)!.image[8].z!;
    assert.ok(middle < Math.max(before, -flexion));
    assert.ok(middle > Math.min(before, -flexion));
    const end = motion.sample(received + 2000 / 12)!;
    assert.ok(Math.abs(end.image[8].z! + flexion) < 1e-10);
    assert.equal(motion.moving, false);
  }
  const returned = pose(0.3);
  assert.equal(
    motion.observe(returned, 3070, 4150),
    returned,
    "stale arrival snaps",
  );
});
