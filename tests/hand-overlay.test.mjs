import assert from "node:assert/strict";
import test from "node:test";
import { HandOverlay } from "../src/ar/handOverlay.ts";

test("a missed floor-camera sample preserves a grip briefly and prolonged loss sets the ball down", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  for (const [key, value] of Object.entries({
    document: {
      createElement: () => ({ clientWidth: 400, clientHeight: 800 }),
    },
    window: { setTimeout },
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() =>
      old
        ? Object.defineProperty(globalThis, key, old)
        : Reflect.deleteProperty(globalThis, key),
    );
  }
  const x = 0.5,
    y = 0.7;
  let canceled = 0,
    thrown = 0,
    cleared = 0,
    draws = 0,
    moves = 0,
    angle = 0;
  const world = {
    targets: () => [{ kind: "standard", x, y, radiusPx: 24 }],
    grab: () => true,
    move() {
      moves++;
    },
    view: () => ({
      kind: "standard",
      x,
      y,
      radiusPx: 24,
      mask: { x, y, majorPx: 27, minorPx: 24, angle },
    }),
    release: () => thrown++,
    cancel: () => canceled++,
  };
  const subject = new HandOverlay(
    {},
    undefined,
    () => true,
    {
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
    },
    world,
  );
  subject.ready = true;
  subject.renderer = {
    show: () => {
      draws++;
      return true;
    },
    clear: () => cleared++,
    showBall() {},
  };
  t.mock.method(subject, "armFrameDeadline", () => {});
  const points = Array.from({ length: 21 }, () => ({ x, y, z: 0 }));
  points[0].y += 0.1;
  points[5].x -= 0.08;
  points[17].x += 0.08;
  const read = (time, detected, side = "Right") => {
    const delta = time - clock;
    clock = time;
    t.mock.timers.tick(delta);
    subject.submittedTime = time - 15;
    subject.inferenceStarted = time - 10;
    subject.accept({
      landmarks: detected ? [points] : [],
      worldLandmarks: [],
      handedness: [[{ categoryName: side }]],
    });
  };
  read(50, true);
  assert.equal(
    draws,
    0,
    "inference must not draw the glove ahead of the world camera",
  );
  subject.presentSceneFrame(51);
  assert.equal(draws, 1);
  read(125, true, "Left");
  assert.equal(
    subject.previousPalm.side,
    "Right",
    "an isolated label reversal during pickup must not mirror the glove",
  );
  assert.equal(subject.ball.holding, true);
  assert.equal(moves, 0, "only the scene frame places the held mesh");
  subject.presentSceneFrame(126);
  assert.ok(moves > 0);
  assert.equal(draws, 2);
  subject.presentSceneFrame(141);
  assert.equal(
    draws,
    2,
    "a resting grip should not repaint its identical depth mask",
  );
  angle = 0.65;
  subject.presentSceneFrame(156);
  assert.equal(
    draws,
    3,
    "refresh a rotated off-axis silhouette even when its center is fixed",
  );
  read(330, false);
  assert.ok(cleared > 0, "hide the old glove during motion blur");
  assert.equal(canceled, 0, "a single miss must not lose the picked-up ball");
  points[9].x += 0.19; // a single occluded knuckle gets localized on a finger
  read(435, true, "Left");
  points[9].x -= 0.19;
  assert.equal(subject.ball.holding, true);
  assert.equal(
    subject.previousPalm.side,
    "Right",
    "a label flip on the same wrist keeps both rig and grip on the original hand",
  );
  read(510, true);
  read(950, false);
  read(1250, false);
  read(1420, true);
  assert.equal(
    subject.ball.holding,
    true,
    "turning a held hand out of view for 910ms keeps ownership",
  );
  assert.equal(thrown, 0);
  clock += 1500;
  t.mock.timers.tick(1500);
  assert.equal(canceled, 1);
  assert.equal(thrown, 0, "expiry is never a release gesture");
  read(2990, true);
  read(3070, true);
  assert.ok(subject.ball.holding);
  for (const point of points) point.x -= 0.47;
  read(3140, true, "Left");
  assert.equal(
    subject.ball.holding,
    false,
    "a different hand entering elsewhere does not inherit the grip",
  );
  assert.equal(canceled, 2);
});

