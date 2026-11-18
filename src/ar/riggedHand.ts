import * as THREE from "three";

/** Image landmarks use top-left normalized coordinates. World landmarks use metres. */
export interface HandPoint {
  x: number;
  y: number;
  z?: number;
}

const digits = [
  { name: "thumb", base: 1, radius: 0.0104 },
  { name: "index", base: 5, radius: 0.0096 },
  { name: "middle", base: 9, radius: 0.0101 },
  { name: "ring", base: 13, radius: 0.0092 },
  { name: "little", base: 17, radius: 0.0079 },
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
  basis(frames[0], along, across, outward)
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
  for (const { base } of digits) {
    for (let j = 0; j < 4; j++) {
      const i = base + j;
      // The terminal landmark is a tip. Its orientation follows the fingertip segment.
      const a = j === 3 ? i - 1 : i;
      const b = a + 1;
      along.subVectors(points[b], points[a]);
      const stretch = Math.max(
        0.01,
        along.length() / bindPoints[b].distanceTo(bindPoints[a]),
      );
      basis(frames[i], along, across, outward)
        .scale(scale.set(thickness, stretch, thickness))
        .setPosition(points[i]);
    }
  }
}

const bindFrames = parentOf.map(() => new THREE.Matrix4());
jointFrames(bindPoints, bindFrames);

