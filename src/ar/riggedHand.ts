import * as THREE from "three";
import type { BallKind } from "../game/encounter";
import { createFieldBall } from "./fieldBallModel";
import { disposeScene } from "./creature";
import type { HandBallView } from "./handBall";
import { pixelsPerMetre } from "./palmHold";

/** Image landmarks use top-left normalized coordinates. World landmarks use metres. */
export interface HandPoint {
  x: number;
  y: number;
  z?: number;
}

const digits = [
  { name: "thumb", base: 1, radius: 0.014 },
  { name: "index", base: 5, radius: 0.0107 },
  { name: "middle", base: 9, radius: 0.0111 },
  { name: "ring", base: 13, radius: 0.0103 },
  { name: "little", base: 17, radius: 0.0089 },
] as const;

// A relaxed, open glove in metres. Every joint uses MediaPipe's landmark index.
const bindPoints = [
  [0, 0, 0],
  [-0.025, 0.02, 0.006],
  [-0.045, 0.038, 0.009],
  [-0.06, 0.057, 0.01],
  [-0.074, 0.072, 0.01],
  [-0.028, 0.073, 0.001],
  [-0.034, 0.111, 0.001],
  [-0.038, 0.135, 0.0],
  [-0.04, 0.155, -0.001],
  [-0.009, 0.08, 0],
  [-0.01, 0.124, -0.001],
  [-0.011, 0.153, -0.002],
  [-0.011, 0.175, -0.003],
  [0.011, 0.076, -0.001],
  [0.013, 0.116, -0.001],
  [0.015, 0.143, -0.002],
  [0.016, 0.163, -0.003],
  [0.03, 0.064, -0.002],
  [0.038, 0.095, -0.002],
  [0.044, 0.115, -0.003],
  [0.048, 0.132, -0.004],
].map(([x, y, z]) => new THREE.Vector3(x, y, z));

const knuckles = [5, 9, 13, 17];
const parentOf = bindPoints.map((_, i) =>
  i === 0 ? -1 : i % 4 === 1 ? 0 : i - 1,
);
// Four additional skin controls carry the palm to the knuckle positions
// without folding the whole palm when the proximal phalanges curl.
parentOf.push(0, 0, 0, 0);
// A cross-section at a bent hinge should turn as a whole. Blending two
// independently rotated skin matrices flattens that ring in a tight grasp.
const firstBend = parentOf.length;
for (const { base } of digits) parentOf.push(base + 1, base + 2);
const span = bindPoints[5].distanceTo(bindPoints[17]);
const palmLength = bindPoints[0].distanceTo(bindPoints[9]);
const xAxis = new THREE.Vector3();
const zAxis = new THREE.Vector3();
const yAxis = new THREE.Vector3();
const across = new THREE.Vector3();
const along = new THREE.Vector3();
const outward = new THREE.Vector3();
const position = new THREE.Vector3();
const scale = new THREE.Vector3();
const inverse = new THREE.Matrix4();
const palmX = new THREE.Vector3();
const palmY = new THREE.Vector3();
const parentY = new THREE.Vector3();
const turn = new THREE.Quaternion();
const bendRotation = new THREE.Quaternion(),
  segmentRotation = new THREE.Quaternion();
const segmentBasis = new THREE.Matrix4();

function basis(
  matrix: THREE.Matrix4,
  direction: THREE.Vector3,
  transverse: THREE.Vector3,
  palmNormal: THREE.Vector3,
) {
  yAxis.copy(direction).normalize();
  if (yAxis.lengthSq() < 0.5) yAxis.set(0, 1, 0);
  xAxis.copy(transverse).addScaledVector(yAxis, -transverse.dot(yAxis));
  if (xAxis.lengthSq() < 0.012) xAxis.crossVectors(yAxis, palmNormal);
  if (xAxis.lengthSq() < 1e-8) {
    xAxis.set(
      Math.abs(yAxis.x) < 0.8 ? 1 : 0,
      0,
      Math.abs(yAxis.x) < 0.8 ? 0 : 1,
    );
    xAxis.addScaledVector(yAxis, -yAxis.dot(xAxis));
  }
  xAxis.normalize();
  zAxis.crossVectors(xAxis, yAxis);
  return matrix.makeBasis(xAxis, yAxis, zAxis);
}

