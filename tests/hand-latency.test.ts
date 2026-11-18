import assert from "node:assert/strict";
import test from "node:test";
import { HandMotion } from "../src/ar/handMotion";

const wristSpeed = 0.00022;
const fingerSpeed = 0.00006;
const turn = 1400;
const stop = 2400;

// Camera timestamps refer to exposure. Delivery is asynchronous and varies
// by a few milliseconds, as it does with a live worker and XR readback.
function fixture(time: number) {
  const travel = time <= turn ? time : turn - (Math.min(time, stop) - turn);
  const wrist = 0.23 + travel * wristSpeed;
  const bend = travel * fingerSpeed;
  const image = Array.from({ length: 21 }, (_, i) => ({
    x: wrist + i * 0.004,
    y: 0.75 - i * 0.012,
    z: i === 8 ? -bend : 0,
  }));
  const world = image.map((p) => ({
    x: (p.x - wrist) * 0.1,
    y: p.y * 0.1,
    z: p.z * 0.1,
  }));
  return { image, world, handedness: "Right" };
}

function runTrace(hz: number, inference: number) {
  const motion = new HandMotion();
  const arrivals = Array.from({ length: 3 * hz }, (_, i) => {
    const captured = (i * 1000) / hz;
    return { captured, received: captured + inference + [0, 5, -4, 2][i % 4] };
  });
  let index = 0,
    shownX = 0,
    shownZ = 0,
    shownMetric = 0;
  let firstReversal = 0,
    overshoot = 0,
    movingFrames = 0;
  const wristLag: number[] = [];
  const fingerLag: number[] = [];
  const metricLag: number[] = [];
  const returnTravel: number[] = [];
  for (let frame = 0; frame < 180; frame++) {
    const now = (frame * 1000) / 60;
    const previousX = shownX;
    while (index < arrivals.length && arrivals[index].received <= now) {
      const sample = arrivals[index++];
      const snap = motion.observe(
        fixture(sample.captured),
        sample.captured,
        sample.received,
      );
      if (snap) {
        shownX = snap.image[0].x;
        shownZ = snap.image[8].z!;
        shownMetric = snap.world![8].z!;
      }
    }
    const display = motion.sample(now);
    if (display) {
      shownX = display.image[0].x;
      shownZ = display.image[8].z!;
      shownMetric = display.world![8].z!;
    }
    const expected = fixture(now);
    if ((now > 400 && now < turn) || (now > turn + 400 && now < stop)) {
      wristLag.push(Math.abs(expected.image[0].x - shownX) / wristSpeed);
      fingerLag.push(Math.abs(expected.image[8].z - shownZ) / fingerSpeed);
      metricLag.push(
        Math.abs(expected.world[8].z - shownMetric) / (fingerSpeed * 0.1),
      );
      if (Math.abs(shownX - previousX) > 1e-6) movingFrames++;
    }
    if (!firstReversal && now >= turn && shownX < previousX - 1e-6)
      firstReversal = now - turn;
    if (now >= turn + 150 && now <= turn + 350)
      returnTravel.push(Math.abs(expected.image[0].x - shownX) / wristSpeed);
    if (now >= stop)
      overshoot = Math.max(overshoot, expected.image[0].x - shownX);
  }
  const median = (values: number[]) =>
    values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  return {
    wrist: Math.round(median(wristLag)),
    finger: Math.round(median(fingerLag)),
    metricFinger: Math.round(median(metricLag)),
    reversal: Math.round(firstReversal),
    returnWrist: Math.round(median(returnTravel)),
    overshoot: Number(overshoot.toFixed(4)),
    moving: Math.round((60 * movingFrames) / wristLag.length),
  };
}

test("capture-to-display travel on a timestamped pass, reversal, finger curl and stop", (t) => {
  for (const [hz, age, maxWrist, maxMetric, maxReturn, maxReversal] of [
    [10, 60, 88, 165, 135, 167],
    [15, 38, 49, 128, 52, 117],
    [30, 22, 30, 102, 32, 67],
  ]) {
    const summary = runTrace(hz, age);
    t.diagnostic(
      `${hz} Hz camera, ${age} ms processing, ${JSON.stringify(summary)}`,
    );
    assert.ok(summary.wrist <= maxWrist);
    assert.ok(summary.metricFinger <= maxMetric);
    assert.ok(summary.returnWrist <= maxReturn);
    assert.ok(summary.reversal > 0 && summary.reversal <= maxReversal);
    assert.ok(
      summary.overshoot <= 0.012,
      "coherent lead is bounded to 1.2% of normalized image size",
    );
    assert.ok(summary.moving >= 55, "motion continues between inferences");
  }
});

test("a confirmed stop sheds the previous lead within two display frames", () => {
  const motion = new HandMotion();
  for (const time of [0, 100, 200]) {
    motion.observe(fixture(time), time, time + 60);
    motion.sample(time + 150);
  }
  motion.observe(fixture(200), 300, 360);
  const settled = motion.sample(360 + 1000 / 30)!;
  assert.equal(settled.image[0].x, fixture(200).image[0].x);
  assert.equal(motion.moving, false);
});

test("a slow camera result does not project forward from old velocity", () => {
  const motion = new HandMotion();
  for (const time of [0, 100, 200]) {
    motion.observe(fixture(time), time, time + 250);
    const settled = motion.sample(time + 345);
    if (time) assert.equal(settled?.image[0].x, fixture(time).image[0].x);
  }
});
