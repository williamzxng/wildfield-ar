import assert from "node:assert/strict";
import test from "node:test";
import {
  CatchGesture,
  type CatchMotion,
  type CatchTarget,
} from "../src/ar/catchGesture";
import type { BallKind } from "../src/game/encounter";

const w = 400,
  h = 800;
function hand(x: number, y: number, gap: number, hand = "Right") {
  const image = Array.from({ length: 21 }, () => ({ x, y, z: 0 }));
  image[4].x -= (gap * 45) / w;
  image[8].x += (gap * 45) / w;
  image[0].y += 90 / h;
  image[5].x -= 32 / w;
  image[17].x += 32 / w;
  return { image, handedness: hand };
}
function fixture(creatureTarget?: () => { x: number; y: number } | null) {
  const targets: CatchTarget[] = [
    { kind: "standard", x: 0.31, y: 0.72, radiusPx: 23 },
    { kind: "advanced", x: 0.5, y: 0.72, radiusPx: 12 },
    { kind: "premium", x: 0.53, y: 0.72, radiusPx: 18 },
  ];
  const grabbed: BallKind[] = [],
    moved: number[][] = [];
  const releases: { x: number; y: number; motion: CatchMotion | null }[] = [];
  const sizes: number[] = [];
  const hints: number[] = [];
  let cancellations = 0;
  const g = new CatchGesture({
    creatureTarget,
    targets: () => targets,
    magnet: (_kind, _x, _y, strength) => {
      hints.push(strength);
    },
    grab: (kind) => {
      grabbed.push(kind);
    },
    move: (x, y, size) => {
      moved.push([x, y]);
      if (size !== undefined) sizes.push(size);
    },
    release: (x, y, motion, size) => {
      releases.push({ x, y, motion });
      if (size !== undefined) sizes.push(size);
    },
    cancel: () => {
      cancellations++;
    },
  });
  const at = (t: number, x: number, y: number, gap: number, name = "Right") =>
    g.observe(hand(x, y, gap, name), w, h, t);
  const grab = () => {
    at(0, 0.505, 0.72, 0.1);
    assert.ok(at(60, 0.505, 0.72, 0.1));
  };
  return {
    g,
    grabbed,
    moved,
    releases,
    grab,
    at,
    sizes,
    hints,
    cancellations: () => cancellations,
  };
}

test("choose the nearest projected ground ball and stay latched through a gentle opening", () => {
  const { g, grab, grabbed, releases, at } = fixture();
  grab();
  assert.deepEqual(grabbed, ["advanced"]);
  const displayed = g.present(hand(0.75, 0.45, 0.09).image, w, h)!;
  assert.ok(displayed.held && displayed.kind === "advanced");
  assert.equal(displayed.x, 0.75);
  assert.ok(Math.abs(displayed.y - (0.45 + (90 * 0.42) / h)) < 1e-7);
  at(180, 0.51, 0.713, 0.12);
  at(280, 0.52, 0.706, 0.8);
  at(400, 0.52, 0.706, 0.8);
  assert.equal(releases.length, 0);
  assert.ok(g.present(undefined, w, h)?.held);
});

test("a nearby open hand previews the target and a confirmed relaxed pinch picks it up from several radii away", () => {
  const { g, at, hints, grabbed } = fixture();
  at(0, 0.5, 0.619, 0.83); // 81 CSS px from the projected ground ball
  assert.ok(hints.some((s) => s > 0));
  assert.deepEqual(grabbed, []);
  assert.equal(at(100, 0.5, 0.62, 0.4), false);
  assert.equal(at(150, 0.5, 0.62, 0.4), true);
  assert.equal(g.present(hand(0.5, 0.62, 0.4).image, w, h)?.kind, "advanced");
});

test("an already-pinched approach works after a brief dropout; an open reach alone never grabs", () => {
  const { g, at, grabbed } = fixture();
  at(0, 0.13, 0.14, 0.13);
  at(70, 0.14, 0.14, 0.13);
  at(140, 0.5, 0.64, 0.25);
  assert.deepEqual(grabbed, []);
  g.miss();
  assert.equal(at(320, 0.5, 0.65, 0.27), true);
  g.lose();
  at(400, 0.5, 0.65, 0.95);
  at(500, 0.5, 0.68, 0.84);
  assert.equal(grabbed.length, 1);
});