function gloveGeometry() {
  const vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const bones: number[] = [],
    weights: number[] = [];
  const skinColor = new THREE.Color(0x72b89d);
  const panelColor = new THREE.Color(0xbbd8b5);
  const seamColor = new THREE.Color(0x457968);
  const cuffColor = new THREE.Color(0x315850);
  const trimColor = new THREE.Color(0xd9b365);
  const clay = new THREE.Color();
  const vertex = (
    p: THREE.Vector3,
    color: THREE.Color,
    a: number,
    b = a,
    t = 0,
    c = a,
    s = 0,
  ) => {
    const id = vertices.length / 3;
    vertices.push(p.x, p.y, p.z);
    colors.push(color.r, color.g, color.b);
    bones.push(a, b, c, 0);
    weights.push(1 - t - s, t, s, 0);
    return id;
  };
  const join = (lower: number[], upper: number[]) => {
    for (let i = 0; i < lower.length; i++) {
      const next = (i + 1) % lower.length;
      indices.push(
        lower[i],
        upper[i],
        lower[next],
        lower[next],
        upper[i],
        upper[next],
      );
    }
  };
  const cap = (ring: number[], center: number, top: boolean) => {
    for (let i = 0; i < ring.length; i++) {
      const next = (i + 1) % ring.length;
      if (top) indices.push(center, ring[next], ring[i]);
      else indices.push(center, ring[i], ring[next]);
    }
  };
  // A shaped palm and short flared wrist. Its upper edge follows the knuckle
  // arc and binds to the metacarpal heads; the wrist remains on the root bone.
  const palmRows = [
    [-0.034, 0.026, 0.016],
    [-0.031, 0.027, 0.017],
    [-0.027, 0.027, 0.0175],
    [-0.024, 0.026, 0.017],
    [-0.014, 0.025, 0.016],
    [-0.009, 0.0235, 0.014],
    [0.001, 0.0225, 0.0135],
    [0.019, 0.03, 0.0155],
    [0.031, 0.034, 0.017],
    [0.04, 0.036, 0.017],
    [0.05, 0.0375, 0.0165],
    [0.057, 0.038, 0.016],
    [0.066, 0.038, 0.013],
    [0.072, 0.037, 0.009],
    [0.078, 0.035, 0.004],
  ];
  let last: number[] = [];
  for (const [y, rx, rz] of palmRows) {
    const ring: number[] = [];
    for (let side = 0; side < 32; side++) {
      const angle = (2 * Math.PI * side) / 32;
      const cos = Math.cos(angle),
        sin = Math.sin(angle);
      const x = Math.sign(cos) * Math.abs(cos) ** 0.8 * rx;
      const z = Math.sign(sin) * Math.abs(sin) ** 0.8 * rz;
      let left = 0;
      while (left < 2 && x > bindPoints[knuckles[left + 1]].x) left++;
      const a = bindPoints[knuckles[left]],
        b = bindPoints[knuckles[left + 1]];
      const mix = THREE.MathUtils.clamp((x - a.x) / (b.x - a.x), 0, 1);
      const taper = THREE.MathUtils.clamp((y - 0.03) / 0.046, 0, 1);
      const height = y + taper * (THREE.MathUtils.lerp(a.y, b.y, mix) - 0.076);
      const heel =
        0.005 *
        Math.exp(-(((x + 0.019) / 0.014) ** 2 + ((y - 0.026) / 0.021) ** 2));
      const ridge = 0.0015 * Math.cos(mix * 2 * Math.PI) * taper;
      const color =
        y <= -0.014 ? (y === -0.027 ? trimColor : cuffColor) : skinColor;
      clay.copy(color);
      if (y > 0.001) clay.lerp(panelColor, Math.abs(sin) * taper * 0.14);
      ring.push(
        vertex(
          position.set(x, height, z + sin * (heel + ridge)),
          clay,
          0,
          21 + left,
          taper * (1 - mix),
          22 + left,
          taper * mix,
        ),
      );
    }
    if (last.length) join(last, ring);
    else cap(ring, vertex(position.set(0, y, 0), cuffColor, 0), false);
    last = ring;
  }
  cap(last, vertex(position.set(0, 0.074, 0), skinColor, 22, 23, 0.43), true);

  // Each digit is a continuous, tapered surface. Joint rings share weights
  // across neighboring bones, preserving the bend between phalanges.
  const rows = [
    [-0.46, 0.38],
    [-0.26, 0.79],
    [0, 1],
    [0.22, 1.01],
    [0.62, 0.94],
    [0.74, 0.91],
    [0.85, 0.92],
    [0.94, 0.94],
    [1, 0.94],
    [1.12, 0.91],
    [1.22, 0.88],
    [1.65, 0.8],
    [1.83, 0.79],
    [1.94, 0.82],
    [2, 0.84],
    [2.15, 0.8],
    [2.27, 0.78],
    [2.5, 0.76],
    [2.68, 0.72],
    [2.86, 0.61],
    [2.96, 0.39],
    [2.99, 0.2],
  ];
  for (const { base, radius } of digits) {
    last = [];
    for (const [u, r] of rows) {
      const segment = THREE.MathUtils.clamp(Math.floor(u), 0, 2);
      const i = base + segment;
      const t = u - segment;
      const center = bindPoints[i].clone().lerp(bindPoints[i + 1], t);
      const frame = bindFrames[i];
      const x = new THREE.Vector3().setFromMatrixColumn(frame, 0).normalize();
      const z = new THREE.Vector3().setFromMatrixColumn(frame, 2).normalize();
      const ring: number[] = [];
      const prev = segment
        ? i - 1
        : base === 1
          ? 0
          : 21 + knuckles.indexOf(base);
      const adjacent = t < 0.18 ? prev : Math.min(base + 2, i + 1);
      const blend =
        t < 0.18
          ? THREE.MathUtils.clamp(0.5 * (1 - t / 0.18), 0, 1)
          : 0.5 * THREE.MathUtils.clamp((t - 0.78) / 0.22, 0, 1);
      for (let side = 0; side < 12; side++) {
        const angle = (2 * Math.PI * side) / 12;
        const cos = Math.cos(angle),
          sin = Math.sin(angle);
        position
          .copy(center)
          .addScaledVector(x, cos * radius * r)
          .addScaledVector(z, sin * radius * r * 0.85);
        const pad = (u >= 0.85 && u <= 1.12) || (u >= 1.94 && u <= 2.15);
        const seam = u === 0.74 || u === 1.83;
        clay
          .copy(skinColor)
          .lerp(
            seam ? seamColor : panelColor,
            (seam ? 0.77 : pad ? 0.8 : u >= 2.5 ? 0.98 : 0.06) * sin * sin,
          );
        ring.push(vertex(position, clay, i, adjacent, blend));
      }
      if (last.length) join(last, ring);
      else cap(ring, vertex(center, skinColor, i), false);
      last = ring;
    }
    cap(last, vertex(bindPoints[base + 3], skinColor, base + 3), true);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(bones, 4));
  geometry.setAttribute(
    "skinWeight",
    new THREE.Float32BufferAttribute(weights, 4),
  );
  geometry.computeVertexNormals();
  return geometry;
}

