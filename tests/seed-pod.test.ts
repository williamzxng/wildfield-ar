import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createFieldBall } from "../src/ar/fieldBallModel";
import { disposeScene } from "../src/ar/creature";

test("the compact pod unfolds in three directions and closes to its original grip size", (t) => {
  const pod = createFieldBall("standard");
  t.after(() => disposeScene(pod));
  const husks = [1, 2, 3].map((i) => pod.getObjectByName("Spiral husk " + i)!);
  const heart = pod.getObjectByName("Amber seed") as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshStandardMaterial
  >;
  const tip = new THREE.Vector3(0, 0.54, 0);
  const tips = () => husks.map((husk) => husk.localToWorld(tip.clone()));
  const width = () =>
    new THREE.Box3().setFromObject(pod, true).getSize(new THREE.Vector3()).x;
  const initial = tips(),
    closedWidth = width(),
    glow = heart.material.emissiveIntensity;
  assert.ok(closedWidth > 0.58 && closedWidth < 0.61);
  pod.userData.setOpen(1);
  pod.userData.setGlow(1);
  const open = tips();
  assert.ok(
    open[0].distanceTo(open[1]) > 0.6 && open[1].distanceTo(open[2]) > 0.6,
  );
  assert.ok(width() > closedWidth * 1.4);
  assert.ok(heart.material.emissiveIntensity > glow);
  pod.userData.setOpen(0);
  pod.userData.setGlow(0);
  assert.deepEqual(tips(), initial);
  assert.equal(width(), closedWidth);
  assert.equal(heart.material.emissiveIntensity, glow);
});