test("a carried ball fills the palm, grows with a closer hand, and never shrinks below its floor footprint", () => {
  const { g, grab, at, sizes } = fixture();
  grab();
  const a = g.present(hand(0.5, 0.7, 0.1).image, w, h)!;
  assert.ok(a.radiusPx >= 0.4 * 90 && a.radiusPx <= 0.5 * 90);
  const near = hand(0.54, 0.69, 0.13);
  near.image[0].y += 0.11;
  const b = g.present(near.image, w, h)!;
  assert.ok(b.radiusPx > a.radiusPx * 1.6);
  assert.equal(g.present(pushingHand(0.2, 0.15).image, w, h)?.radiusPx, 12);
  at(160, 0.54, 0.69, 0.15);
  at(300, 0.54, 0.69, 0.9);
  at(400, 0.54, 0.69, 0.9);
  assert.ok(sizes.length > 1);
  assert.ok(sizes.every((s) => s >= 12 / 400));
});

test("a relaxed, passing, or clipped hand cannot acquire the ball just by entering the camera", () => {
  const { g, at, grabbed } = fixture();
  for (let i = 0; i < 12; i++) at(50 * i, 0.5, 0.72, 0.42);
  assert.ok(
    !g.holding,
    "a neutral thumb-index spacing is not a confirmed pinch",
  );
  at(700, 0.2, 0.4, 0.17);
  for (let i = 0; i < 5; i++) at(760 + i * 45, 0.26 + i * 0.09, 0.72, 0.15);
  assert.ok(!g.holding, "a pinched flyby never settles over one target");
  const clipped = hand(0.5, 0.72, 0.14);
  clipped.image[0].y = 1.08;
  for (let i = 0; i < 5; i++) g.observe(clipped, w, h, 1020 + i * 50);
  assert.equal(grabbed.length, 0);
  at(1400, 0.5, 0.72, 0.83);
  at(1470, 0.5, 0.72, 0.38);
  at(1520, 0.5, 0.72, 0.85);
  assert.ok(!g.holding, "a one-frame pinch measurement cannot commit a grab");
  at(1600, 0.5, 0.72, 0.38);
  assert.ok(at(1680, 0.5, 0.72, 0.37));
});

test("camera roll and wrist foreshortening keep the held sphere at palm scale", () => {
  const { g, grab } = fixture();
  grab();
  const pose = articulated(false, 0.12);
  const base = g.present(pose.image, w, h, pose.world)!.radiusPx;
  const radians = 1.47;
  const rotate = (x: number, z: number) => [
    x * Math.cos(radians) + z * Math.sin(radians),
    z * Math.cos(radians) - x * Math.sin(radians),
  ];
  const world = pose.world.map((p) => {
    const [x, z] = rotate(p.x, p.z);
    return { ...p, x, z };
  });
  const image = pose.image.map((p) => {
    const [x, z] = rotate((p.x - 0.5) * w, p.z * w);
    return { ...p, x: 0.5 + x / w, z: z / w };
  });
  assert.ok(Math.abs(g.present(image, w, h, world)!.radiusPx - base) < 0.1);
});

test("the glove uses the floor sphere silhouette and stays in front while it approaches the grip", () => {
  const pose = hand(0.5, 0.72, 0.12);
  const floor = { kind: "standard" as const, x: 0.5, y: 0.72, radiusPx: 18 };
  const mask = { x: 0.49, y: 0.73, majorPx: 20, minorPx: 18, angle: 0.03 };
  let progress = 0,
    radiusPx = 18;
  const g = new CatchGesture({
    targets: () => [floor],
    grab: () => true,
    move() {},
    release() {},
    cancel() {},
    view: () => ({ ...floor, radiusPx, mask, gripProgress: progress }),
  });
  g.observe(pose, w, h, 0);
  g.observe(pose, w, h, 70);
  const starting = g.present(pose.image, w, h)!;
  assert.equal(starting.radiusPx, 18);
  assert.equal(starting.mask, mask);
  progress = 1;
  radiusPx = 40;
  const arrived = g.present(pose.image, w, h)!;
  assert.equal(arrived.radiusPx, 40);
  assert.ok(arrived.depth! > starting.depth! + 65);
});

test("a short light flick survives one missed frame and one partially open reading without a second open pose", () => {
  const { g, grab, at, releases } = fixture();
  grab();
  at(100, 0.505, 0.717, 0.1);
  at(150, 0.505, 0.7, 0.1);
  at(190, 0.505, 0.685, 0.1);
  g.miss();
  assert.equal(at(260, 0.505, 0.682, 0.46), true);
  assert.equal(releases.length, 1);
  assert.ok(releases[0].motion && releases[0].motion.vy < -0.15);
  g.lose();
  assert.equal(releases.length, 1);
});

