import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { SurfacePlacement } from "../src/game/xr";

test("XR waits for a steady floor hit before spawning and keeps that world position", async (t) => {
  const session = Object.assign(new EventTarget(), {
    requestReferenceSpace: async () => ({}),
    requestHitTestSource: async () => ({ cancel() {} }),
    end: async () => {
      session.dispatchEvent(new Event("end"));
    },
  });
  const original = Object.getOwnPropertyDescriptor(navigator, "xr");
  Object.defineProperty(navigator, "xr", {
    configurable: true,
    value: { requestSession: async () => session },
  });
  t.after(() => {
    if (original) Object.defineProperty(navigator, "xr", original);
    else Reflect.deleteProperty(navigator, "xr");
  });
  const renderer = {
    xr: {
      enabled: false,
      setReferenceSpaceType() {},
      setSession: async () => {},
      getReferenceSpace: () => ({}),
    },
  };
  const stage = new THREE.Group();
  const placement = new SurfacePlacement(
    renderer as unknown as THREE.WebGLRenderer,
    stage,
    new THREE.Scene(),
  );
  let placements = 0;
  await placement.start(
    new EventTarget() as HTMLElement,
    () => placements++,
    () => {},
    () => {},
  );
  assert.equal(stage.visible, false);

  const floor = new THREE.Matrix4().makeTranslation(0, -1.4, -2);
  const frame = {
    getViewerPose: () => ({ transform: { position: { x: 0, y: 0, z: 0 } } }),
    getHitTestResults: () => [
      { getPose: () => ({ transform: { matrix: floor.elements } }) },
    ],
  } as unknown as XRFrame;
  floor.makeRotationX(1.2).setPosition(0, -1.4, -2);
  placement.update(frame, 0);
  placement.update(frame, 600);
  assert.equal(placement.placed, false);
  floor.makeTranslation(0, -1.4, -2);
  placement.update(frame, 700);
  floor.setPosition(0.7, -1.4, -2);
  placement.update(frame, 1000);
  placement.update(frame, 1250);
  assert.equal(placement.placed, false);
  placement.update(frame, 1450);
  assert.equal(placement.placed, true);
  assert.equal(stage.visible, true);
  floor.setPosition(3, -1.4, -2);
  placement.update(frame, 2500);
  assert.deepEqual(stage.position.toArray(), [0.7, -1.4, -2]);
  assert.equal(placements, 1);
  await placement.end();
  assert.equal(placement.active, false);
});