function jointFrames(points: THREE.Vector3[], frames: THREE.Matrix4[]) {
  across.subVectors(points[17], points[5]).normalize();
  along.subVectors(points[9], points[0]);
  outward.crossVectors(across, along).normalize();
  const thickness = Math.max(
    0.01,
    (points[5].distanceTo(points[17]) / span + along.length() / palmLength) / 2,
  );
  basis(frames[0], along, across, outward);
  palmX.setFromMatrixColumn(frames[0], 0);
  palmY.setFromMatrixColumn(frames[0], 1);
  frames[0]
    .scale(
      scale.set(
        thickness,
        Math.max(0.01, along.length() / palmLength),
        thickness,
      ),
    )
    .setPosition(points[0]);
  knuckles.forEach((joint, i) =>
    frames[21 + i].copy(frames[0]).setPosition(points[joint]),
  );
  for (const [digit, { base }] of digits.entries()) {
    xAxis.copy(palmX);
    parentY.copy(palmY);
    for (let j = 0; j < 4; j++) {
      const i = base + j;
      if (j === 3) {
        frames[i].copy(frames[i - 1]).setPosition(points[i]);
        continue;
      }
      along.subVectors(points[i + 1], points[i]);
      const stretch = Math.max(
        0.01,
        along.length() / bindPoints[i + 1].distanceTo(bindPoints[i]),
      );
      // Transport the roll down each articulated chain. A fresh projection
      // of the palm's width axis flips when a pinching thumb crosses that axis.
      if (along.lengthSq() > 1e-12) yAxis.copy(along).normalize();
      else yAxis.copy(parentY);
      xAxis.applyQuaternion(turn.setFromUnitVectors(parentY, yAxis));
      zAxis.crossVectors(xAxis, yAxis).normalize();
      xAxis.crossVectors(yAxis, zAxis).normalize();
      frames[i]
        .makeBasis(xAxis, yAxis, zAxis)
        .scale(scale.set(thickness, stretch, thickness))
        .setPosition(points[i]);
      parentY.copy(yAxis);
    }
    for (let hinge = 0; hinge < 2; hinge++) {
      const joint = base + hinge + 1;
      bendRotation.setFromRotationMatrix(
        segmentBasis.extractRotation(frames[joint - 1]),
      );
      segmentRotation.setFromRotationMatrix(
        segmentBasis.extractRotation(frames[joint]),
      );
      bendRotation.slerp(segmentRotation, 0.5);
      frames[firstBend + digit * 2 + hinge].compose(
        points[joint],
        bendRotation,
        scale.setScalar(thickness),
      );
    }
  }
}

const bindFrames = parentOf.map(() => new THREE.Matrix4());
jointFrames(bindPoints, bindFrames);

const ballCenter = new THREE.Vector3(),
  measuredParent = new THREE.Vector3();
const segmentDirection = new THREE.Vector3(),
  inward = new THREE.Vector3(),
  tangent = new THREE.Vector3();

/** Retarget only finger skin that would pass through a held ball. Preserve
 * the measured phalanx lengths and let a finger grazing the shell slide
 * around it. The recognizer still sees the actual camera landmarks. */
function wrapFingers(points: THREE.Vector3[], ballRadius: number) {
  const handScale = points[0].distanceTo(points[9]) / palmLength;
  for (const { base, radius } of digits) {
    measuredParent.copy(points[base]);
    for (let i = base + 1; i <= base + 3; i++) {
      const parent = points[i - 1],
        child = points[i];
      segmentDirection.subVectors(child, measuredParent);
      const length = segmentDirection.length();
      measuredParent.copy(child);
      if (length < 0.01) continue;
      segmentDirection.multiplyScalar(1 / length);
      inward.subVectors(ballCenter, parent);
      const distance = inward.length();
      if (distance < 0.01) continue;
      inward.multiplyScalar(1 / distance);
      const alignment = segmentDirection.dot(inward);
      const closest = THREE.MathUtils.clamp(distance * alignment, 0, length);
      // Finger pads flatten at contact. The rounded tip cap is narrower.
      const clearance =
        ballRadius + radius * handScale * (i === base + 3 ? 0.2 : 0.68);
      if (
        distance * distance + closest * (closest - 2 * distance * alignment) <
        clearance * clearance
      ) {
        const tangentLength = Math.sqrt(
          Math.max(0, distance * distance - clearance * clearance),
        );
        const limit =
          length >= tangentLength && distance >= clearance
            ? tangentLength / distance
            : THREE.MathUtils.clamp(
                (distance * distance +
                  length * length -
                  clearance * clearance) /
                  (2 * distance * length),
                -1,
                1,
              );
        if (alignment > limit) {
          tangent.copy(segmentDirection).addScaledVector(inward, -alignment);
          if (tangent.lengthSq() < 0.015) {
            // In a tight fist the requested bone can point directly at the
            // centre. Continue along the preceding joint's side of the ball.
            tangent.subVectors(
              parent,
              i === base + 1 ? points[0] : points[i - 2],
            );
            tangent.addScaledVector(inward, -tangent.dot(inward));
            if (tangent.lengthSq() < 1e-6) {
              tangent.set(
                Math.abs(inward.x) < 0.8 ? 1 : 0,
                Math.abs(inward.x) < 0.8 ? 0 : 1,
                0,
              );
              tangent.addScaledVector(inward, -tangent.dot(inward));
            }
          }
          segmentDirection
            .copy(inward)
            .multiplyScalar(limit)
            .addScaledVector(
              tangent.normalize(),
              Math.sqrt(Math.max(0, 1 - limit * limit)),
            );
        }
      }
      child.copy(parent).addScaledVector(segmentDirection, length);
    }
  }
}

