import * as THREE from "three";
import { createMonster } from "../game/models";
import { contactShadow } from "../game/effects";

/** Origin at the feet, +Z forward. Place the group in a scene measured in metres. */
export function createFloorCreature() {
  const group = new THREE.Group();
  const model = createMonster();
  const shadow = contactShadow();
  group.add(shadow, model);
  group.scale.setScalar(0.34);
  group.userData.pose = model.userData.pose;
  return Object.assign(group, { model, shadow });
}

export function addCreatureLights(scene: THREE.Scene): void {
  const key = new THREE.DirectionalLight(0xfff0d8, 2.2);
  key.position.set(-3, 5, 3);
  const rim = new THREE.DirectionalLight(0xffffff, 1.1);
  rim.position.set(1, 3, -3);
  scene.add(new THREE.HemisphereLight(0xfff8df, 0x90a783, 1.25), key, rim);
}

export function disposeScene(root: THREE.Object3D): void {
  const resources = new Set<
    THREE.BufferGeometry | THREE.Material | THREE.Texture
  >();
  root.traverse((item) => {
    if (!(item instanceof THREE.Mesh)) return;
    resources.add(item.geometry);
    for (const material of Array.isArray(item.material)
      ? item.material
      : [item.material]) {
      resources.add(material);
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) resources.add(value);
      }
    }
  });
  for (const resource of resources) resource.dispose();
}
