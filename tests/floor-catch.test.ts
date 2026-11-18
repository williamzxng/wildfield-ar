import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import * as THREE from "three";
import { FloorCatch } from "../src/ar/floorCatch";
import { disposeScene } from "../src/ar/creature";
import type { Phase } from "../src/game/encounter";

const width = 390,
  height = 844;
const flick = {
  style: "normal",
  vx: 0,
  vy: -0.7,
  speed: 0.7,
  spin: 2,
} as const;

function setup(t: TestContext, random = 0) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: () => ({
        getContext: () => ({
          createRadialGradient: () => ({ addColorStop() {} }),
          fillRect() {},
        }),
      }),
    },
  });
  t.after(() =>
    previous
      ? Object.defineProperty(globalThis, "document", previous)
      : Reflect.deleteProperty(globalThis, "document"),
  );
  const phases: Phase[] = [];
  const field = new FloorCatch(
    (phase) => phases.push(phase),
    () => random,
  );
  t.after(() => disposeScene(field.root));
  const anchor = new THREE.Group();
  anchor.position.set(0.7, -0.42, -1.3);
  anchor.rotation.y = -0.45;
  anchor.add(field.root);
  field.root.rotation.y = 0.7;
  const cam = new THREE.PerspectiveCamera(60, width / height, 0.02, 30);
  const center = new THREE.Vector3(0, 0.83, 0);
  const chest = field.root.localToWorld(center.clone());
  cam.position.copy(chest).add(new THREE.Vector3(0.35, 1.22, 1.62));
  cam.lookAt(chest);
  cam.updateMatrixWorld(true);
  let time = 0;
  const update = (dt = 1000 / 60) =>
    field.update(cam, (time += dt), width, height);
  const aim = () => {
    const p = field.root.localToWorld(center.clone()).project(cam);
    return { x: (1 + p.x) / 2, y: (1 - p.y) / 2 };
  };
  update();
  return { field, cam, aim, update, phases };
}

test("three distinct selectable floor balls stay registered as the camera moves and cancel back to their slots", (t) => {
  const { field, cam, update, phases } = setup(t);
  const original = field.targets(width, height);
  assert.deepEqual(
    original.map((t) => t.kind),
    ["standard", "advanced", "premium"],
  );
  original.forEach((ball, i) => {
    assert.ok(Math.abs(ball.x - (0.23 + i * 0.27)) < 1e-5);
    assert.ok(Math.abs(ball.y - 0.72) < 1e-5);
    assert.ok(ball.radiusPx > 10);
  });
  cam.position.x += 0.12;
  cam.updateMatrixWorld(true);
  update();
  const shifted = field.targets(width, height)[1];
  assert.ok(Math.abs(shifted.x - original[1].x) > 0.04);
  assert.equal(field.grab("advanced", shifted.x, shifted.y), true);
  assert.equal(phases.at(-1), "held");
  assert.deepEqual(field.targets(width, height), []);
  field.release(shifted.x, shifted.y, null);
  assert.equal(phases.at(-1), "ready");
  field.grab("advanced", shifted.x, shifted.y);
  field.pause();
  assert.equal(field.root.visible, false);
  assert.deepEqual(field.targets(width, height), []);
  update(9000);
  assert.equal(phases.at(-1), "ready");
  assert.deepEqual(field.targets(width, height)[1], shifted);
});

test("a directed flick uses the floor anchor for impact, absorption, three shakes, capture and replay", (t) => {
  const { field, aim, update, phases } = setup(t);
  const selected = field.targets(width, height)[2];
  field.grab(selected.kind, selected.x, selected.y);
  const p = aim();
  field.release(p.x, p.y, flick);
  field.pause();
  assert.equal(phases.at(-1), "thrown");
  update(10000);
  assert.equal(
    phases.at(-1),
    "thrown",
    "time with the tracking paused cannot complete the throw",
  );
  for (let i = 0; i < 470; i++) update();
  assert.deepEqual(phases, [
    "ready",
    "held",
    "thrown",
    "impact",
    "absorbing",
    "landing",
    "shaking",
    "shaking",
    "shaking",
    "success",
  ]);
  assert.equal(field.root.model.visible, false);
  assert.ok(field.root.getObjectByName("premium capsule")?.visible);
  field.restart();
  assert.equal(field.targets(width, height).length, 3);
  assert.equal(field.root.model.visible, true);
});

test("a wide flick lands harmlessly and a failed capture brings Mossprout back", (t) => {
  const { field, aim, update, phases } = setup(t, 0.99);
  const select = () => {
    const ball = field.targets(width, height)[0];
    assert.equal(field.grab(ball.kind, ball.x, ball.y), true);
  };
  select();
  field.release(0.99, 0.15, flick);
  for (let i = 0; i < 280; i++) update();
  assert.ok(phases.includes("missed"));
  assert.equal(phases.at(-1), "ready");
  select();
  const p = aim();
  field.release(p.x, p.y, flick);
  for (let i = 0; i < 580; i++) update();
  assert.ok(phases.includes("escaped"));
  assert.equal(phases.at(-1), "ready");
  assert.equal(field.root.model.visible, true);
});