// Transform the ends of each web rail with the attached skin, then bend the
// tissue between those posed ends. Ordinary linear bone weights rotate a
// wide sheet through itself when the thumb comes across the palm.
interface WebRail {
  start: number;
  end: number;
  rest: THREE.CubicBezierCurve3;
}
function firstWebDeformer(
  geometry: THREE.BufferGeometry,
  rails: WebRail[],
  rings: number[][],
) {
  const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
  const normals = geometry.getAttribute("normal") as THREE.BufferAttribute;
  positions.setUsage(THREE.DynamicDrawUsage);
  normals.setUsage(THREE.DynamicDrawUsage);
  const ids = geometry.getAttribute("skinIndex");
  const weights = geometry.getAttribute("skinWeight");
  const joints = new Map<number, THREE.Matrix4>();
  function attachment(id: number) {
    const influences = [];
    for (let k = 0; k < 4; k++) {
      const weight = weights.getComponent(id, k);
      if (!weight) continue;
      const bone = ids.getComponent(id, k);
      if (!joints.has(bone)) joints.set(bone, new THREE.Matrix4());
      influences.push({ matrix: joints.get(bone)!, weight });
    }
    return influences;
  }
  const curves = rails.map(({ start, end, rest }) => {
    // The remaining palm sockets were relaxed after loft construction.
    // Move the first tangent with its final attachment as well.
    const root = new THREE.Vector3().fromBufferAttribute(positions, start);
    rest.v1.add(root).sub(rest.v0);
    rest.v0.copy(root);
    return { rest, palm: attachment(start), thumb: attachment(end) };
  });
  const inverseBinds = bindFrames.map((frame) => frame.clone().invert());
  const wrist = new THREE.Matrix4(),
    temp = new THREE.Vector3();
  const along = new THREE.Vector3(),
    around = new THREE.Vector3();
  const samples = rings.map((ring) => ring.map(() => new THREE.Vector3()));
  const restRings = rings.map((ring, row) => {
    const points = ring.map((_, side) =>
      curves[side].rest.getPoint(row / (rings.length - 1)),
    );
    const center = points
      .reduce((sum, p) => sum.add(p), new THREE.Vector3())
      .multiplyScalar(1 / points.length);
    return points.map((p) => p.sub(center));
  });
  function orientation(points: THREE.Vector3[], out: THREE.Quaternion) {
    const q = points.length / 4;
    const x = along.subVectors(points[0], points[2 * q]).normalize();
    const y = around
      .subVectors(points[q], points[3 * q])
      .cross(x)
      .normalize();
    return out.setFromRotationMatrix(
      segmentBasis.makeBasis(x, y, temp.crossVectors(x, y)),
    );
  }
  const last = rings.length - 1;
  const startBasis = orientation(restRings[0], new THREE.Quaternion()).invert();
  const endBasis = orientation(
    restRings[last],
    new THREE.Quaternion(),
  ).invert();
  const startTurn = new THREE.Quaternion(),
    endTurn = new THREE.Quaternion();
  const center = new THREE.Vector3();
  const centerline = new THREE.CubicBezierCurve3();
  const controls = [centerline.v0, centerline.v1, centerline.v2, centerline.v3];
  const control = new THREE.Vector3();
  const palmOffsets = rails.map(() => new THREE.Vector3());
  const thumbOffsets = rails.map(() => new THREE.Vector3());
  function skin(
    p: THREE.Vector3,
    at: ReturnType<typeof attachment>,
    out: THREE.Vector3,
  ) {
    out.set(0, 0, 0);
    for (const { matrix, weight } of at)
      out.addScaledVector(temp.copy(p).applyMatrix4(matrix), weight);
  }
  return (frames: THREE.Matrix4[]) => {
    wrist.copy(frames[0]).invert().premultiply(bindFrames[0]);
    for (const [bone, matrix] of joints)
      matrix.multiplyMatrices(wrist, frames[bone]).multiply(inverseBinds[bone]);
    for (const p of controls) p.set(0, 0, 0);
    for (let side = 0; side < curves.length; side++) {
      const { rest, palm, thumb } = curves[side];
      skin(rest.v0, palm, samples[0][side]);
      skin(rest.v3, thumb, samples[last][side]);
      centerline.v0.add(samples[0][side]);
      centerline.v3.add(samples[last][side]);
      skin(rest.v1, palm, control);
      centerline.v1.add(control);
      skin(rest.v2, thumb, control);
      centerline.v2.add(control);
    }
    for (const p of controls) p.multiplyScalar(1 / rails.length);
    orientation(samples[0], startTurn).multiply(startBasis);
    orientation(samples[last], endTurn).multiply(endBasis);
    const width =
      samples[last][0].distanceTo(samples[last][rails.length / 2]) /
      restRings[last][0].distanceTo(restRings[last][rails.length / 2]);
    // The palm socket can change shape independently of the thumb. Carry
    // that small displacement into adjacent rows to keep the seam smooth.
    for (let side = 0; side < rails.length; side++) {
      palmOffsets[side]
        .subVectors(samples[0][side], centerline.v0)
        .sub(temp.copy(restRings[0][side]).applyQuaternion(startTurn));
      thumbOffsets[side]
        .subVectors(samples[last][side], centerline.v3)
        .sub(
          temp
            .copy(restRings[last][side])
            .applyQuaternion(endTurn)
            .multiplyScalar(width),
        );
    }
    for (let row = 1; row < last; row++) {
      const t = row / last;
      centerline.getPoint(t, center);
      turn.slerpQuaternions(startTurn, endTurn, t);
      for (let side = 0; side < rails.length; side++) {
        const p = samples[row][side]
          .copy(restRings[row][side])
          .applyQuaternion(turn)
          .multiplyScalar(1 + (width - 1) * t)
          .add(center)
          .addScaledVector(palmOffsets[side], (1 - t) ** 2)
          .addScaledVector(thumbOffsets[side], t ** 2);
        positions.setXYZ(rings[row][side], p.x, p.y, p.z);
      }
    }
    for (let row = 1; row < rings.length - 1; row++) {
      const ring = rings[row];
      for (let side = 0; side < ring.length; side++) {
        along.subVectors(samples[row + 1][side], samples[row - 1][side]);
        around.subVectors(
          samples[row][(side + 1) % ring.length],
          samples[row][(side + ring.length - 1) % ring.length],
        );
        along.cross(around).normalize();
        normals.setXYZ(ring[side], along.x, along.y, along.z);
      }
    }
    // The six moving rings are contiguous in both GPU buffers.
    const first = 3 * rings[1][0],
      count = 3 * (rings.length - 2) * rails.length;
    for (const buffer of [positions, normals]) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(first, count);
      buffer.needsUpdate = true;
    }
  };
}