test("the first opening captures measured flick velocity and direction even if confirmation arrives later", () => {
  const { g, grab, at, releases } = fixture();
  grab();
  at(120, 0.515, 0.64, 0.15);
  g.present(hand(0.12, 0.91, 0.05).image, w, h); // display-only poses have no vote or velocity.
  at(180, 0.525, 0.52, 0.15);
  // Ambiguous depth needs another observation, while velocity still
  // belongs to the first frame in which the opening was measured.
  const open = hand(0.535, 0.38, 0.8);
  const world = open.image.map((p) => ({
    x: (p.x * w) / 1000,
    y: (p.y * h) / 1000,
    z: 0,
  }));
  world[8] = { ...world[4] };
  g.observe({ ...open, world }, w, h, 240);
  assert.equal(releases.length, 0);
  assert.ok(at(500, 0.9, 0.83, 0.8));
  const shot = releases[0];
  assert.ok(shot.motion && shot.motion.vy < -1.5 && shot.motion.vx > 0);
  assert.ok(
    Math.abs(shot.x - 0.535) < 1e-7 &&
      Math.abs(shot.y - (0.38 + (90 * 0.42) / h)) < 1e-7,
  );
});

test("sparse samples still select and throw while a stale or missing track cannot launch", () => {
  const a = fixture();
  a.at(0, 0.5, 0.72, 0.15);
  assert.ok(
    a.at(750, 0.5, 0.72, 0.15),
    "slow tracking still confirms the pickup",
  );
  a.at(1150, 0.5, 0.45, 0.12);
  a.at(1550, 0.5, 0.18, 0.75);
  a.at(1950, 0.5, 0.18, 0.75);
  assert.ok(a.releases[0].motion && a.releases[0].motion.vy < -0.6);
  const b = fixture();
  b.grab();
  b.at(120, 0.5, 0.55, 0.12);
  b.g.miss();
  b.at(180, 0.5, 0.2, 0.8);
  b.at(250, 0.5, 0.2, 0.8);
  assert.equal(b.releases.length, 0);
  assert.ok(b.g.holding);
  const c = fixture();
  c.grab();
  c.at(120, 0.5, 0.5, 0.1);
  c.g.lose();
  c.at(180, 0.5, 0.2, 0.8);
  assert.equal(c.cancellations(), 1);
  assert.equal(c.releases.length, 0);
});

test("opening index and thumb asymmetrically over a stationary palm does not throw", () => {
  const { g, grab, releases } = fixture();
  grab();
  for (const t of [100, 150, 200]) {
    const pose = hand(0.505, 0.72, 0.1);
    pose.image[8].y -= 0.2;
    g.observe(pose, w, h, t);
  }
  assert.equal(releases.length, 0);
  assert.ok(g.holding);
});

// Scale the stable palm points around their center, leaving its screen aim
// fixed. Finger separation is independent of this depth-only movement.
function pushingHand(scale: number, gap: number, driftX = 0) {
  const pose = hand(0.505 + driftX, 0.72, gap);
  const cy = 0.72 + 90 / (h * 5);
  for (const p of pose.image) {
    p.x = 0.505 + driftX + (p.x - 0.505 - driftX) * scale;
    p.y = cy + (p.y - cy) * scale;
  }
  return pose;
}

// Each joint is independent. Opening the thumb away from the index changes
// their gap while the three remaining fingers can stay wrapped around the ball.
function articulated(closed: boolean, gap: number, scale = 1, lift = 0) {
  const points = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  points[0].y = 74;
  for (const [i, base] of [5, 9, 13, 17].entries()) {
    const x = -32 + i * 21;
    points[base] = { x, y: 0, z: 0 };
    const joints = closed
      ? [
          [-20, -14],
          [-18, -35],
          [5, -26],
        ]
      : [
          [-36, -3],
          [-62, -4],
          [-83, -3],
        ];
    for (const [j, [y, z]] of joints.entries())
      points[base + j + 1] = { x, y, z };
  }
  points[4] = { ...points[8], x: points[8].x + gap * 74 };
  return {
    image: points.map((p) => ({
      x: 0.5 + (p.x * scale) / w,
      y: 0.72 + ((p.y - 15) * scale) / h + lift,
      z: (p.z * scale) / w,
    })),
    world: points.map((p) => ({ x: p.x / 1000, y: p.y / 1000, z: p.z / 1000 })),
    handedness: "Right",
  };
}

