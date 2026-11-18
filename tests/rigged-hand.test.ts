import test from "node:test";
import assert from "node:assert/strict";
import { Matrix4, Vector3 } from "three";
import { RiggedHandModel } from "../src/ar/riggedHand";

// Read the rig's bind joints, then independently project known metric poses.
function fixture() {
  const rig = new RiggedHandModel();
  const joints = rig.mesh.skeleton.bones
    .slice(0, 21)
    .map((b) => b.getWorldPosition(new Vector3()));
  return { rig, joints };
}
function project(joints: Vector3[], offsetX = 0.53) {
  const world = joints.map((p) => ({ x: p.x, y: -p.y, z: -p.z }));
  const image = world.map((p) => ({
    x: offsetX + (p.x * 1600) / 390,
    y: 0.77 + (p.y * 1600) / 844,
    z: (p.z * 1600) / 390,
  }));
  return { world, image };
}
function close(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-5, a + " != " + b);
}

test("the thumb web and all four knuckle saddles form one closed glove skin", () => {
  const { rig } = fixture();
  try {
    const geometry = rig.mesh.geometry;
    const count = geometry.getAttribute("position").count;
    const neighbors = Array.from({ length: count }, () => new Set<number>());
    const directedEdges = new Set<number>();
    const faces = geometry.index!.array;
    for (let i = 0; i < faces.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const from = faces[i + j],
          to = faces[i + ((j + 1) % 3)];
        assert.ok(
          !directedEdges.has(from * count + to),
          "duplicate or folded seam",
        );
        directedEdges.add(from * count + to);
        neighbors[from].add(to);
      }
    }
    for (const edge of directedEdges) {
      const from = Math.floor(edge / count),
        to = edge % count;
      assert.ok(
        directedEdges.has(to * count + from),
        "opening in the glove surface",
      );
    }
    const connected = new Set([0]);
    for (const v of connected)
      for (const next of neighbors[v]) connected.add(next);
    assert.equal(connected.size, count, "a finger is detached from the palm");
  } finally {
    rig.dispose();
  }
});

test("a skinned palm, five joint chains, and a short cuff register to all 21 camera landmarks", () => {
  const { rig, joints } = fixture();
  try {
    assert.equal(rig.mesh.isSkinnedMesh, true);
    assert.equal(rig.mesh.skeleton.bones[8].parent, rig.mesh.skeleton.bones[7]);
    assert.ok(rig.mesh.geometry.getAttribute("position").count > 1200);
    rig.mesh.geometry.computeBoundingBox();
    assert.ok(rig.mesh.geometry.boundingBox!.min.y < -0.03);
    for (const mirrored of [true, false]) {
      const target = joints.map((p) =>
        p.clone().applyMatrix4(new Matrix4().makeRotationY(0.72)),
      );
      if (mirrored) for (const p of target) p.x = -p.x;
      const { world, image } = project(target);
      assert.ok(rig.pose(image, world, 390, 844, mirrored ? "Left" : "Right"));
      rig.mesh.updateMatrixWorld(true);
      for (let i = 0; i < 21; i++) {
        const actual = rig.mesh.skeleton.bones[i].getWorldPosition(
          new Vector3(),
        );
        close(actual.x, (image[i].x - 0.5) * 390);
        close(actual.y, (0.5 - image[i].y) * 844);
        close(actual.z, (target[i].z - target[0].z) * 1600);
      }
    }
  } finally {
    rig.dispose();
  }
});

test("curling the index deforms its skinned fingertip while the palm and other fingers hold position", () => {
  const { rig, joints } = fixture();
  try {
    const { world, image } = project(joints);
    rig.pose(image, world, 390, 844);
    rig.mesh.updateMatrixWorld(true);
    const indices = rig.mesh.geometry.getAttribute("skinIndex");
    const tip = Array.from({ length: indices.count }, (_, i) => i).find(
      (i) => indices.getX(i) === 8,
    )!;
    const open = rig.mesh.getVertexPosition(tip, new Vector3());
    const other = rig.mesh.skeleton.bones[12].getWorldPosition(new Vector3());
    const rot = new Matrix4().makeRotationX(1.38);
    const curled = joints.map((p, i) =>
      i === 7 || i === 8
        ? p.clone().sub(joints[6]).applyMatrix4(rot).add(joints[6])
        : p.clone(),
    );
    const bent = project(curled);
    rig.reset();
    rig.pose(bent.image, bent.world, 390, 844);
    rig.mesh.updateMatrixWorld(true);
    const end = rig.mesh.getVertexPosition(tip, new Vector3());
    assert.ok(end.z - open.z > 40);
    assert.ok(open.y - end.y > 30);
    close(
      rig.mesh.skeleton.bones[12]
        .getWorldPosition(new Vector3())
        .distanceTo(other),
      0,
    );
    assert.equal(rig.pose([], undefined, 390, 844), false);
  } finally {
    rig.dispose();
  }
});