test("an uninterrupted wrist turn keeps its side through edge-on labels and accepts a clear new hand", (t) => {
  const previousDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    "document",
  );
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: () => ({ clientWidth: 400, clientHeight: 800 }) },
  });
  t.after(() =>
    previousDocument
      ? Object.defineProperty(globalThis, "document", previousDocument)
      : Reflect.deleteProperty(globalThis, "document"),
  );
  const overlay = new HandOverlay({}, undefined, () => true, {});
  function view(x, spread) {
    const points = Array.from({ length: 21 }, () => ({ x, y: 0.5, z: 0 }));
    points[0].y = 0.59;
    for (const [i, dx] of [
      [5, -1],
      [9, -0.3],
      [13, 0.3],
      [17, 1],
    ])
      points[i].x += dx * spread;
    return points;
  }
  assert.equal(overlay.trackedSide(view(0.5, 0.08), "Right"), "Right");
  for (const spread of [0.025, 0.012, 0.005, 0.012, 0.025]) {
    assert.equal(overlay.trackedSide(view(0.5, spread), "Left"), "Right");
  }
  assert.equal(overlay.trackedSide(view(0.5, 0.08), "Right"), "Right");
  assert.equal(overlay.trackedSide(view(0.5, 0.08), "Left"), "Right");
  assert.equal(overlay.trackedSide(view(0.5, 0.08), "Left"), "Left");
  assert.equal(overlay.trackedSide(view(0.12, 0.08), "Right"), "Right");
});