// Open the finger joints independently of palm travel.
function loosening(amount: number, dx = 0, dy = 0, scale = 1) {
  const from = articulated(true, 0.82),
    to = articulated(false, 0.82);
  const world = from.world.map((p, i) => ({
    x: p.x + (to.world[i].x - p.x) * amount,
    y: p.y + (to.world[i].y - p.y) * amount,
    z: p.z + (to.world[i].z - p.z) * amount,
  }));
  const image = world.map((p) => ({
    x: 0.5 + (1000 * p.x * scale + dx) / w,
    y: 0.72 + ((1000 * p.y - 15) * scale + dy) / h,
    z: (1000 * p.z * scale) / w,
  }));
  return { image, world, handedness: "Right" };
}

test("a short reach toward the visible creature and a partial finger opening releases from below and to its side", () => {
  for (const mode of [
    "toward",
    "away",
    "curled",
    "pan",
    "offscreen",
    "already open",
    "stopped",
  ]) {
    const target = { x: 0.38, y: 0.49 };
    const { g, releases } = fixture(() =>
      mode === "offscreen" ? null : { ...target },
    );
    const see = (t: number, opened: number, dx = 0, dy = 0) =>
      g.observe(loosening(opened, dx, dy), w, h, t);
    see(0, 1);
    see(65, 0);
    see(125, 0);
    assert.ok(g.holding);
    see(250, 0, 55, 28);
    see(380, 0, 55, 28);
    see(500, 0, 55, 28);
    if (mode === "already open") {
      see(540, 0.4, 55, 28);
      see(590, 0.4, 55, 28);
      see(635, 0.4, 55, 28);
    }
    const dir = mode === "away" ? -1 : 1;
    const dx = -6 * dir,
      dy = -12 * dir;
    if (mode === "pan") {
      target.x += dx / w;
      target.y += dy / h;
    }
    if (mode === "stopped") {
      see(530, 0, 55 + dx, 28 + dy);
      see(580, 0, 55 + dx, 28 + dy);
      see(630, 0, 55 + dx, 28 + dy);
    }
    see(680, mode === "curled" ? 0 : 0.4, 55 + dx, 28 + dy);
    assert.equal(releases.length, mode === "toward" ? 1 : 0, mode);
    if (releases.length) assert.ok(releases[0].motion?.aimed);
  }
});

test("opening a settled pinch toward Mossprout and a partial uncurl during a measured depth push each release", () => {
  const targeted = fixture(() => ({ x: 0.5, y: 0.46 }));
  for (const [time, gap, lift] of [
    [0, 0.12, 0],
    [70, 0.12, 0],
    [350, 0.12, 0],
    [420, 0.12, 0],
    [590, 0.45, -0.018],
  ]) {
    targeted.g.observe(articulated(false, gap, 1, lift), w, h, time);
  }
  assert.ok(targeted.releases[0]?.motion?.aimed);
  const practice = fixture();
  for (const [time, opened, scale] of [
    [0, 1, 1],
    [75, 0, 1],
    [145, 0, 1],
    [300, 0, 1],
    [425, 0, 0.975],
    [520, 0.4, 0.946],
  ]) {
    practice.g.observe(loosening(opened, 0, 0, scale), w, h, time);
  }
  assert.ok(practice.releases[0]?.motion?.forward);
});

// Rotate a rigid palm around the stationary wrist on a diagonal axis in the
// image plane. Both projected palm spans shorten and the knuckles drift.
function inspecting(
  turn: number,
  closed: boolean,
  gap: number,
  shift = 0,
  scale = 1,
  axisAngle = Math.PI / 4,
) {
  const pose = articulated(closed, gap);
  const wrist = pose.world[0];
  const c = Math.cos(turn),
    s = Math.sin(turn),
    ax = Math.sin(axisAngle),
    ay = Math.cos(axisAngle);
  const world = pose.world.map((p) => {
    const x = p.x - wrist.x,
      y = p.y - wrist.y,
      z = p.z - wrist.z;
    const axial = (x * ax + y * ay) * (1 - c);
    return {
      x: wrist.x + x * c + ay * z * s + ax * axial,
      y: wrist.y + y * c - ax * z * s + ay * axial,
      z: wrist.z + z * c + (ax * y - ay * x) * s,
    };
  });
  const image = world.map((p) => ({
    x: 0.5 + shift + ((p.x - wrist.x) * 1000 * scale) / w,
    y: 0.72 + ((wrist.y - 0.015 + (p.y - wrist.y) * scale) * 1000) / h,
    z: ((p.z - wrist.z) * 1000 * scale) / w,
  }));
  return { world, image, handedness: pose.handedness };
}

