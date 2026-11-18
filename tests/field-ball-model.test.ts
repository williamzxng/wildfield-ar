import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createFieldBall } from "../src/ar/fieldBallModel";
import { disposeScene } from "../src/ar/creature";

test("the compact red-and-white ball opens at its back hinge, lights up and closes", (t) => {
  const ball = createFieldBall("standard");
  t.after(() => disposeScene(ball));
  const meshes: THREE.Mesh[] = [];
  ball.traverse((node) => {
    if (node instanceof THREE.Mesh) meshes.push(node);
  });
  assert.equal(meshes.length, 3, "body, hinged lid, and illuminated button");
  const colors = new Set<number>();
  const paint = new THREE.Color();
  for (const mesh of meshes) {
    const color = mesh.geometry.getAttribute("color");
    if (color) {
      for (let i = 0; i < color.count; i++)
        colors.add(paint.fromBufferAttribute(color, i).getHex());
    }
  }
  for (const tone of [0xdc4236, 0xf1eedb, 0x2c3436])
    assert.ok(colors.has(tone));
  const hinge = ball.getObjectByName("Lid hinge")!;
  const button = ball.getObjectByName("Button light") as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshStandardMaterial
  >;
  const bounds = () => new THREE.Box3().setFromObject(ball, true);
  const closed = bounds();
  const glow = button.material.emissiveIntensity;
  assert.ok(hinge.position.z < -0.25);
  assert.ok(closed.max.x > 0.295 && closed.max.x < 0.305);
  const lightBox = new THREE.Box3().setFromObject(button, true);
  assert.ok(lightBox.min.z > 0.3);
  ball.userData.setOpen(1);
  ball.userData.setGlow(1);
  assert.ok(bounds().max.y > closed.max.y + 0.18);
  assert.ok(button.material.emissiveIntensity > glow);
  ball.userData.setOpen(0);
  ball.userData.setGlow(0);
  assert.ok(bounds().equals(closed));
  assert.equal(button.material.emissiveIntensity, glow);
});
