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

test("one Poké Ball stays registered as the camera moves", (t) => {
  const { field, cam, update, phases } = setup(t);
  const original = field.targets(width, height);
  assert.deepEqual(
    original.map((target) => target.kind),
    ["standard"],
  );
  assert.ok(
    !field.root.getObjectByName("advanced capsule") &&
      !field.root.getObjectByName("premium capsule"),
  );
  assert.ok(
    Math.abs(original[0].x - 0.5) < 1e-5 &&
      Math.abs(original[0].y - 0.72) < 1e-5,
  );
  assert.ok(original[0].radiusPx > 10);
  cam.position.x += 0.12;
  cam.updateMatrixWorld(true);
  update();
  const [shifted] = field.targets(width, height);
  assert.ok(Math.abs(shifted.x - original[0].x) > 0.04);
  assert.equal(field.grab("advanced", shifted.x, shifted.y), false);
  assert.equal(field.grab("standard", shifted.x, shifted.y), true);
  assert.equal(phases.at(-1), "held");
  assert.deepEqual(field.targets(width, height), []);
  field.release(shifted.x, shifted.y, null);
  assert.equal(phases.at(-1), "ready");
  field.grab("standard", shifted.x, shifted.y);
  field.pause();
  assert.equal(field.root.visible, false);
  assert.deepEqual(field.targets(width, height), []);
  update(9000);
  assert.equal(phases.at(-1), "ready");
  assert.deepEqual(field.targets(width, height)[0], shifted);
});

test("a directed release from a low side grip reaches the projected creature", (t) => {
  const { field, cam, aim, update, phases } = setup(t);
  assert.equal(field.creatureTarget(), null);
  const [ball] = field.targets(width, height);
  assert.ok(field.grab(ball.kind, ball.x, ball.y));
  assert.deepEqual(field.creatureTarget(), aim());
  const facing = cam.quaternion.clone();
  cam.rotateY(Math.PI);
  cam.updateMatrixWorld(true);
  update();
  assert.equal(field.creatureTarget(), null);
  cam.quaternion.copy(facing);
  cam.updateMatrixWorld(true);
  update();
  field.move(0.81, 0.79, 0.1);
  for (let i = 0; i < 15; i++) update();
  field.release(0.81, 0.79, {
    style: "normal",
    speed: 0.84,
    spin: 0,
    vx: -0.09,
    vy: -0.11,
    aimed: true,
  });
  for (let i = 0; i < 180; i++) update();
  assert.ok(phases.includes("impact"));
});

test("the ball waits on the floor, fills the palm at hand depth, and launches at unchanged physical size", (t) => {
  const { field, cam, update } = setup(t);
  const mesh = field.root.getObjectByName("standard capsule")!;
  const shadow = field.root.getObjectByName(
    "Capsule floor shadow",
  ) as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  const ring = field.root.getObjectByName("Pickup proximity ring")!;
  const id = mesh.uuid,
    scale = mesh.scale.clone(),
    home = mesh.position.clone();
  const [target] = field.targets(width, height);
  const x = target.x + 0.09,
    y = target.y - 0.11;
  field.magnet("standard", x, y, 0.85);
  for (let i = 0; i < 12; i++) update();
  assert.ok(ring.visible);
  assert.deepEqual(
    mesh.position,
    home,
    "hand proximity alone cannot move the sphere",
  );
  const fingertipFloor = field.root.getObjectByName("Fingertip floor guide")!;
  const contact = fingertipFloor
    .getWorldPosition(new THREE.Vector3())
    .project(cam);
  assert.ok(fingertipFloor.visible);
  assert.ok(
    Math.abs((contact.x + 1) / 2 - x) * width < 3 &&
      Math.abs((1 - contact.y) / 2 - y) * height < 3,
  );
  assert.ok(
    fingertipFloor.position.distanceTo(shadow.position) > 0.1,
    "the contact guide and ball shadow have independent positions",
  );
  assert.deepEqual(
    field.targets(width, height)[0],
    target,
    "the reach cue must not make its own target drift",
  );
  const point = new THREE.Vector3();
  const projectedRadius = () => {
    const depth = -point
      .copy(mesh.position)
      .applyMatrix4(field.root.matrixWorld)
      .applyMatrix4(cam.matrixWorldInverse).z;
    return (
      (mesh.scale.x *
        0.3 *
        field.root.scale.x *
        Math.abs(cam.projectionMatrix.elements[5]) *
        height) /
      (2 * depth)
    );
  };
  const radiusAtPickup = projectedRadius();
  assert.ok(field.grab("standard", x, y));
  assert.deepEqual(
    mesh.position,
    home,
    "first held frame stays at the floor position",
  );
  assert.ok(!ring.visible && mesh.visible);
  field.move(0.63, 0.44, 0.15);
  update();
  assert.ok(
    projectedRadius() > radiusAtPickup && projectedRadius() < 0.15 * width,
    "handoff approaches the palm continuously",
  );
  for (let i = 0; i < 12; i++) update();
  const grip = field.view(width, height)!;
  assert.ok(
    Math.abs(grip.x - 0.63) < 0.0001 &&
      Math.abs(grip.y - 0.44) * height < grip.radiusPx / 2,
  );
  assert.ok(
    Math.abs(grip.radiusPx - 0.15 * width) < 0.001 &&
      Math.abs(projectedRadius() - grip.radiusPx) < 0.001,
    "the displayed mesh reaches the radius of the palm socket",
  );
  assert.ok(
    mesh.position.y > home.y &&
      shadow.position.y < home.y &&
      shadow.material.opacity < 0.82,
  );
  const release = mesh.position.clone();
  field.release(0.58, 0.51, flick, 0.03);
  assert.equal(mesh.uuid, id);
  assert.deepEqual(
    mesh.position,
    release,
    "flight starts at the visible center and not an inferred replacement",
  );
  assert.deepEqual(mesh.scale, scale);
  assert.ok(Math.abs(projectedRadius() - grip.radiusPx) < 0.001);
  update();
  assert.ok(mesh.position.distanceTo(release) > 0.001);
  assert.deepEqual(mesh.scale, scale);
});