test("turning a held ball for inspection keeps it in the hand even as the pinch relaxes", () => {
  for (const metric of [true, false]) {
    const { g, releases } = fixture();
    const inspect = (t: number, angle: number, gap: number) => {
      const pose = inspecting(angle, false, gap);
      g.observe({ ...pose, world: metric ? pose.world : undefined }, w, h, t);
    };
    inspect(0, 0, 0.1);
    inspect(70, 0, 0.1);
    assert.ok(g.holding);
    inspect(140, 0.32, 0.16);
    inspect(220, 0.68, 0.4);
    inspect(280, 1.1, 0.53);
    assert.ok(g.holding);
    assert.equal(releases.length, 0);
  }
});

test("a side-on inspection around a planted wrist cannot throw sideways when the fingers relax", () => {
  const { g, releases } = fixture();
  let time = 0;
  const see = (degrees: number, curled: boolean, gap: number) => {
    const pose = inspecting((degrees * Math.PI) / 180, curled, gap, 0, 1, 1.13);
    g.observe(pose, w, h, time);
    time += 100;
  };
  see(0, false, 0.12);
  see(0, false, 0.12);
  for (const angle of [14, 28, 42, 56, 70, 70, 70, 78.75, 87.5])
    see(angle, true, 0.85);
  for (const angle of [96.25, 105, 105, 105]) see(angle, false, 0.9);
  assert.ok(g.holding);
  assert.deepEqual(releases, []);
});

test("rolling a cupped grip and repositioning it tolerates a spurious open reading, then a new flick throws", () => {
  const { g, releases } = fixture();
  const see = (
    t: number,
    turn: number,
    closed: boolean,
    gap: number,
    shift = 0,
    scale = 1,
  ) => g.observe(inspecting(turn, closed, gap, shift, scale), w, h, t);
  see(0, 0, false, 0.1);
  see(70, 0, false, 0.1);
  see(150, 0, true, 0.78);
  see(230, 0.35, true, 0.8, 0.025);
  see(310, 0.75, false, 0.84, 0.057);
  see(370, 1.02, true, 0.79, 0.085);
  see(440, 0.8, true, 0.83, 0.05);
  assert.ok(g.holding);
  assert.equal(releases.length, 0);
  see(660, 0.8, true, 0.82, 0.05);
  see(840, 0.8, true, 0.82, 0.05);
  see(940, 0.8, true, 0.82, 0.05, 0.95);
  see(1010, 0.8, false, 0.86, 0.05, 0.9);
  assert.equal(releases[0]?.motion?.forward, true);
});

test("the visible palm can grasp while the pinching fingertips reach beyond the ball", () => {
  const { g, grabbed } = fixture();
  const pose = articulated(false, 0.12);
  for (const p of pose.image) p.y -= 0.024;
  g.observe(pose, w, h, 0);
  g.observe(pose, w, h, 80);
  assert.ok(g.holding);
  assert.equal(grabbed.length, 1);
});

test("perspective during an inspection roll stays latched and a forward throw can include some wrist turn", () => {
  // Rotate around the stationary wrist 38 cm from the lens. Its knuckles
  // really move in depth, even though the player hasn't pushed their arm.
  for (const sign of [1, -1]) {
    const { g, releases } = fixture();
    let t = 0;
    const see = (angle: number, gap: number, distance = 0.38) => {
      const { world, handedness } = inspecting(angle, false, gap);
      const wrist = world[0];
      const image = world.map((p) => {
        const z = p.z - wrist.z;
        return {
          x: 0.5 + ((p.x - wrist.x) * 590) / ((distance + z) * w),
          y: 0.78 + ((p.y - wrist.y) * 590) / ((distance + z) * h),
          z: (z * 590) / (distance * w),
        };
      });
      g.observe({ world, image, handedness }, w, h, (t += 80));
    };
    see(0, 0.1);
    see(0, 0.1);
    assert.ok(g.holding);
    for (const [i, angle] of [
      0.18, 0.4, 0.65, 0.95, 1.16, 1.3, 1.05, 0.73, 0.37, 0,
    ].entries()) {
      see(angle * sign, Math.min(0.78, 0.12 + i * 0.09));
      assert.ok(g.holding);
    }
    for (let i = 0; i < 4; i++) see(0, 0.13);
    see(0.09, 0.13, 0.398);
    see(0.19, 0.85, 0.425);
    see(0.21, 0.88, 0.425);
    assert.equal(releases[0]?.motion?.forward, true);
  }
});

