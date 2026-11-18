import test from "node:test";
import assert from "node:assert/strict";
import { Matrix4, Raycaster, Triangle, Vector3 } from "three";
import { RiggedHandModel } from "../src/ar/riggedHand";
import { palmHold } from "../src/ar/palmHold";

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

test("the wrist supports the thumb heel and the first web has two skin surfaces", () => {
  const { rig } = fixture();
  try {
    const surface = (origin: Vector3, direction: Vector3) => {
      const hit = new Raycaster(origin, direction).intersectObject(rig.mesh)[0];
      assert.ok(hit, "expected to hit the glove skin");
      return hit.point;
    };
    const radial = surface(new Vector3(-1, 0, 0), new Vector3(1, 0, 0));
    const ulnar = surface(new Vector3(1, 0, 0), new Vector3(-1, 0, 0));
    assert.ok(ulnar.x - radial.x > 0.063 && -radial.x > ulnar.x + 0.003);
    const front = new Vector3(0, 0, -1),
      back = new Vector3(0, 0, 1);
    const thickness = (x: number, y: number) =>
      surface(new Vector3(x, y, 1), front).z -
      surface(new Vector3(x, y, -1), back).z;
    assert.ok(thickness(0, 0) > 0.037);
    assert.ok(thickness(-0.041, 0.056) > 0.003);
    // In a palm-on view the free edge of the web should dip between
    // its two insertions, including the thinner skin against the index.
    const edgeHeight = (x: number) => {
      const ray = new Raycaster(new Vector3(x, 0, 1), front);
      let inside = 0.05,
        outside = 0.063;
      for (let step = 0; step < 8; step++) {
        const y = (inside + outside) / 2;
        ray.ray.origin.y = y;
        if (ray.intersectObject(rig.mesh).length) inside = y;
        else outside = y;
      }
      return inside;
    };
    const saddle = edgeHeight(-0.043);
    assert.ok(edgeHeight(-0.049) - saddle > 0.002, "flat thumb-side web");
    assert.ok(edgeHeight(-0.038) - saddle > 0.001, "flat index-side web");
  } finally {
    rig.dispose();
  }
});