function gloveGeometry() {
  const vertices: number[] = [],
    indices: number[] = [];
  const bones: number[] = [],
    weights: number[] = [];
  const vertex = (p: THREE.Vector3, a: number, b = a, t = 0, c = a, s = 0) => {
    const id = vertices.length / 3;
    vertices.push(p.x, p.y, p.z);
    bones.push(a, b, c, 0);
    weights.push(1 - t - s, t, s, 0);
    return id;
  };
  const quad = (a: number, b: number, c: number, d: number) => {
    indices.push(a, b, d, d, b, c);
  };
  const join = (lower: number[], upper: number[]) => {
    for (let i = 0; i < lower.length; i++) {
      const next = (i + 1) % lower.length;
      quad(lower[i], upper[i], upper[next], lower[next]);
    }
  };

  // A closed shell, from the rolled wrist edge through the five fingertips.
  // Leave sockets in the palm for each digit so the thumb web and knuckle
  // saddles stay connected through opposition, flexion and changes of view.
  const palmRows = [
    // Height, half width at the side rails, half depth (metres).
    [-0.034, 0.0286, 0.0193],
    [-0.032, 0.0294, 0.0201],
    [-0.026, 0.029, 0.0199],
    [-0.023, 0.0288, 0.0196],
    [-0.009, 0.0284, 0.0191],
    [0.001, 0.0287, 0.0192],
    [0.009, 0.0291, 0.0199], // lower thumb socket
    [0.016, 0.0298, 0.0204],
    [0.024, 0.0311, 0.0209],
    [0.033, 0.033, 0.0212],
    [0.042, 0.0343, 0.0203],
    [0.05, 0.0352, 0.0185],
    [0.057, 0.0356, 0.0165], // upper thumb socket
    [0.064, 0.0357, 0.0155],
    [0.073, 0.0351, 0.0126],
    [0.078, 0.0348, 0.0098],
  ];
  const socketBottom = 6,
    socketTop = 12;
  const sections = 6;
  const columns = sections * 4;
  const rows = palmRows.map(([y, rx, rz], row) => {
    const front: number[] = [],
      back: number[] = [];
    const taper = THREE.MathUtils.smoothstep(y, 0.029, 0.078);
    // The upper row rises over each metacarpal head and dips into the webs.
    const point = (u: number, face: number, edge = false) => {
      // Open the side socket across the thenar pad. Its soft tissue fans
      // across the palm, farther on the palm side than on the back.
      const socket =
        row > socketBottom && row < socketTop
          ? Math.sin(
              (Math.PI * (row - socketBottom)) / (socketTop - socketBottom),
            )
          : 0;
      const inset = socket * ((1 - u) / 2) ** 2 * (face > 0 ? 0.014 : 0.007);
      // The thumb heel flows into the radial side of the wrist. Its ridge
      // continues up into the saddle between the index and thumb.
      const radial = THREE.MathUtils.smoothstep(-u, 0.3, 1);
      const wristFlare =
        0.005 * (1 - THREE.MathUtils.smoothstep(y, 0.007, 0.045));
      const x = u * (rx + (edge ? 0.003 : 0)) + inset - radial * wristFlare;
      let left = 0;
      while (left < 2 && x > bindPoints[knuckles[left + 1]].x) left++;
      const a = bindPoints[knuckles[left]],
        b = bindPoints[knuckles[left + 1]];
      const mix = THREE.MathUtils.clamp((x - a.x) / (b.x - a.x), 0, 1);
      const scallop = Math.cos((u + 1) * 4 * Math.PI);
      const height =
        y +
        0.009 * radial * Math.exp(-(((y - 0.057) / 0.019) ** 2)) +
        taper *
          (THREE.MathUtils.lerp(a.y, b.y, mix) - 0.078 - 0.0028 * scallop);
      const shape = Math.sqrt(1 - 0.81 * Math.abs(u + inset / rx) ** 3);
      // The thenar and hypothenar pads taper into a shallow central hollow.
      const thenar = Math.exp(
        -(((x + 0.019) / 0.014) ** 2 + ((y - 0.027) / 0.026) ** 2),
      );
      const heel = Math.exp(
        -(((x - 0.021) / 0.014) ** 2 + ((y - 0.026) / 0.027) ** 2),
      );
      const hollow = Math.exp(-((x / 0.016) ** 2 + ((y - 0.044) / 0.021) ** 2));
      const knucklePad =
        (Math.exp(-(((y - 0.066) / 0.013) ** 2)) *
          (1 + Math.cos(2 * Math.PI * mix))) /
        2;
      const depth =
        face *
          (rz * shape +
            (face > 0
              ? 0.0075 * thenar + 0.0035 * heel - 0.0033 * hollow
              : 0.0021 * knucklePad)) +
        THREE.MathUtils.lerp(a.z, b.z, mix) * taper;
      position.set(x, height, depth);
      // Let the side of the palm travel with the thumb metacarpal.
      if (u < -0.45 && row <= socketTop) {
        const thumb =
          (1 + Math.cos((Math.PI * (y - 0.03)) / 0.031)) *
          0.5 *
          THREE.MathUtils.smoothstep(-u, 0.45, 1) *
          (y > 0 ? 0.64 : 0);
        return vertex(position, 0, 21, taper, 1, thumb * (1 - taper));
      }
      return vertex(
        position,
        0,
        21 + left,
        taper * (1 - mix),
        22 + left,
        taper * mix,
      );
    };
    for (let col = 0; col <= columns; col++) {
      const u = (2 * col) / columns - 1;
      front.push(point(u, 1));
      back.push(point(u, -1));
    }
    const radial =
      row <= socketBottom || row >= socketTop ? point(-1, 0, true) : -1;
    const ulnar = point(1, 0, true);
    return { front, back, radial, ulnar };
  });
  const wrist = rows[0];
  const rim = [
    wrist.ulnar,
    ...[...wrist.front].reverse(),
    wrist.radial,
    ...wrist.back,
  ];
  const heel = vertex(position.set(0, palmRows[0][0], 0), 0);
  for (let i = 0; i < rim.length; i++)
    indices.push(heel, rim[i], rim[(i + 1) % rim.length]);
  for (let row = 1; row < rows.length; row++) {
    const lo = rows[row - 1],
      hi = rows[row];
    for (let col = 0; col < columns; col++) {
      quad(lo.front[col + 1], hi.front[col + 1], hi.front[col], lo.front[col]);
      quad(lo.back[col], hi.back[col], hi.back[col + 1], lo.back[col + 1]);
    }
    quad(lo.ulnar, hi.ulnar, hi.front[columns], lo.front[columns]);
    quad(lo.back[columns], hi.back[columns], hi.ulnar, lo.ulnar);
    if (row <= socketBottom || row > socketTop) {
      quad(lo.front[0], hi.front[0], hi.radial, lo.radial);
      quad(lo.radial, hi.radial, hi.back[0], lo.back[0]);
    }
  }

  const thumbRows = rows.slice(socketBottom, socketTop + 1);
  const thumbSocket = [
    thumbRows.at(-1)!.radial,
    ...[...thumbRows].reverse().map((row) => row.front[0]),
    thumbRows[0].radial,
    ...thumbRows.map((row) => row.back[0]),
  ];
  const top = rows.at(-1)!;
  const webs = [top.radial];
  for (let i = 1; i < 4; i++) {
    const v = top.front[i * sections] * 3;
    position.set(vertices[v], vertices[v + 1] - 0.002, vertices[v + 2] - 0.009);
    webs.push(vertex(position, 20 + i, 21 + i, 0.5));
  }
  webs.push(top.ulnar);
  const junctions = new Set([
    ...thumbSocket,
    ...top.front,
    ...top.back,
    ...webs,
  ]);
  // Broad proximal pads narrow towards rounded terminal pads. The thumb
  // emerges at its MCP from the full span of the side socket.
  const profile = [
    [0.17, 0.92],
    [0.32, 0.95],
    [0.64, 0.91],
    [0.85, 0.89],
    [1.0, 0.92],
    [1.14, 0.9],
    [1.4, 0.86],
    [1.74, 0.8],
    [2.0, 0.82],
    [2.18, 0.79],
    [2.49, 0.77],
    [2.67, 0.74],
    [2.81, 0.66],
    [2.92, 0.48],
    [2.98, 0.24],
  ];
  // Loft a continuous surface from the edge of the palm to the thumb,
  // including its rounded free margin. The margin leaves the index side
  // pointing down the palm and joins the thumb pointing up the phalanx.
  // These tangents form the U of the first web, even viewed edge-on.
  const thumbCollar = 1.74;
  const webRails: WebRail[] = [];
  const webRings: number[][] = [thumbSocket];
  function thumbLoft(collar: number[]) {
    const at = (i: number) => new THREE.Vector3().fromArray(vertices, i * 3);
    const skin = thumbSocket.map((v, side) => {
      const root = at(v);
      const end = at(collar[side]);
      const startTangent = new THREE.Vector3();
      if (side === 0 || side === collar.length / 2) {
        const neighbor = rows[side === 0 ? socketTop + 1 : socketBottom - 1];
        startTangent.subVectors(root, at(neighbor.radial));
      } else {
        const front = side < collar.length / 2;
        const row = front
          ? socketTop + 1 - side
          : socketBottom + side - collar.length / 2 - 1;
        const face = front ? "front" : "back";
        startTangent.subVectors(root, at(rows[row][face][1])).normalize();
        if (row === socketTop || row === socketBottom) {
          const step = row === socketTop ? 1 : -1;
          startTangent.add(
            root
              .clone()
              .sub(at(rows[row + step][face][0]))
              .normalize(),
          );
        }
      }
      const endTangent = bindPoints[3].clone().sub(bindPoints[2]).normalize();
      const length = root.distanceTo(end);
      const reach = Math.min(0.022, 0.34 * length);
      const curve = new THREE.CubicBezierCurve3(
        root,
        root.clone().addScaledVector(startTangent.normalize(), reach),
        end.clone().addScaledVector(endTangent, -reach),
        end,
      );
      webRails.push({ start: v, end: collar[side], rest: curve });
      return curve;
    });
    let previous = thumbSocket;
    for (let station = 1; station < 7; station++) {
      const t = station / 7;
      const ring = skin.map((curve) => vertex(curve.getPoint(t, position), 0));
      webRings.push(ring);
      join(previous, ring);
      previous = ring;
    }
    join(previous, collar);
    webRings.push(collar);
  }
  for (const [digit, { base, radius }] of digits.entries()) {
    const thumb = digit === 0;
    const start = (digit - 1) * sections,
      end = digit * sections;
    let last = thumb
      ? thumbSocket
      : [
          webs[digit],
          ...top.front.slice(start, end + 1).reverse(),
          webs[digit - 1],
          ...top.back.slice(start, end + 1),
        ];
    const rings = thumb ? profile.filter(([u]) => u >= thumbCollar) : profile;
    for (const [station, r] of rings) {
      const segment = Math.floor(station);
      const i = base + segment,
        t = station - segment;
      const center = bindPoints[i].clone().lerp(bindPoints[i + 1], t);
      const x = new THREE.Vector3()
        .setFromMatrixColumn(bindFrames[i], 0)
        .normalize();
      const z = new THREE.Vector3()
        .setFromMatrixColumn(bindFrames[i], 2)
        .normalize();
      const bend = firstBend + digit * 2;
      const adjacent =
        t < 0.32
          ? segment
            ? bend + segment - 1
            : thumb
              ? 0
              : 20 + digit
          : segment < 2
            ? bend + segment
            : i;
      const blend =
        t < 0.32
          ? (segment ? 1 : 0.5) * (1 - THREE.MathUtils.smoothstep(t, 0, 0.32))
          : THREE.MathUtils.smoothstep(t, 0.64, 1);
      const ring: number[] = [];
      for (let side = 0; side < last.length; side++) {
        const angle = (2 * Math.PI * side) / last.length;
        const cos = Math.cos(angle),
          sin = Math.sin(angle);
        // The Immersive Web generic hand has deep proximal pads and thinner
        // nail beds; its distal thumb is deeper than it is wide.
        const proximal = 1 - THREE.MathUtils.smoothstep(station, 0.4, 1.3);
        const distal = THREE.MathUtils.smoothstep(station, 1.7, 2.65);
        const width =
          radius * r * (thumb ? 1 - 0.16 * distal : 1 + 0.06 * proximal);
        const pad = sin > 0 ? 1.05 + 0.15 * proximal : 0.9 - 0.11 * distal;
        const depth = radius * r * (pad + (thumb ? 0.11 * distal : 0));
        position
          .copy(center)
          .addScaledVector(x, cos * width)
          .addScaledVector(z, sin * depth);
        ring.push(vertex(position, i, adjacent, blend));
      }
      if (thumb && station === thumbCollar) thumbLoft(ring);
      else join(last, ring);
      if (!thumb && station <= 0.32) for (const v of ring) junctions.add(v);
      last = ring;
    }
    const tip = vertex(bindPoints[base + 3], base + 3);
    for (let i = 0; i < last.length; i++)
      indices.push(tip, last[(i + 1) % last.length], last[i]);
  }
  // Relax only the socket transitions in bind space, preserving tip and
  // wrist positions and avoiding a hard edge at the base of each finger.
  const neighbors = new Map(
    Array.from(junctions, (v) => [v, new Set<number>()]),
  );
  for (let f = 0; f < indices.length; f += 3) {
    for (let j = 0; j < 3; j++) {
      neighbors.get(indices[f + j])?.add(indices[f + ((j + 1) % 3)]);
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    const previous = vertices.slice();
    for (const [v, adjacent] of neighbors) {
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        for (const n of adjacent) sum += previous[3 * n + k];
        vertices[3 * v + k] = THREE.MathUtils.lerp(
          previous[3 * v + k],
          sum / adjacent.size,
          0.5,
        );
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(bones, 4));
  geometry.setAttribute(
    "skinWeight",
    new THREE.Float32BufferAttribute(weights, 4),
  );
  geometry.computeVertexNormals();
  const poseWeb = firstWebDeformer(geometry, webRails, webRings);
  poseWeb(bindFrames);
  return { geometry, poseWeb };
}

export class RiggedHandModel {
  readonly mesh: THREE.SkinnedMesh<
    THREE.BufferGeometry,
    THREE.MeshLambertMaterial
  >;
  private readonly bones = parentOf.map(() => new THREE.Bone());
  private readonly frames = parentOf.map(() => new THREE.Matrix4());
  private readonly points = bindPoints.map(() => new THREE.Vector3());
  private readonly poseWeb: ReturnType<typeof firstWebDeformer>;
  private lastPose = -Infinity;
  private previousHand: string | undefined;

  constructor() {
    const { geometry, poseWeb } = gloveGeometry();
    this.poseWeb = poseWeb;
    this.mesh = new THREE.SkinnedMesh(
      geometry,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
    );
    this.mesh.name = "Wrist glove";
    this.mesh.frustumCulled = false;
    this.bones.forEach((bone, i) => {
      bone.name =
        i >= firstBend
          ? `${digits[Math.floor((i - firstBend) / 2)].name}-bend-${((i - firstBend) % 2) + 1}`
          : i >= 21
            ? "palm-" + (i - 20)
            : i
              ? digits[Math.floor((i - 1) / 4)].name + "-" + (((i - 1) % 4) + 1)
              : "wrist";
      bone.matrixAutoUpdate = false;
      (parentOf[i] < 0 ? this.mesh : this.bones[parentOf[i]]).add(bone);
    });
    this.applyFrames(bindFrames);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(this.bones));
  }

  private applyFrames(frames: THREE.Matrix4[]) {
    this.bones.forEach((bone, i) => {
      if (i === 0) bone.matrix.copy(frames[0]);
      else
        bone.matrix.multiplyMatrices(
          inverse.copy(frames[parentOf[i]]).invert(),
          frames[i],
        );
      bone.matrixWorldNeedsUpdate = true;
    });
  }

  pose(
    image: readonly HandPoint[],
    world: readonly HandPoint[] | undefined,
    w: number,
    h: number,
    handedness?: string,
    displayFiltered = false,
    heldBall?: HandBallView,
  ): boolean {
    if (
      image.length !== 21 ||
      w <= 0 ||
      h <= 0 ||
      !image.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    )
      return false;
    const metric =
      world?.length === 21 &&
      world.every(
        (p) =>
          Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z),
      )
        ? world
        : undefined;
    // Fit a weak-perspective scale to several palm baselines. Image XY then
    // stays registered exactly, while relative metric depth drives wrist roll,
    // finger flexion and self-occlusion. No absolute camera distance is needed.
    const depthScale = pixelsPerMetre(image, metric, w, h);
    const wristZ = image[0].z ?? 0;
    const now = performance.now(),
      dt = now - this.lastPose;
    const depthBlend =
      !displayFiltered && dt > 0 && dt < 160 && this.previousHand === handedness
        ? 1 - Math.exp(-dt / 22)
        : 1;
    // In the bind pose the fingers point up, the palm faces +Z, and the
    // thumb is on the viewer's left: an anatomical left hand. Reflect the
    // complete skin for a right hand so palm pads and winding follow it.
    this.mesh.scale.x = handedness === "Right" ? -1 : 1;
    this.points.forEach((p, i) => {
      const z =
        metric && depthScale > 0
          ? (metric[0].z! - metric[i].z!) * depthScale
          : (wristZ - (image[i].z ?? wristZ)) * w;
      p.set(
        (image[i].x - 0.5) * w * this.mesh.scale.x,
        (0.5 - image[i].y) * h,
        THREE.MathUtils.lerp(p.z, Number.isFinite(z) ? z : 0, depthBlend),
      );
    });
    if (
      heldBall?.held &&
      heldBall.radiusPx > 0 &&
      heldBall.depth !== undefined
    ) {
      ballCenter.set(
        (heldBall.x - 0.5) * w * this.mesh.scale.x,
        (0.5 - heldBall.y) * h,
        heldBall.depth,
      );
      wrapFingers(this.points, heldBall.radiusPx);
    }
    jointFrames(this.points, this.frames);
    this.poseWeb(this.frames);
    this.applyFrames(this.frames);
    this.lastPose = now;
    this.previousHand = handedness;
    return true;
  }

  reset() {
    this.lastPose = -Infinity;
  }

  get pinchDepth() {
    return (this.points[4].z + this.points[8].z) / 2;
  }

  dispose() {
    this.mesh.skeleton.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** Composite the glove and capsule in the same depth buffer over the camera. */
export class RiggedHandRenderer {
  private readonly model = new RiggedHandModel();
  private readonly balls = new Map<BallKind, THREE.Group>();
  private ball?: THREE.Group;
  private gripMask?: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(
    -1,
    1,
    1,
    -1,
    0.1,
    20000,
  );
  private readonly renderer: THREE.WebGLRenderer;
  private width = 0;
  private height = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly sharedARScene = false,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    });
    // The floor session already composites a full-resolution camera and scene.
    // Keep this transparent, multisampled layer at its CSS resolution there.
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, sharedARScene ? 1 : 1.5),
    );
    this.renderer.setClearColor(0, 0);
    this.camera.position.z = 5000;
    const key = new THREE.DirectionalLight(0xffffff, 1.62);
    key.position.set(-2, 3, 4);
    const rim = new THREE.DirectionalLight(0xffffff, 0.9);
    rim.position.set(2, 1, -2);
    this.scene.add(
      this.model.mesh,
      key,
      rim,
      new THREE.HemisphereLight(0xffffff, 0x777777, 1.22),
    );
  }

  show(
    points: readonly HandPoint[],
    world?: readonly HandPoint[],
    handedness?: string,
    ball?: HandBallView,
  ) {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    // Display poses already interpolate metric depth on the same timeline as XY.
    if (!this.model.pose(points, world, w, h, handedness, true, ball)) {
      if (ball) this.showBall(ball);
      else this.clear();
      return false;
    }
    this.model.mesh.visible = true;
    this.render(w, h, ball);
    return true;
  }

  showBall(ball: HandBallView) {
    this.model.reset();
    this.model.mesh.visible = false;
    this.render(this.canvas.clientWidth, this.canvas.clientHeight, ball);
  }

  private render(w: number, h: number, view?: HandBallView) {
    if (!w || !h) return;
    if (w !== this.width || h !== this.height) {
      this.width = w;
      this.height = h;
      this.renderer.setSize(w, h, false);
      this.camera.left = -w / 2;
      this.camera.right = w / 2;
      this.camera.top = h / 2;
      this.camera.bottom = -h / 2;
      this.camera.updateProjectionMatrix();
    }
    if (this.sharedARScene) {
      // The floor scene owns the actual capsule. Its projected silhouette
      // writes depth only, revealing that capsule through glove surfaces
      // behind it while the finger pads nearest the camera remain visible.
      if (view?.held && this.model.mesh.visible) {
        if (!this.gripMask) {
          this.gripMask = new THREE.Mesh(
            new THREE.SphereGeometry(1, 24, 16),
            new THREE.MeshBasicMaterial({
              colorWrite: false,
              depthWrite: true,
            }),
          );
          this.gripMask.renderOrder = -1;
          this.scene.add(this.gripMask);
        }
        this.gripMask.visible = true;
        const mask = view.mask;
        this.gripMask.scale.set(
          Math.max(0.1, (mask?.majorPx ?? view.radiusPx) - 0.35),
          Math.max(0.1, (mask?.minorPx ?? view.radiusPx) - 0.35),
          view.radiusPx,
        );
        this.gripMask.rotation.z = mask?.angle ?? 0;
        this.gripMask.position.set(
          ((mask?.x ?? view.x) - 0.5) * w,
          (0.5 - (mask?.y ?? view.y)) * h,
          view.depth ?? 0,
        );
      } else if (this.gripMask) this.gripMask.visible = false;
    } else if (view) {
      const kind = view.kind ?? "standard";
      let ball = this.balls.get(kind);
      if (!ball) {
        ball = createFieldBall(kind);
        this.scene.add(ball);
        this.balls.set(kind, ball);
      }
      if (this.ball && this.ball !== ball) this.ball.visible = false;
      this.ball = ball;
      ball.visible = true;
      if (view.rotation) ball.quaternion.copy(view.rotation);
      ball.scale.setScalar(view.radiusPx / 0.3);
      const z = view.held && this.model.mesh.visible ? (view.depth ?? 0) : 0;
      ball.position.set((view.x - 0.5) * w, (0.5 - view.y) * h, z);
      ball.userData.setGlow(view.held ? 0.35 : 0);
    } else if (this.ball) {
      this.ball.visible = false;
    }
    this.renderer.render(this.scene, this.camera);
  }

  clear() {
    this.model.reset();
    this.renderer.clear();
  }
  dispose() {
    this.gripMask?.geometry.dispose();
    this.gripMask?.material.dispose();
    for (const ball of this.balls.values()) disposeScene(ball);
    this.balls.clear();
    this.model.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