test("an open palm can scoop the ball by curling the fingers without touching thumb and index", () => {
  const { g, grabbed } = fixture();
  g.observe(articulated(false, 0.94), w, h, 0);
  assert.equal(grabbed.length, 0);
  g.observe(articulated(true, 0.9), w, h, 100);
  assert.equal(grabbed.length, 0);
  g.observe(articulated(true, 0.9), w, h, 150);
  assert.equal(grabbed.length, 1);
  assert.ok(g.holding);
});

test("curling and loosening the thumb keeps a flicking fist latched, then uncurling throws without a pinch change", () => {
  const { g, releases } = fixture();
  const see = (t: number, closed: boolean, gap: number, scale = 1) =>
    g.observe(articulated(closed, gap, scale), w, h, t);
  see(0, false, 0.08);
  see(70, false, 0.08);
  assert.ok(g.holding);
  see(160, true, 0.86);
  see(260, true, 1.05, 0.93);
  see(320, true, 1.02, 0.9);
  assert.ok(g.holding);
  assert.equal(releases.length, 0);
  see(370, false, 0.91, 0.9);
  assert.equal(releases[0]?.motion?.forward, true);
  assert.ok(!g.holding);
});

test("lifting a pinch and then moving just the thumb away keeps the ball while the fingers wrap", () => {
  const { g, releases } = fixture(() => ({ x: 0.5, y: 0.4 }));
  const see = (t: number, closed: boolean, gap: number, lift: number) =>
    g.observe(articulated(closed, gap, 1, lift), w, h, t);
  see(0, false, 0.1, 0);
  see(75, false, 0.1, 0);
  see(140, false, 0.1, -0.04);
  see(220, false, 0.84, -0.11);
  see(310, false, 0.9, -0.15);
  see(390, true, 0.94, -0.16);
  assert.ok(g.holding);
  assert.equal(releases.length, 0);
  // Opening multiple fingers on a deliberate screen-directed sweep still launches.
  see(550, true, 0.94, -0.16);
  see(640, true, 0.94, -0.2);
  see(710, false, 0.94, -0.27);
  assert.ok(releases[0]?.motion && releases[0].motion.vy < -0.4);
});

test("a deliberate forward flick and opening a pinch still works with straight long fingers", () => {
  const { g, releases } = fixture();
  const see = (t: number, gap: number, scale: number) =>
    g.observe(articulated(false, gap, scale), w, h, t);
  see(0, 0.12, 1);
  see(70, 0.12, 1);
  see(160, 0.15, 0.95);
  see(210, 0.78, 0.9);
  assert.equal(releases[0]?.motion?.forward, true);
});

test("a past cupped push cannot launch later when the wrist turns in place to inspect the ball", () => {
  const { g, releases } = fixture();
  const see = (t: number, angle: number, closed: boolean, scale: number) =>
    g.observe(
      inspecting(angle, closed, closed ? 0.82 : 0.1, 0, scale),
      w,
      h,
      t,
    );
  see(0, 0, false, 1);
  see(70, 0, false, 1);
  see(140, 0, true, 1);
  see(220, 0, true, 0.93);
  see(290, 0.68, false, 0.93);
  see(370, 0.73, false, 0.93);
  assert.ok(g.holding);
  assert.deepEqual(releases, []);
});

test("stationary finger opening latches indefinitely; only a new opening edge can release a later throw", () => {
  const { g, releases } = fixture();
  const see = (t: number, closed: boolean, scale = 1) =>
    g.observe(articulated(closed, 0.92, scale), w, h, t);
  see(0, false);
  see(75, true);
  see(115, true);
  see(150, false);
  see(260, false);
  see(550, false);
  see(700, false, 0.9);
  see(790, false, 0.85);
  assert.ok(g.holding);
  assert.equal(releases.length, 0);
  see(1100, true);
  see(1180, true, 0.94);
  see(1260, false, 0.9);
  assert.equal(releases.length, 1);
  assert.equal(releases[0]?.motion?.forward, true);
});