export class RiggedHandModel {
  readonly mesh: THREE.SkinnedMesh<
    THREE.BufferGeometry,
    THREE.MeshStandardMaterial
  >;
  private readonly bones = parentOf.map(() => new THREE.Bone());
  private readonly frames = parentOf.map(() => new THREE.Matrix4());
  private readonly points = bindPoints.map(() => new THREE.Vector3());
  private lastPose = -Infinity;
  private previousHand: string | undefined;

  constructor() {
    this.mesh = new THREE.SkinnedMesh(
      gloveGeometry(),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.77,
        metalness: 0.04,
      }),
    );
    this.mesh.name = "Wrist glove";
    this.mesh.frustumCulled = false;
    this.bones.forEach((bone, i) => {
      bone.name =
        i >= 21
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
    let numerator = 0,
      denominator = 0;
    if (metric) {
      for (const [a, b] of [
        [0, 5],
        [0, 9],
        [0, 17],
        [5, 17],
      ]) {
        const d = Math.hypot(
          metric[a].x - metric[b].x,
          metric[a].y - metric[b].y,
        );
        numerator +=
          d *
          Math.hypot(
            (image[a].x - image[b].x) * w,
            (image[a].y - image[b].y) * h,
          );
        denominator += d * d;
      }
    }
    const pixelsPerMetre = denominator > 0.00005 ? numerator / denominator : 0;
    const wristZ = image[0].z ?? 0;
    const now = performance.now(),
      dt = now - this.lastPose;
    const depthBlend =
      dt > 0 && dt < 160 && this.previousHand === handedness
        ? 1 - Math.exp(-dt / 22)
        : 1;
    this.points.forEach((p, i) => {
      const z =
        metric && pixelsPerMetre > 0
          ? (metric[0].z! - metric[i].z!) * pixelsPerMetre
          : (wristZ - (image[i].z ?? wristZ)) * w;
      p.set(
        (image[i].x - 0.5) * w,
        (0.5 - image[i].y) * h,
        THREE.MathUtils.lerp(p.z, Number.isFinite(z) ? z : 0, depthBlend),
      );
    });
    jointFrames(this.points, this.frames);
    this.applyFrames(this.frames);
    this.lastPose = now;
    this.previousHand = handedness;
    return true;
  }

  reset() {
    this.lastPose = -Infinity;
  }

  dispose() {
    this.mesh.skeleton.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** One transparent draw call per detected hand pose, registered to the AR view. */
export class RiggedHandRenderer {
  private readonly model = new RiggedHandModel();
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

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setClearColor(0, 0);
    this.camera.position.z = 5000;
    const key = new THREE.DirectionalLight(0xfff1d5, 2.2);
    key.position.set(-2, 3, 4);
    const rim = new THREE.DirectionalLight(0xd7ffe9, 1.45);
    rim.position.set(2, 1, -2);
    this.scene.add(
      this.model.mesh,
      key,
      rim,
      new THREE.HemisphereLight(0xe4fff4, 0x5d7868, 1.25),
    );
  }

  show(
    points: readonly HandPoint[],
    world?: readonly HandPoint[],
    handedness?: string,
  ) {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    if (!this.model.pose(points, world, w, h, handedness)) {
      this.clear();
      return;
    }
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
    this.renderer.render(this.scene, this.camera);
  }

  clear() {
    this.model.reset();
    this.renderer.clear();
  }
  dispose() {
    this.model.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
