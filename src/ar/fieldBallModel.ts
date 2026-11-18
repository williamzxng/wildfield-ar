import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createBall, type BallTier } from "../game/models";
import { disposeScene } from "./creature";

/** Preserve the capsule's opening hinge and luminous button, batching the
 * painted shells and hardware into three draws for the mobile camera view. */
export function createFieldBall(kind: BallTier) {
  const original = createBall(kind, true);
  original.updateMatrixWorld(true);
  const hinge = original.getObjectByName("Lid hinge")!;
  const light = original.getObjectByName("Button light") as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshStandardMaterial
  >;
  const body = new THREE.Group();
  body.name = original.name;
  const lid = new THREE.Group();
  lid.name = hinge.name;
  lid.position.copy(hinge.position);
  body.add(lid);
  const painted = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.37,
    metalness: 0.16,
  });
  const color = new THREE.Color();
  const transform = new THREE.Matrix4();
  function batch(
    root: THREE.Object3D,
    parent: THREE.Object3D,
    skipHinge: boolean,
  ) {
    const parts: THREE.BufferGeometry[] = [];
    const inverse = root.matrixWorld.clone().invert();
    function collect(node: THREE.Object3D) {
      if ((skipHinge && node === hinge) || node === light) return;
      if (node instanceof THREE.Mesh) {
        const geometry = node.geometry
          .clone()
          .applyMatrix4(transform.multiplyMatrices(inverse, node.matrixWorld));
        geometry.deleteAttribute("uv");
        const count = geometry.attributes.position.count;
        const colors = new Float32Array(count * 3);
        color.copy(node.material.color);
        for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
        geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        parts.push(geometry);
      }
      for (const child of node.children) collect(child);
    }
    collect(root);
    const merged = mergeGeometries(parts)!;
    parent.add(new THREE.Mesh(merged, painted));
    for (const part of parts) part.dispose();
  }
  batch(original, body, true);
  batch(hinge, lid, false);
  const button = new THREE.Mesh(
    light.geometry.clone().applyMatrix4(light.matrixWorld),
    light.material.clone(),
  );
  button.name = light.name;
  body.add(button);
  body.userData.setOpen = (value: number) => {
    lid.rotation.x = -1.85 * THREE.MathUtils.clamp(value, 0, 1);
  };
  body.userData.setGlow = (value: number) => {
    button.material.emissiveIntensity =
      0.035 + 2.35 * THREE.MathUtils.clamp(value, 0, 1);
  };
  disposeScene(original);
  return body;
}