test("a forward push and partial opening throw with the palm fixed on screen", () => {
  const { g, grab, releases } = fixture();
  grab();
  g.observe(pushingHand(0.98, 0.11), w, h, 120);
  g.observe(pushingHand(0.93, 0.14), w, h, 200);
  assert.equal(g.observe(pushingHand(0.93, 0.46), w, h, 340), true);
  assert.equal(releases.length, 1);
  assert.equal(releases[0].motion?.forward, true);
});

test("a forward push can follow the open reading by a single camera frame", () => {
  const { g, grab, releases } = fixture();
  grab();
  g.observe(pushingHand(1, 0.82), w, h, 125);
  assert.equal(releases.length, 0);
  g.observe(pushingHand(0.92, 0.82), w, h, 220);
  assert.equal(releases[0]?.motion?.forward, true);
});

test("a cupped ball stays held while turning side-on, then one sparse forward opening throws", () => {
  const { g, releases } = fixture();
  const see = (t: number, degrees: number, closed: boolean, scale: number) => {
    const pose = articulated(closed, closed ? 0.8 : 0.12);
    const a = (degrees * Math.PI) / 180;
    const world = pose.world.map(({ x, y, z }) => ({
      x: x * Math.cos(a) + z * Math.sin(a),
      y,
      z: z * Math.cos(a) - x * Math.sin(a),
    }));
    const image = world.map((p) => ({
      x: 0.5 + (p.x * 1000 * scale) / w,
      y: 0.72 + ((p.y - 0.015) * 1000 * scale) / h,
      z: (p.z * 1000 * scale) / w,
    }));
    g.observe({ image, world, handedness: "Right" }, w, h, t);
  };
  see(0, 0, false, 1);
  see(75, 0, false, 1);
  see(140, 0, true, 1);
  for (const [i, angle] of [18, 35, 49, 55, 57].entries()) {
    see(220 + 80 * i, angle, true, 1);
    if (angle === 49) g.miss();
    assert.ok(g.holding);
  }
  see(690, 57, true, 1);
  see(890, 67, false, 0.87);
  assert.equal(releases[0]?.motion?.forward, true);
});

test("an open reading arriving one sparse camera observation before the push still releases", () => {
  const { g, grab, releases } = fixture();
  grab();
  g.observe(pushingHand(1, 0.8), w, h, 140);
  g.observe(pushingHand(0.87, 0.81), w, h, 475);
  assert.equal(releases[0]?.motion?.forward, true);
});

test("small forward finger releases work edge-on while a wrist inspection stays latched", () => {
  for (const handedness of ["Right", "Left"]) {
    for (const [start, end, scale, dt] of [
      [72, 72, 0.97, 180],
      [85, 93, 0.96, 200],
      [96, 100, 0.96, 310],
      [89, 96, 1, 160],
      [89, 96, 0.99, 160],
    ]) {
      const { g, releases } = fixture();
      const see = (
        time: number,
        degrees: number,
        curled: boolean,
        size: number,
      ) => {
        const base = articulated(curled, curled ? 0.85 : 0.12);
        const angle = (degrees * Math.PI) / 180;
        const world = base.world.map((p) => {
          const x = handedness === "Right" ? p.x : -p.x;
          return {
            x: x * Math.cos(angle) + p.z * Math.sin(angle),
            y: p.y,
            z: p.z * Math.cos(angle) - x * Math.sin(angle),
          };
        });
        const image = world.map((p) => ({
          x: 0.5 + (p.x * size * 1000) / w,
          y: 0.72 + ((p.y - 0.015) * size * 1000) / h,
          z: (p.z * size * 1000) / w,
        }));
        g.observe({ image, world, handedness }, w, h, time);
      };
      see(0, 0, false, 1);
      see(65, 0, false, 1);
      see(140, 0, true, 1);
      let time = 140;
      for (const degrees of [24, 49, 71, 94, 108, start]) {
        see((time += 80), degrees, true, 1);
        assert.ok(g.holding);
      }
      see((time += 230), start, true, 1);
      see(time + dt, end, false, scale);
      assert.equal(
        !!releases[0]?.motion?.forward,
        scale < 0.985,
        `${handedness} at ${start}–${end}° with scale ${scale} over ${dt} ms`,
      );
      assert.equal(g.holding, scale >= 0.985);
    }
  }
});