test("following a low palm changes physical depth with hand size and keeps the captured floor radius as a minimum", (t) => {
  const { field, cam, update, phases } = setup(t);
  const [ground] = field.targets(width, height);
  const ball = field.root.getObjectByName("standard capsule")!;
  const physicalScale = ball.scale.clone();
  const position = () =>
    ball
      .getWorldPosition(new THREE.Vector3())
      .applyMatrix4(cam.matrixWorldInverse);
  field.grab(ground.kind, ground.x, ground.y, 0.12);
  field.move(0.66, 0.88, 0.12);
  for (let i = 0; i < 12; i++) update();
  const far = position();
  field.move(0.66, 0.88, 0.19);
  const near = position();
  assert.ok(near.z > far.z && Math.abs(near.z * 0.19 - far.z * 0.12) < 1e-5);
  let view = field.view(width, height)!;
  assert.ok(Math.abs(view.x - 0.66) < 1e-5 && Math.abs(view.y - 0.88) < 1e-5);
  assert.ok(Math.abs(view.radiusPx - 0.19 * width) < 1e-4);
  field.move(0.66, 0.88, 0.01);
  view = field.view(width, height)!;
  assert.ok(Math.abs(view.radiusPx - ground.radiusPx) < 1e-4);
  field.move(0.66, 0.88, 0.14);
  const origin = position();
  field.release(0.66, 0.88, { ...flick, vx: 0, vy: 0, forward: true });
  assert.ok(origin.distanceTo(position()) < 1e-7);
  assert.deepEqual(physicalScale, ball.scale);
  for (let i = 0; i < 150 && !phases.includes("impact"); i++) update();
  assert.ok(
    phases.includes("impact"),
    "launch from the foreground still reaches Mossprout",
  );
});

test("the large off-axis occluder matches perspective rays tangent to the physical shell", (t) => {
  const { field, cam, update } = setup(t);
  // A phone calibration can place the optical axis away from viewport center.
  cam.projectionMatrix.elements[8] = 0.12;
  cam.projectionMatrix.elements[9] = -0.07;
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  update();
  const [ground] = field.targets(width, height);
  const ball = field.root.getObjectByName("standard capsule")!;
  field.grab(ground.kind, ground.x, ground.y);
  field.move(0.82, 0.79, 0.18);
  for (let i = 0; i < 10; i++) update();
  const view = field.view(width, height)!;
  const mask = view.mask!;
  const center = ball.getWorldPosition(new THREE.Vector3());
  const radius = ball.getWorldScale(new THREE.Vector3()).x * 0.3;
  assert.ok(mask.majorPx > mask.minorPx && mask.x > view.x && mask.y > view.y);
  for (let i = 0; i < 24; i++) {
    const theta = (i * Math.PI) / 12;
    const a = Math.cos(theta) * mask.majorPx,
      b = Math.sin(theta) * mask.minorPx;
    const u =
      mask.x + (a * Math.cos(mask.angle) - b * Math.sin(mask.angle)) / width;
    const v =
      mask.y - (a * Math.sin(mask.angle) + b * Math.cos(mask.angle)) / height;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(2 * u - 1, 1 - 2 * v), cam);
    assert.ok(Math.abs(ray.ray.distanceToPoint(center) - radius) < 1e-6);
  }
  // A hand can leave the frame with half of the shell still on screen.
  field.move(1.03, 0.7, 0.18);
  const edge = field.view(width, height)!;
  assert.ok(edge.x > 1 && (edge.mask!.x - 1) * width < edge.mask!.majorPx);
});

