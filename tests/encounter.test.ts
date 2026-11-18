import test from "node:test";
import assert from "node:assert/strict";
import type { ForceResult, Vec3 } from "../src/game/encounter.ts";
import {
  captureChance,
  Encounter,
  readGesture,
  launchToward,
} from "../src/game/encounter.ts";

test("capture probabilities combine tier, throw style and central hit, capped at 95 percent", () => {
  assert.equal(captureChance("standard", "normal", false), 0.75);
  assert.equal(captureChance("advanced", "normal", false), 0.85);
  assert.equal(captureChance("premium", "normal", false), 0.9);
  assert.equal(captureChance("standard", "fast", true), 0.9);
  assert.equal(captureChance("standard", "curve", false), 0.85);
  assert.equal(captureChance("premium", "curve", true), 0.95);
});

const path = (points: number[][]) => points.map(([x, y, t]) => ({ x, y, t }));
test("release classifier rejects resting pinches and uses measured speed and curvature", () => {
  assert.equal(
    readGesture(
      path([
        [0.5, 0.7, 0],
        [0.5, 0.7, 100],
        [0.51, 0.7, 160],
      ]),
    ),
    null,
  );
  assert.equal(
    readGesture(
      path([
        [0.5, 0.7, 0],
        [0.5, 0.65, 80],
        [0.5, 0.6, 160],
      ]),
    )?.style,
    "soft",
  );
  assert.equal(
    readGesture(
      path([
        [0.5, 0.7, 0],
        [0.5, 0.6, 80],
        [0.5, 0.5, 160],
      ]),
    )?.style,
    "normal",
  );
  assert.equal(
    readGesture(
      path([
        [0.5, 0.8, 0],
        [0.5, 0.6, 50],
        [0.5, 0.4, 100],
      ]),
    )?.style,
    "fast",
  );
  assert.equal(
    readGesture(
      path([
        [0.5, 0.8, 0],
        [0.67, 0.69, 50],
        [0.62, 0.48, 100],
      ]),
    )?.style,
    "curve",
  );
  assert.equal(
    readGesture(
      path([
        [0.5, 0.8, 0],
        [0.5, 0.4, 90],
        [0.5, 0.4, 600],
      ]),
    ),
    null,
  );
});

function run(
  target: Vec3,
  force: ForceResult,
  rng = () => 0.5,
  kind: "standard" | "advanced" | "premium" = "standard",
) {
  const game = new Encounter(rng);
  game.force = force;
  game.kind = kind;
  const start = { x: 0, y: 0.55, z: 3.2 };
  game.hold(start);
  game.throw(launchToward(start, target, "normal", 0));
  const phases = [game.phase],
    shakes: number[] = [];
  let sawBounce = false;
  for (let i = 0; i < 1000; i++) {
    game.step(1 / 90);
    if (phases.at(-1) !== game.phase) phases.push(game.phase);
    if (game.phase === "shaking" && shakes.at(-1) !== game.shake)
      shakes.push(game.shake);
    if (game.phase === "missed" && game.velocity.y > 0) sawBounce = true;
  }
  return { game, phases, shakes, sawBounce };
}

test("a central throw enters absorption, lands, shakes three times and stays captured", () => {
  const r = run({ x: 0, y: 0.82, z: 0 }, "success");
  assert.deepEqual(r.phases, [
    "thrown",
    "impact",
    "absorbing",
    "landing",
    "shaking",
    "success",
  ]);
  assert.deepEqual(r.shakes, [1, 2, 3]);
  assert.equal(r.game.probability, 0.85);
});
test("a failed capture escapes on its preselected shake and re-arms the encounter", () => {
  for (const [roll, expected] of [
    [0, [1]],
    [0.4, [1, 2]],
    [0.99, [1, 2, 3]],
  ] as const) {
    const r = run({ x: 0, y: 0.82, z: 0 }, "failure", () => roll);
    assert.deepEqual(r.shakes, expected);
    assert.deepEqual(r.phases.slice(-2), ["escaped", "ready"]);
  }
});
test("a wide throw clears the creature, hits the ground, bounces and resets", () => {
  const r = run({ x: 2.8, y: 0.82, z: 0 }, "success");
  assert.deepEqual(r.phases, ["thrown", "missed", "ready"]);
  assert.equal(r.sawBounce, true);
  assert.equal(r.game.probability, null);
});
test("encounter ignores new grabs in flight and reset clears motion", () => {
  const game = new Encounter();
  const start = { x: 0, y: 0.7, z: 3 };
  game.hold(start);
  game.throw(launchToward(start, { x: 0, y: 1, z: 0 }, "normal", 0));
  game.hold(start);
  assert.equal(game.phase, "thrown");
  game.reset();
  assert.equal(game.phase, "ready");
  assert.deepEqual(game.velocity, { x: 0, y: 0, z: 0 });
});

test("normal probability mode uses the selected ball and center hit for the decision at impact", () => {
  const target = { x: 0, y: 0.82, z: 0 };
  assert.ok(
    run(target, "auto", () => 0.88, "standard").phases.includes("escaped"),
  );
  assert.ok(
    run(target, "auto", () => 0.88, "advanced").phases.includes("success"),
  );
});

test("a sparse detector or touchscreen sample before release still yields its measured velocity", () => {
  const samples = path([
    [0.5, 0.72, 0],
    [0.5, 0.6, 150],
    [0.5, 0.48, 300],
    [0.5, 0.48, 404],
  ]);
  assert.equal(readGesture(samples)?.style, "soft");
});
