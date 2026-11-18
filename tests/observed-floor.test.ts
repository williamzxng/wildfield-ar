import test from "node:test";
import assert from "node:assert/strict";
import { Quaternion, Vector3 } from "three";
import { observedFloor } from "../src/ar/observedFloor";

const eye = new Vector3(0, 1.4, 0);
const look = new Vector3(0, -1, -1).normalize();
const center = new Vector3(0, 0, -1.4);
const points = [
  new Vector3(0.05, 0.01, -1.43),
  new Vector3(0.16, 0, -1.27),
  new Vector3(-0.15, 0.02, -1.3),
].map((position) => ({ position }));

test("camera SLAM uses observed coplanar features even when a platform omits plane hits", () => {
  const contact = observedFloor(eye, look, [], points);
  assert.ok(contact && contact.distanceTo(center) < 0.04);
  // Moving the camera sideways and re-aiming at the same area retains its world location.
  const shifted = eye.clone().setX(0.7);
  const fromSide = observedFloor(
    shifted,
    center.clone().sub(shifted).normalize(),
    [],
    points,
  );
  assert.ok(fromSide && fromSide.distanceTo(center) < 0.05);
});

test("empty maps, guessed planes, walls, and collinear features cannot produce floor placement", () => {
  assert.equal(observedFloor(eye, look, [], []), null);
  const guessed = {
    type: "ESTIMATED_SURFACE",
    position: center,
    rotation: new Quaternion(),
  };
  assert.equal(observedFloor(eye, look, [guessed], []), null);
  const wall = {
    ...guessed,
    type: "DETECTED_SURFACE",
    rotation: new Quaternion().setFromAxisAngle(
      new Vector3(1, 0, 0),
      Math.PI / 2,
    ),
  };
  assert.equal(observedFloor(eye, look, [wall], []), null);
  assert.equal(
    observedFloor(
      eye,
      look,
      [],
      [-0.3, 0, 0.18, 0.27].map((x) => ({ position: new Vector3(x, 0, -1.4) })),
    ),
    null,
  );
  assert.equal(observedFloor(eye, look, [], points.slice(0, 1)), null);
  assert.equal(observedFloor(eye, new Vector3(0, 1, 0), [], points), null);
});

test("upward measured native surface can establish floor; high shelves are rejected", () => {
  const floor = {
    type: "DETECTED_SURFACE",
    position: center,
    rotation: new Quaternion(),
  };
  assert.deepEqual(observedFloor(eye, look, [floor], []), center);
  assert.equal(
    observedFloor(
      eye,
      look,
      [{ ...floor, position: new Vector3(0, 0.8, -1.4) }],
      [],
    ),
    null,
  );
});