test("a palm-locked shell follows wrist and camera rotations and launches from its displayed orientation", (t) => {
  const { field, cam, update } = setup(t);
  const shell = field.root.getObjectByName("standard capsule")!;
  const [target] = field.targets(width, height);
  const inCamera = () =>
    cam
      .getWorldQuaternion(new THREE.Quaternion())
      .invert()
      .multiply(shell.getWorldQuaternion(new THREE.Quaternion()));
  const before = inCamera();
  const palm = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0.42, -0.36, 0.12),
  );
  field.grab(target.kind, target.x, target.y);
  field.move(0.5, 0.5, undefined, palm);
  assert.ok(
    before.angleTo(inCamera()) < 1e-6,
    "grabbing must not turn the button",
  );
  const turn = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(-0.31, 0.67, 0.44),
  );
  field.move(0.5, 0.5, undefined, turn.clone().multiply(palm));
  const expected = turn.multiply(before);
  assert.ok(inCamera().angleTo(expected) < 1e-6);
  cam.rotateZ(0.28);
  cam.updateMatrixWorld();
  field.root.parent!.rotateY(-0.18);
  update();
  assert.ok(
    inCamera().angleTo(expected) < 1e-6,
    "the grip tracks the active viewer and floor transforms",
  );
  const lastHeld = shell.quaternion.clone();
  field.release(0.5, 0.5, flick);
  assert.ok(shell.quaternion.angleTo(lastHeld) < 1e-6);
});

test("a short flick catches Mossprout and the closed ball rests through the final glints", (t) => {
  const { field, aim, update, phases } = setup(t);
  const [selected] = field.targets(width, height);
  const mesh = field.root.getObjectByName("standard capsule")!;
  const glints = field.root.getObjectByName("Catch glints")!;
  const hinge = mesh.getObjectByName("Lid hinge")!;
  const finalShakePosition = new THREE.Vector3();
  const finalShakeRotation = new THREE.Quaternion();
  let glintFrames = 0;
  field.grab(selected.kind, selected.x, selected.y);
  const p = aim();
  const low = p.y + 0.19;
  field.move(p.x, low);
  for (let i = 0; i < 8; i++) update();
  field.release(p.x, low, flick);
  field.pause();
  assert.equal(phases.at(-1), "thrown");
  update(10000);
  assert.equal(phases.at(-1), "thrown", "clock pauses during tracking loss");
  for (let i = 0; i < 510; i++) {
    update();
    if (phases.at(-1) === "shaking") {
      finalShakeRotation.copy(mesh.quaternion);
      finalShakePosition.copy(mesh.position);
    }
    if (phases.at(-1) === "success") {
      assert.ok(
        mesh.quaternion.angleTo(finalShakeRotation) < 1e-6,
        "the button stays facing the same direction",
      );
      assert.ok(
        mesh.position.distanceTo(finalShakePosition) < 1e-6,
        "the ball stays on the floor through confirmation",
      );
      assert.equal(Math.abs(hinge.rotation.x), 0);
      assert.equal(field.root.model.visible, false, "Mossprout stays captured");
    }
    if (glints.visible) {
      glintFrames++;
      assert.equal(phases.at(-1), "success");
    }
  }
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
  assert.ok(glintFrames > 30 && glintFrames < 65, "single short sparkle burst");
  assert.ok(!glints.visible && !field.root.model.visible && mesh.visible);
  assert.ok(
    Math.abs(mesh.position.y - mesh.scale.x * 0.3) < 0.001,
    "rests on its actual shell radius",
  );
  field.restart();
  assert.equal(field.targets(width, height).length, 1);
  assert.ok(field.root.model.visible && !glints.visible);
});

test("a straight-out flick from a low, off-center palm carries forward to Mossprout", (t) => {
  const { field, aim, update, phases } = setup(t);
  const [ball] = field.targets(width, height);
  const target = aim();
  const x = target.x + 0.17,
    y = target.y + 0.32;
  field.grab(ball.kind, ball.x, ball.y);
  field.move(x, y);
  for (let i = 0; i < 10; i++) update();
  const mesh = field.root.getObjectByName("standard capsule")!;
  const start = mesh.position.clone();
  const push = { ...flick, vx: 0, vy: 0, speed: 0.68, forward: true };
  field.release(x, y, push);
  assert.deepEqual(mesh.position, start);
  for (let i = 0; i < 140 && !phases.includes("impact"); i++) update();
  assert.ok(
    phases.includes("impact"),
    "a push from down by the waist should reach the torso",
  );
  assert.ok(!phases.includes("missed"));
});

test("a sideways flick misses and a failed capture returns Mossprout without celebratory glints", (t) => {
  const { field, aim, update, phases } = setup(t, 0.99);
  const glints = field.root.getObjectByName("Catch glints")!;
  const select = () => {
    const [ball] = field.targets(width, height);
    assert.ok(field.grab(ball.kind, ball.x, ball.y));
  };
  const p = aim();
  select();
  field.release(p.x + 0.33, p.y + 0.17, { ...flick, vx: 1.1, vy: 0 });
  for (let i = 0; i < 280; i++) update();
  assert.ok(phases.includes("missed"));
  assert.equal(phases.at(-1), "ready");
  select();
  field.release(p.x, p.y, { ...flick, vx: 0, vy: 0 });
  for (let i = 0; i < 580; i++) {
    update();
    assert.equal(glints.visible, false);
  }
  assert.ok(phases.includes("escaped"));
  assert.equal(phases.at(-1), "ready");
  assert.ok(field.root.model.visible);
});