test("a skinned palm, five joint chains, and a short cuff register to all 21 camera landmarks", () => {
  const { rig, joints } = fixture();
  try {
    assert.equal(rig.mesh.isSkinnedMesh, true);
    assert.equal(rig.mesh.material.color.getHex(), 0xffffff);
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
      assert.ok(rig.pose(image, world, 390, 844, mirrored ? "Right" : "Left"));
      rig.mesh.updateMatrixWorld(true);
      for (let i = 0; i < 21; i++) {
        const actual = rig.mesh.skeleton.bones[i].getWorldPosition(
          new Vector3(),
        );
        close(actual.x, (image[i].x - 0.5) * 390);
        close(actual.y, (0.5 - image[i].y) * 844);
        close(actual.z, (target[i].z - target[0].z) * 1600);
      }
      const thumb = rig.mesh.skeleton.bones[4].getWorldPosition(new Vector3());
      const index = rig.mesh.skeleton.bones[8].getWorldPosition(new Vector3());
      close(rig.pinchDepth, (thumb.z + index.z) / 2);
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

test("thumb pads keep their roll as a pinch turns across the palm", () => {
  const { rig, joints } = fixture();
  try {
    const across = joints[17].clone().sub(joints[5]).normalize();
    const normal = across
      .clone()
      .cross(joints[9].clone().sub(joints[0]))
      .normalize();
    let previous: Vector3 | undefined;
    for (let k = -20; k <= 20; k++) {
      const pose = joints.map((p) => p.clone());
      pose[2].set(-0.048, 0.045, 0.018);
      pose[3]
        .copy(pose[2])
        .addScaledVector(across, 0.027)
        .addScaledVector(normal, k * 0.00027);
      pose[4].copy(pose[3]).addScaledVector(across, 0.02);
      pose[8].copy(pose[4]);
      const frame = project(pose);
      rig.pose(frame.image, frame.world, 390, 844, "Left", true);
      rig.mesh.updateMatrixWorld(true);
      const axis = new Vector3()
        .setFromMatrixColumn(rig.mesh.skeleton.bones[2].matrixWorld, 0)
        .normalize();
      if (previous)
        assert.ok(
          axis.dot(previous) > 0.99,
          "a submillimetre thumb movement flipped its skin",
        );
      previous = axis;
    }
  } finally {
    rig.dispose();
  }
});

test("the thumb-index web bends without folding back as the thumb opposes a curling index", () => {
  const { rig, joints } = fixture();
  try {
    const geometry = rig.mesh.geometry;
    const rest = Array.from(
      { length: geometry.attributes.position.count },
      (_, i) =>
        new Vector3().fromBufferAttribute(geometry.attributes.position, i),
    );
    const inSaddle = (p: Vector3) =>
      p.x >= -0.049 && p.x <= -0.031 && p.y >= 0.049 && p.y <= 0.065;
    const normal = (a: Vector3, b: Vector3, c: Vector3) =>
      b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const thumb = [
      new Vector3(-0.04, 0.04, 0.025),
      new Vector3(-0.037, 0.06, 0.044),
      new Vector3(-0.034, 0.078, 0.048),
    ];
    const index = [
      new Vector3(-0.029, 0.11, 0.016),
      new Vector3(-0.034, 0.1, 0.038),
      thumb[2],
    ];
    const faces = geometry.index!.array;
    for (const flex of [0.5, 1, 1.25]) {
      const pose = joints.map((p) => p.clone());
      for (let i = 0; i < 3; i++) {
        pose[2 + i].lerp(thumb[i], flex);
        pose[6 + i].lerp(index[i], flex);
      }
      const roll = new Matrix4().makeRotationY(1.35);
      const { image, world } = project(pose.map((p) => p.applyMatrix4(roll)));
      rig.pose(image, world, 390, 844, "Left", true);
      rig.mesh.updateMatrixWorld(true);
      const edges = new Map<number, { bind: Vector3; posed: Vector3 }>();
      let checked = 0;
      for (let f = 0; f < faces.length; f += 3) {
        const tri = [faces[f], faces[f + 1], faces[f + 2]] as const;
        const [a, b, c] = tri;
        if (!tri.every((i) => inSaddle(rest[i]))) continue;
        const bind = normal(rest[a], rest[b], rest[c]);
        const [pa, pb, pc] = tri.map((i) =>
          rig.mesh.getVertexPosition(i, new Vector3()),
        );
        const posed = normal(pa, pb, pc);
        for (let j = 0; j < 3; j++) {
          const i = tri[j],
            k = tri[(j + 1) % 3];
          const key = Math.min(i, k) * rest.length + Math.max(i, k);
          const other = edges.get(key);
          if (other && other.bind.dot(bind) > 0.9) {
            checked++;
            assert.ok(
              other.posed.dot(posed) > 0.3,
              "a smooth patch of the web folded into a sharp crease",
            );
          }
          edges.set(key, { bind, posed });
        }
      }
      assert.ok(
        checked > 10,
        "the sample contains both sides of adjacent web triangles",
      );
    }
  } finally {
    rig.dispose();
  }
});

test("the web stays continuous across the palm seam while gripping a ball side-on", () => {
  const { rig, joints } = fixture();
  try {
    // A thumb opposed against the ball and a curled index load the soft
    // tissue on opposite sides of the thumb-palm attachment.
    joints[2].set(-0.041, 0.035, 0.012);
    joints[3].set(-0.038, 0.049, 0.032);
    joints[4].set(-0.026, 0.053, 0.05);
    joints[6].set(-0.036, 0.09, 0.034);
    joints[7].set(-0.031, 0.075, 0.052);
    joints[8].set(-0.023, 0.058, 0.052);
    const geometry = rig.mesh.geometry;
    const rest = geometry.attributes.position;
    const sides = geometry.index!.array;
    const edgeMidpoint = new Vector3();
    for (const angle of [-1.33, 1.33]) {
      const turn = new Matrix4().makeRotationY(angle);
      const { image, world } = project(
        joints.map((p) => p.clone().applyMatrix4(turn)),
      );
      const radiusPx = 38;
      const contact = palmHold(image, 390, 844, radiusPx, "Left", world);
      rig.pose(image, world, 390, 844, "Left", true, {
        ...contact,
        radiusPx,
        held: true,
      });
      rig.mesh.updateMatrixWorld(true);
      const vertices = Array.from({ length: rest.count }, (_, i) =>
        rig.mesh.getVertexPosition(i, new Vector3()),
      );
      const edges = new Map<number, Vector3>();
      let checked = 0;
      for (let f = 0; f < sides.length; f += 3) {
        const normal = Triangle.getNormal(
          vertices[sides[f]],
          vertices[sides[f + 1]],
          vertices[sides[f + 2]],
          new Vector3(),
        );
        for (let k = 0; k < 3; k++) {
          const a = sides[f + k],
            b = sides[f + ((k + 1) % 3)];
          edgeMidpoint
            .fromBufferAttribute(rest, a)
            .lerp(new Vector3().fromBufferAttribute(rest, b), 0.5);
          if (
            edgeMidpoint.x < -0.06 ||
            edgeMidpoint.x > -0.02 ||
            edgeMidpoint.y < 0.035 ||
            edgeMidpoint.y > 0.075
          )
            continue;
          const key = Math.min(a, b) * rest.count + Math.max(a, b);
          const neighbor = edges.get(key);
          if (neighbor) {
            checked++;
            assert.ok(
              neighbor.dot(normal) > 0.1,
              "the held thumb web folded back across a shared edge",
            );
          }
          edges.set(key, normal);
        }
      }
      assert.ok(
        checked > 100,
        "check across the socket and into the adjoining palm",
      );
    }
  } finally {
    rig.dispose();
  }
});

test("an edge-on curled index retains thickness through its middle joint", () => {
  const { rig, joints } = fixture();
  try {
    const center = joints[6];
    const forward = joints[7].clone().sub(center).normalize();
    const positions = rig.mesh.geometry.getAttribute("position");
    let front = -1,
      back = -1,
      high = -Infinity,
      low = Infinity;
    for (let i = 0; i < positions.count; i++) {
      const v = new Vector3().fromBufferAttribute(positions, i).sub(center);
      if (
        Math.abs(v.dot(forward)) > 0.0003 ||
        v.length() < 0.007 ||
        v.length() > 0.012
      )
        continue;
      if (v.z > high) {
        high = v.z;
        front = i;
      }
      if (v.z < low) {
        low = v.z;
        back = i;
      }
    }
    assert.ok(front >= 0 && back >= 0);
    const thickness = () =>
      rig.mesh
        .getVertexPosition(front, new Vector3())
        .distanceTo(rig.mesh.getVertexPosition(back, new Vector3()));
    const bind = thickness();
    for (const flexion of [1, 1.65, 2.1]) {
      const rotation = new Matrix4().makeRotationX(flexion);
      const roll = new Matrix4().makeRotationY(1.48);
      const bent = joints.map((p, i) =>
        (i === 7 || i === 8
          ? p.clone().sub(center).applyMatrix4(rotation).add(center)
          : p.clone()
        ).applyMatrix4(roll),
      );
      const { image, world } = project(bent);
      rig.pose(image, world, 390, 844, "Left", true);
      rig.mesh.updateMatrixWorld(true);
      assert.ok(thickness() / (bind * 1600) > 0.95);
    }
  } finally {
    rig.dispose();
  }
});

test("a finger that curls through a held sphere retains its bone lengths and slides around the shell", () => {
  const { rig, joints } = fixture();
  try {
    const { image, world } = project(joints);
    const at = (i: number) =>
      rig.mesh.skeleton.bones[i].getWorldPosition(new Vector3());
    rig.pose(image, world, 390, 844, "Left", true);
    rig.mesh.updateMatrixWorld(true);
    const rest = joints.map((_, i) => at(i));
    const center = rest[6]
      .clone()
      .lerp(rest[7], 0.7)
      .add(new Vector3(0, 0, 12));
    const radiusPx = 24;
    const held = {
      held: true,
      x: 0.5 + center.x / 390,
      y: 0.5 - center.y / 844,
      depth: center.z,
      radiusPx,
    };
    rig.pose(image, world, 390, 844, "Left", true, held);
    rig.mesh.updateMatrixWorld(true);
    for (const i of [6, 7, 8]) {
      close(at(i).distanceTo(at(i - 1)), rest[i].distanceTo(rest[i - 1]));
      assert.ok(at(i).distanceTo(center) >= radiusPx - 0.001);
    }
    assert.ok(at(7).distanceTo(rest[7]) > 6);
    for (const i of [0, 5, 16, 20]) close(at(i).distanceTo(rest[i]), 0);
    rig.pose(image, world, 390, 844, "Left", true);
    rig.mesh.updateMatrixWorld(true);
    close(at(7).distanceTo(rest[7]), 0);
  } finally {
    rig.dispose();
  }
});

test("a mirrored camera pose reflects the entire skin through a wrist roll", () => {
  const { rig, joints } = fixture();
  try {
    for (const roll of [0.16, 1.53, 2.6]) {
      const rotated = joints.map((p) =>
        p.clone().applyMatrix4(new Matrix4().makeRotationY(roll)),
      );
      const skin = (pose: Vector3[], hand: string) => {
        const frame = project(pose);
        rig.pose(frame.image, frame.world, 390, 844, hand, true);
        rig.mesh.updateMatrixWorld(true);
        const indices = rig.mesh.geometry.getAttribute("skinIndex");
        return Array.from({ length: Math.ceil(indices.count / 31) }, (_, j) =>
          rig.mesh.localToWorld(
            rig.mesh.getVertexPosition(j * 31, new Vector3()),
          ),
        );
      };
      const left = skin(rotated, "Left"),
        right = skin(
          rotated.map((p) => new Vector3(-p.x, p.y, p.z)),
          "Right",
        );
      for (let i = 0; i < right.length; i++) {
        close(right[i].x + left[i].x, (0.53 - 0.5) * 390 * 2);
        close(right[i].y, left[i].y);
        close(right[i].z, left[i].z);
      }
    }
  } finally {
    rig.dispose();
  }
});