test("a small push on either side of a sparse finger-opening observation releases once", () => {
  for (const openFirst of [true, false]) {
    const { g, grab, releases } = fixture();
    grab();
    g.observe(pushingHand(1, 0.11), w, h, 150);
    g.observe(
      pushingHand(openFirst ? 1 : 0.96, openFirst ? 0.78 : 0.11),
      w,
      h,
      360,
    );
    assert.ok(g.holding);
    g.observe(pushingHand(0.96, 0.8), w, h, 660);
    assert.equal(releases.length, 1);
    assert.ok(releases[0].motion?.forward);
  }
});

test("depth wins over a small sideways wobble while a broad sweep keeps its direction", () => {
  for (const sweep of [0.047, 0.23]) {
    const { g, grab, releases } = fixture();
    grab();
    g.observe(pushingHand(0.97, 0.13, sweep * 0.5), w, h, 115);
    g.observe(pushingHand(0.92, 0.58, sweep), w, h, 180);
    assert.ok(releases[0]?.motion);
    if (sweep < 0.1) assert.equal(releases[0].motion.forward, true);
    else assert.ok(releases[0].motion.vx > 1);
  }
});

test("a brisk release can reinforce a small push; a still snap keeps the ball latched", () => {
  for (const scale of [0.96, 1]) {
    const { g, grab, releases } = fixture();
    grab();
    g.observe(pushingHand(1, 0.12), w, h, 150);
    g.observe(pushingHand(scale, 0.79), w, h, 235);
    g.observe(pushingHand(scale, 0.83), w, h, 300);
    assert.equal(releases.length, scale < 1 ? 1 : 0);
    assert.equal(!!releases[0]?.motion?.forward, scale < 1);
  }
});

test("metric fingertip separation can release a measured push when opening is foreshortened", () => {
  const { g, releases } = fixture();
  const observe = (t: number, scale: number, zGap: number) => {
    const pose = pushingHand(scale, 0.15);
    const world = pose.image.map((p) => ({
      x: (p.x * w) / 1000,
      y: (p.y * h) / 1000,
      z: 0,
    }));
    world[8].z = zGap;
    g.observe({ ...pose, world }, w, h, t);
  };
  observe(0, 1, 0);
  observe(60, 1, 0);
  assert.ok(g.holding);
  observe(130, 0.96, 0);
  observe(220, 0.91, 0.043);
  assert.equal(releases[0]?.motion?.forward, true);
});

test("a fast palm flick plus one clearly open hand launches before it leaves the camera", () => {
  const { g, grab, at, releases, cancellations } = fixture();
  grab();
  at(110, 0.5, 0.65, 0.11);
  at(160, 0.49, 0.55, 0.14);
  const open = hand(0.48, 0.42, 0.7);
  const world = open.image.map((p) => ({
    x: (p.x * w) / 1000,
    y: (p.y * h) / 1000,
    z: 0,
  }));
  assert.ok(g.observe({ ...open, world }, w, h, 210));
  g.lose();
  assert.equal(releases.length, 1);
  assert.ok(releases[0].motion && releases[0].motion.vy < -1.6);
  assert.equal(cancellations(), 0);
});

test("one ambiguous open pose during a flick followed by loss only parks the ball", () => {
  const { g, grab, at, releases, cancellations } = fixture();
  grab();
  at(110, 0.5, 0.65, 0.12);
  at(160, 0.49, 0.54, 0.13);
  const open = hand(0.48, 0.4, 0.95);
  const world = open.image.map((p) => ({
    x: (p.x * w) / 1000,
    y: (p.y * h) / 1000,
    z: 0,
  }));
  world[8] = { ...world[4] };
  assert.equal(g.observe({ ...open, world }, w, h, 210), false);
  g.lose();
  assert.equal(releases.length, 0);
  assert.equal(cancellations(), 1);
});

test("a stray single reading, duplicate timestamp and switched hand cannot trigger an unintended grab or throw", () => {
  const { g, at, grabbed, releases, cancellations } = fixture();
  at(0, 0.05, 0.08, 0.1);
  at(50, 0.05, 0.08, 0.1);
  at(100, 0.5, 0.72, 0.1);
  assert.deepEqual(grabbed, []);
  assert.equal(at(100, 0.5, 0.72, 0.1), false);
  assert.equal(g.present(undefined, w, h), undefined);
  assert.equal(at(300, 0.5, 0.72, 0.1), true);
  assert.equal(at(350, 0.5, 0.39, 0.8, "Left"), true);
  assert.equal(cancellations(), 1);
  assert.deepEqual(releases, []);
});