test("a visible XR session snapshots and rigs each fresh pose even when its document is hidden", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  let worker,
    terminated = false,
    removed = false;
  const parked = [],
    frames = [],
    poses = [],
    states = [];
  const context = {
    drawImage: (...args) => frames.push(args),
    getImageData: () => ({ data: new Uint8ClampedArray([35, 35, 35, 255]) }),
  };
  const surface = {
    style: {},
    setAttribute() {},
    remove() {
      removed = true;
    },
    getContext: () => context,
  };
  const fakeDocument = Object.assign(new EventTarget(), {
    hidden: true,
    createElement: () => surface,
  });
  const fakeWindow = Object.assign(new EventTarget(), { setTimeout });
  class Snapshot {
    getContext() {
      return context;
    }
    transferToImageBitmap() {
      return {};
    }
  }
  class TestWorker {
    constructor() {
      worker = this;
    }
    postMessage() {}
    terminate() {
      terminated = true;
    }
    reply(data) {
      this.onmessage({ data });
    }
  }
  for (const [key, value] of Object.entries({
    Worker: TestWorker,
    OffscreenCanvas: Snapshot,
    document: fakeDocument,
    window: fakeWindow,
    ImageData: class {},
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() =>
      previous
        ? Object.defineProperty(globalThis, key, previous)
        : Reflect.deleteProperty(globalThis, key),
    );
  }
  let displayCallback;
  const sessionClock = {
    requestAnimationFrame(callback) {
      assert.equal(displayCallback, undefined);
      displayCallback = callback;
      return 1;
    },
    cancelAnimationFrame() {
      displayCallback = undefined;
    },
  };
  const subject = new HandOverlay(
    Object.assign(new EventTarget(), { append() {} }),
    (status) => states.push(status),
    () => true,
    sessionClock,
  );
  subject.renderer = {
    show: (...args) => poses.push(args),
    showBall: (ball) => parked.push(ball),
    clear() {},
    dispose() {},
  };
  const frame = { width: 1080, height: 1920 };
  const points = Array.from({ length: 21 }, () => ({
    x: 0.1,
    y: 0.3,
    z: -0.04,
  }));
  const metric = Array.from({ length: 21 }, () => ({
    x: 0.01,
    y: 0.03,
    z: -0.02,
  }));
  const result = {
    type: "result",
    delegate: "GPU",
    result: {
      landmarks: [points],
      worldLandmarks: [metric],
      handedness: [[{ categoryName: "Right" }]],
    },
  };
  subject.start();
  worker.reply({ type: "ready", delegate: "GPU" });
  assert.equal(
    parked.at(-1)?.held,
    false,
    "the ball is visible before the first hand",
  );
  clock = 100;
  subject.submit(frame, 100);
  clock = 200;
  subject.submit(frame, 200);
  assert.deepEqual(
    frames.filter((f) => f[0] === frame),
    [[frame, 0, 0, 1080, 1920, 0, 0, 360, 640]],
  );
  // On a cold start shader compilation can outlast both of the old
  // four-second frame and five-second inference deadlines.
  t.mock.timers.tick(8000);
  clock += 8000;
  assert.equal(states.at(-1), "loading");
  assert.equal(terminated, false);
  worker.reply(result);
  assert.equal(
    states.at(-1),
    "searching",
    "ignore a pose captured before cold startup finished",
  );
  assert.equal(poses.length, 0);
  const warmedAt = clock;
  function submit(time, register, crop) {
    clock = warmedAt + time;
    subject.submit(frame, clock, register, crop);
  }
  submit(100);
  worker.reply(result);
  assert.equal(states.at(-1), "tracked");
  assert.equal(poses.length, 1);
  submit(200);
  subject.clear();
  worker.reply(result);
  assert.equal(poses.length, 1);
  poses.length = 0;
  submit(300, (p) => ({ x: 1 - p.x, y: p.y }), {
    x: 140,
    y: 100,
    width: 800,
    height: 1000,
  });
  worker.reply(result);
  assert.deepEqual(frames.filter((f) => f[0] === frame).at(-1), [
    frame,
    140,
    100,
    800,
    1000,
    0,
    0,
    512,
    640,
  ]);
  assert.deepEqual(poses[0][0][8], { x: 0.9, y: 0.3, z: -0.04 });
  assert.equal(poses[0][1], metric);
  assert.equal(poses[0][2], "Right");
  assert.deepEqual(states, [
    "loading",
    "searching",
    "tracked",
    "searching",
    "tracked",
  ]);
  assert.equal(subject.wantsFrame(warmedAt + 305), false);
  subject.clear();
  const miss = {
    type: "result",
    result: { landmarks: [], worldLandmarks: [], handedness: [] },
  };
  for (const time of [400, 600, 800]) {
    submit(time);
    worker.reply(miss);
  }
  submit(1000);
  const [, x, y, w, h] = frames.filter((f) => f[0] === frame).at(-1);
  assert.equal(w, h);
  assert.ok(w < frame.width);
  worker.reply(result);
  assert.equal(poses.length, 2);
  const point = poses[1][0][8];
  assert.ok(Math.abs(point.x - (x + 0.1 * w) / frame.width) < 1e-6);
  assert.ok(Math.abs(point.y - (y + 0.3 * h) / frame.height) < 1e-6);
  assert.ok(Math.abs(point.z - (-0.04 * w) / frame.width) < 1e-6);
  subject.clear();
  submit(1100);
  worker.reply(result);
  submit(1200);
  const shifted = points.map((p) => ({ ...p, x: p.x + 0.06 }));
  worker.reply({
    ...result,
    result: { ...result.result, landmarks: [shifted] },
  });
  assert.equal(poses.length, 3);
  const draw = displayCallback;
  displayCallback = undefined;
  draw(performance.now() + 30);
  assert.equal(poses.length, 4);
  assert.ok(poses.at(-1)[0][8].x > points[8].x);
  assert.ok(poses.at(-1)[0][8].x < shifted[8].x);
  assert.ok(displayCallback, "XR display keeps stepping between inferences");
  // A fast worker should take each 30 Hz camera frame. It must still drop
  // new submissions while that frame is in flight.
  for (let index = 0; index < 30; index++) {
    const now = 1300 + (index * 1000) / 30;
    assert.equal(subject.wantsFrame(warmedAt + now), true);
    submit(now);
    assert.equal(subject.wantsFrame(clock + 100), false);
    worker.reply(miss);
  }
  assert.equal(
    displayCallback,
    undefined,
    "a missed hand stops pending motion",
  );
  // Fast inference on slow XR readbacks still represents a continuous hand.
  // Keep the glove and its grip available between positive observations.
  subject.clear();
  for (const time of [2500, 2980, 3460]) {
    submit(time);
    worker.reply(result);
    t.mock.timers.tick(480);
    assert.equal(states.at(-1), "tracked");
  }
  const drawsBeforeDispose = poses.length;
  submit(3950);
  subject.dispose();
  worker.reply(result);
  assert.equal(poses.length, drawsBeforeDispose);
  assert.ok(removed && terminated);
  assert.equal(subject.wantsFrame(500), false);
});
