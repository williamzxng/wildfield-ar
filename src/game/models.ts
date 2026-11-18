import * as THREE from "three";

export type BallTier = "standard" | "advanced" | "premium";
type Point = [number, number, number];
type Paint = THREE.MeshStandardMaterial;
type Tint = (x: number, y: number, z: number) => THREE.Color;

const v = (p: Point) => new THREE.Vector3(...p);
const color = (value: string) => new THREE.Color(value);
const blend = (a: THREE.Color, b: THREE.Color, t: number) =>
  a.clone().lerp(b, THREE.MathUtils.clamp(t, 0, 1));

function paint(value: string, roughness = 0.71, metalness = 0): Paint {
  return new THREE.MeshStandardMaterial({ color: value, roughness, metalness });
}

function mesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: Paint,
) {
  const object = new THREE.Mesh(geometry, material);
  object.castShadow = true;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}

function group(parent: THREE.Object3D, position: Point = [0, 0, 0]) {
  const result = new THREE.Group();
  result.position.set(...position);
  parent.add(result);
  return result;
}

function oval(
  parent: THREE.Object3D,
  position: Point,
  size: Point,
  material: Paint,
  tint?: Tint,
  detail = Math.max(...size) > 0.1 ? 28 : 18,
) {
  const geo = new THREE.SphereGeometry(1, detail, Math.ceil(detail * 0.72));
  if (tint) {
    const coords = geo.getAttribute("position");
    const rgb: number[] = [];
    for (let i = 0; i < coords.count; i++) {
      const c = tint(coords.getX(i), coords.getY(i), coords.getZ(i));
      rgb.push(c.r, c.g, c.b);
    }
    geo.setAttribute("color", new THREE.Float32BufferAttribute(rgb, 3));
  }
  const object = mesh(parent, geo, material);
  object.position.set(...position);
  object.scale.set(...size);
  return object;
}

function stroke(
  parent: THREE.Object3D,
  points: Point[],
  radius: number,
  material: Paint,
) {
  const path = new THREE.CatmullRomCurve3(points.map(v));
  return mesh(
    parent,
    new THREE.TubeGeometry(path, 16, radius, 7, false),
    material,
  );
}

// A continuous, plump blade with a curved spine. The upper and lower surfaces meet
// along rounded edges, so the silhouette also works from above and behind.
function blade(
  parent: THREE.Object3D,
  points: [Point, Point, Point],
  width: number,
  depth: number,
  bottom: string,
  top: string,
  material: Paint,
  pointedness = 0.75,
) {
  const path = new THREE.QuadraticBezierCurve3(
    ...(points.map(v) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]),
  );
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const rootColor = color(bottom),
    tipColor = color(top);
  const rings = 18,
    sides = 14;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const center = path.getPoint(t),
      tangent = path.getTangent(t);
    const side = new THREE.Vector3(tangent.y, -tangent.x, 0).normalize();
    const face = side.clone().cross(tangent).normalize();
    const radius = Math.max(0.001, Math.sin(Math.PI * t)) ** pointedness;
    const w = width * radius * (1.1 - 0.26 * t);
    for (let j = 0; j < sides; j++) {
      const theta = (Math.PI * 2 * j) / sides;
      const cs = Math.cos(theta),
        sn = Math.sin(theta);
      const p = center
        .clone()
        .addScaledVector(side, cs * w)
        .addScaledVector(face, sn * depth * radius);
      positions.push(p.x, p.y, p.z);
      const c = blend(rootColor, tipColor, t * 0.9 + 0.09 * Math.abs(cs));
      colors.push(c.r, c.g, c.b);
      if (i < rings) {
        const a = i * sides + j,
          b = i * sides + ((j + 1) % sides);
        indices.push(a, a + sides, b + sides, a, b + sides, b);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return mesh(parent, geo, material);
}

/** Mossprout faces +Z. Its feet rest on y = 0 and the sprout is about 1.9 units tall. */
export function createMonster(): THREE.Group {
  const monster = new THREE.Group();
  monster.name = "Mossprout";
  const fur = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.84,
  });
  const leaf = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.59,
  });
  const sage = color("#80bc91"),
    mint = color("#bee2a9");
  const cream = color("#f9edbd"),
    honey = color("#e9ce83");
  const vanilla = paint("#fff2c9"),
    vein = paint("#c4dd87"),
    dark = paint("#3e4d3e");
  const body = group(monster);
  const torso = oval(
    body,
    [0, 0.45, -0.018],
    [0.36, 0.389, 0.31],
    fur,
    (x, y, z) => {
      const coat = blend(sage, mint, 0.32 + 0.26 * y + 0.28 * z);
      const belly = (x / (0.76 - y * 0.06)) ** 2 + ((y + 0.04) / 0.83) ** 2;
      const mask =
        z > 0 ? 1 - THREE.MathUtils.smoothstep(belly, 0.91, 1.04) : 0;
      return blend(coat, blend(honey, cream, 0.62 + 0.25 * z), mask);
    },
    52,
  );
  torso.name = "Torso";

  const feet = [-1, 1].map((sign) => {
    const foot = group(body, [0.216 * sign, 0.118, 0.052]);
    foot.rotation.y = sign * 0.24;
    oval(foot, [0, 0, 0], [0.159, 0.117, 0.195], fur, (_x, y, z) =>
      blend(sage, mint, 0.35 + y * 0.22 + z * 0.32),
    );
    for (const x of [-0.045, 0.028]) {
      oval(foot, [x, 0.003, 0.182], [0.019, 0.023, 0.007], vanilla);
    }
    return foot;
  });

  // A three-leaf tail peeks out on the left when viewed from the front.
  blade(
    body,
    [
      [-0.18, 0.31, -0.23],
      [-0.45, 0.42, -0.37],
      [-0.48, 0.62, -0.35],
    ],
    0.083,
    0.046,
    "#639e68",
    "#bdce76",
    leaf,
  );
  blade(
    body,
    [
      [-0.17, 0.33, -0.24],
      [-0.24, 0.52, -0.4],
      [-0.26, 0.65, -0.44],
    ],
    0.076,
    0.044,
    "#5c996d",
    "#afcf78",
    leaf,
  );

  const arms = [-1, 1].map((sign) => {
    const arm = group(body, [sign * 0.272, 0.665, 0.05]);
    arm.rotation.z = sign === 1 ? 0.16 : 0;
    blade(
      arm,
      [
        [0, 0, 0],
        [sign * 0.12, -0.12, 0.029],
        [sign * 0.232, -0.216, 0.06],
      ],
      0.105,
      0.084,
      "#91c791",
      "#bfe393",
      fur,
      0.56,
    );
    blade(
      arm,
      [
        [sign * 0.11, -0.116, 0.018],
        [sign * 0.18, -0.153, 0.03],
        [sign * 0.249, -0.158, 0.038],
      ],
      0.038,
      0.041,
      "#aad696",
      "#c2df92",
      fur,
    );
    return arm;
  });

  const head = group(body, [0, 0.961, 0.012]);
  const peach = color("#efa995"),
    muzzle = color("#e0e8af");
  const face = oval(
    head,
    [0, 0, 0],
    [0.49, 0.414, 0.38],
    fur,
    (x, y, z) => {
      const coat = blend(sage, mint, 0.48 + y * 0.24 + z * 0.3);
      if (z < 0) return coat;
      const nosePatch = (x / 0.4) ** 2 + ((y + 0.22) / 0.32) ** 2;
      const jaw = blend(coat, muzzle, Math.exp(-1.28 * nosePatch) * 0.48);
      const cheek =
        ((Math.abs(x) - 0.65) / 0.18) ** 2 + ((y + 0.174) / 0.12) ** 2;
      return blend(jaw, peach, 0.88 * Math.exp(-0.86 * cheek * cheek));
    },
    72,
  );
  face.name = "Face";
  // Sculpt the cheek tufts into the face to keep their shading and color continuous.
  const surface = face.geometry.getAttribute("position");
  for (let i = 0; i < surface.count; i++) {
    const x = surface.getX(i),
      y = surface.getY(i);
    const upper = Math.exp(-(Math.abs((y + 0.06) / 0.14) ** 1.35));
    const lower = Math.exp(-(Math.abs((y + 0.3) / 0.115) ** 1.35));
    const tuft = (0.185 * upper + 0.158 * lower) * Math.abs(x) ** 6;
    surface.setX(i, x + Math.sign(x) * tuft);
  }
  face.geometry.computeVertexNormals();
  const ears = [-1, 1].map((sign) => {
    const ear = group(head, [sign * 0.286, 0.214, -0.062]);
    ear.rotation.z = sign === -1 ? 0.06 : 0.015;
    const tip = sign === -1 ? 0.477 : 0.453;
    blade(
      ear,
      [
        [-sign * 0.025, -0.076, 0],
        [sign * 0.092, 0.21, 0.012],
        [sign * 0.178, tip, -0.025],
      ],
      0.121,
      0.089,
      "#8bc28e",
      "#c5e5a0",
      fur,
      0.73,
    );
    blade(
      ear,
      [
        [sign * 0.011, 0.034, 0.078],
        [sign * 0.093, 0.217, 0.112],
        [sign * 0.151, tip - 0.068, 0.043],
      ],
      0.066,
      0.02,
      "#dd967c",
      "#f8cf9e",
      fur,
      0.77,
    );
    return ear;
  });

  const eyes: THREE.Group[] = [];
  const iris = paint("#43594b", 0.26),
    pupil = paint("#202f2a", 0.21);
  const eyeEdge = paint("#364e43", 0.39),
    eyeSpark = paint("#fffbea", 0.15);
  eyeSpark.emissive.set("#fffbea");
  eyeSpark.emissiveIntensity = 0.23;
  const brow = paint("#7fa97a"),
    lowerGlint = paint("#92ad87", 0.38);
  for (const sign of [-1, 1]) {
    const eye = group(head, [sign * 0.196, 0.039, 0.347]);
    eye.rotation.y = sign * 0.28;
    eye.rotation.z = -sign * 0.04;
    oval(eye, [0, 0, 0], [0.095, 0.116, 0.028], eyeEdge);
    oval(eye, [0, -0.003, 0.012], [0.091, 0.11, 0.031], iris);
    oval(eye, [-sign * 0.002, 0.009, 0.033], [0.074, 0.084, 0.022], pupil);
    oval(eye, [-0.025, 0.046, 0.053], [0.025, 0.032, 0.008], eyeSpark);
    oval(eye, [0.031, 0.01, 0.055], [0.011, 0.012, 0.005], eyeSpark);
    oval(eye, [0.017, -0.071, 0.038], [0.022, 0.009, 0.005], lowerGlint);
    eyes.push(eye);
    const browMark = oval(
      head,
      [sign * 0.193, 0.198, 0.294],
      [0.047, 0.014, 0.011],
      brow,
    );
    browMark.rotation.y = sign * 0.3;
    browMark.rotation.z = sign * 0.14;
    for (const [dx, dy] of [
      [-0.016, 0.006],
      [0.005, -0.005],
      [0.022, 0.009],
    ]) {
      const x = sign * (0.316 + dx),
        y = -0.071 + dy;
      const z = 0.38 * Math.sqrt(1 - (x / 0.49) ** 2 - (y / 0.414) ** 2);
      const spot = oval(
        head,
        [x, y, z + 0.002],
        [0.0046, 0.0052, 0.0038],
        vanilla,
      );
      spot.rotation.y = sign * 0.5;
    }
  }
  const nose = oval(head, [0, -0.03, 0.386], [0.035, 0.02, 0.02], dark);
  nose.rotation.z = -0.06;
  const smile = new THREE.Shape();
  smile.moveTo(-0.067, 0.003);
  smile.bezierCurveTo(-0.043, -0.004, 0.018, -0.005, 0.066, 0.016);
  smile.bezierCurveTo(0.044, -0.049, -0.031, -0.06, -0.067, 0.003);
  const mouth = mesh(
    head,
    new THREE.ShapeGeometry(smile, 24),
    paint("#65493d"),
  );
  mouth.position.set(0, -0.076, 0.377);
  mouth.rotation.x = -0.28;
  const tongue = new THREE.Shape();
  tongue.moveTo(-0.028, -0.028);
  tongue.bezierCurveTo(-0.008, -0.014, 0.021, -0.012, 0.034, -0.02);
  tongue.bezierCurveTo(0.012, -0.039, -0.012, -0.04, -0.028, -0.028);
  mesh(
    mouth,
    new THREE.ShapeGeometry(tongue, 16),
    paint("#e69b84"),
  ).position.z = 0.001;
  // Seed-shaped blazes in the forehead follow the curvature of the skull.
  const seed = paint("#e6eeb4");
  for (const [x, y, z, angle, radius] of [
    [-0.047, 0.251, 0.296, 0.47, 0.047],
    [0.005, 0.268, 0.286, -0.09, 0.055],
    [0.053, 0.25, 0.296, -0.53, 0.038],
  ]) {
    const mark = oval(head, [x, y, z], [0.014, radius, 0.008], seed);
    mark.rotation.set(-0.6, 0, angle);
  }

  const crown = group(head, [-0.026, 0.326, -0.012]);
  const stem = paint("#679851", 0.74);
  stroke(
    crown,
    [
      [0, 0, 0],
      [0.012, 0.092, 0.021],
      [0.008, 0.218, 0.01],
      [0.033, 0.309, -0.003],
    ],
    0.026,
    stem,
  );
  const leftLeaf = group(crown, [0.012, 0.233, 0.01]);
  blade(
    leftLeaf,
    [
      [0, 0, 0],
      [-0.102, 0.21, -0.034],
      [-0.346, 0.188, -0.059],
    ],
    0.094,
    0.044,
    "#4b9862",
    "#b1d264",
    leaf,
  );
  stroke(
    leftLeaf,
    [
      [-0.007, 0.016, 0.017],
      [-0.068, 0.107, 0.018],
      [-0.151, 0.166, 0.006],
      [-0.257, 0.188, -0.02],
    ],
    0.006,
    vein,
  );
  const rightLeaf = group(crown, [0.024, 0.271, 0]);
  blade(
    rightLeaf,
    [
      [0, 0, 0],
      [0.122, 0.266, -0.008],
      [0.356, 0.273, 0.026],
    ],
    0.1,
    0.052,
    "#45885a",
    "#a6cf69",
    leaf,
  );
  stroke(
    rightLeaf,
    [
      [0.009, 0.015, 0.021],
      [0.079, 0.134, 0.043],
      [0.175, 0.22, 0.053],
      [0.282, 0.259, 0.054],
    ],
    0.006,
    vein,
  );
  blade(
    crown,
    [
      [0, 0.021, 0.008],
      [0.061, 0.095, 0.068],
      [0.144, 0.098, 0.084],
    ],
    0.039,
    0.021,
    "#81af68",
    "#c0db83",
    leaf,
  );

  monster.userData.pose = (seconds: number) => {
    const breath = Math.sin(seconds * 2.1);
    body.scale.set(1 - breath * 0.008, 1 + breath * 0.01, 1 - breath * 0.006);
    head.rotation.z = Math.sin(seconds * 0.94) * 0.029 - 0.019;
    head.rotation.y = Math.sin(seconds * 0.72) * 0.05;
    leftLeaf.rotation.z = -0.035 + Math.sin(seconds * 2.1 - 0.48) * 0.055;
    rightLeaf.rotation.z = Math.sin(seconds * 2.1 - 0.66) * 0.046;
    ears[0].rotation.z = 0.06 + Math.sin(seconds * 2.1 + 0.5) * 0.029;
    ears[1].rotation.z = 0.015 + Math.sin(seconds * 2.1 - 0.6) * 0.02;
    arms[0].rotation.z = Math.sin(seconds * 2.1 + 0.4) * 0.055;
    arms[1].rotation.z = 0.16 + Math.sin(seconds * 2.1 - 0.13) * 0.09;
    feet[0].rotation.x = Math.sin(seconds * 2.1 + 0.45) * 0.045;
    feet[1].rotation.x = -Math.sin(seconds * 2.1 + 0.45) * 0.04;
    const blinkTime = ((seconds + 1.4) % 4.8) - 2.4;
    const blink = 1 - 0.95 * Math.exp((-blinkTime * blinkTime) / 0.0033);
    eyes.forEach((eye) => {
      eye.scale.y = blink;
    });
  };
  return monster;
}

const seedPodColors = {
  standard: {
    shadow: "#095955",
    jade: "#36bbaa",
    vein: "#bcf6cb",
    core: "#edac43",
  },
  advanced: {
    shadow: "#164e65",
    jade: "#54a6b7",
    vein: "#b7f2ed",
    core: "#f6b878",
  },
  premium: {
    shadow: "#444059",
    jade: "#977eac",
    vein: "#f6dfbe",
    core: "#f4ba55",
  },
};

/** The three husks spiral around a warm seed. Their veins are part of the skin,
 * so the compact AR model needs only one draw per moving part. */
export function createBall(
  tier: BallTier = "standard",
  compact = false,
): THREE.Group {
  const ball = new THREE.Group();
  ball.name = tier + " capsule";
  const palette = seedPodColors[tier];
  const radius = 0.3;
  const heart = paint(palette.core, 0.35, 0.17);
  heart.emissive.set(palette.core);
  const seed = oval(
    ball,
    [0, -0.002, 0],
    [radius * 0.93, radius * 0.98, radius * 0.93],
    heart,
    undefined,
    compact ? 18 : 32,
  );
  seed.name = "Amber seed";
  const enamel = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.34,
    metalness: 0.14,
    side: THREE.DoubleSide,
  });
  const shadow = color(palette.shadow),
    jade = color(palette.jade),
    vein = color(palette.vein);
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const rows = compact ? 18 : 32;
  // Place vertices along the narrow raised midrib as well as across the broad husk.
  // Follow each vein with a column of vertices so its curve stays continuous
  // even on the compact mesh, where a vein is narrower than a regular quad.
  function branch(t: number, base: number, reach: number) {
    const along = THREE.MathUtils.clamp((t - base) / 0.34, 0, 1);
    const center =
      0.59 + reach * (0.11 + 0.89 * Math.sin((along * Math.PI) / 2));
    const width = Math.min(
      0.042 * (1 - 0.68 * along),
      Math.abs(center - 0.59) * 0.34,
    );
    const strength =
      THREE.MathUtils.smoothstep(t, base - 0.05, base) * (1 - along * along);
    return { center, width, strength };
  }
  const sector = (Math.PI * 2) / 3;
  for (let row = 0; row <= rows; row++) {
    const t = row / rows;
    const latitude = -1.51 + 2.96 * t;
    const sin = Math.sin(latitude),
      cos = Math.cos(latitude);
    const bow = Math.sin(Math.PI * t);
    const twist = -0.7 + t * 1.5 + 0.2 * Math.sin(2 * Math.PI * t);
    const left = branch(t, 0.31, -0.4),
      right = branch(t, 0.47, 0.32);
    const l = left.center,
      r = right.center;
    const columns = [
      0,
      l * 0.24,
      l * 0.48,
      l * 0.72,
      l - left.width,
      l,
      l + left.width,
      (l + 0.59) / 2,
      0.576,
      0.59,
      0.604,
      (0.59 + r) / 2,
      r - right.width,
      r,
      r + right.width,
      r + (1 - r) * 0.35,
      r + (1 - r) * 0.68,
      1,
    ];
    for (let col = 0; col < columns.length; col++) {
      const u = columns[col];
      const longitude = twist + (u - 0.5) * (sector - 0.128 - 0.07 * bow);
      const rib = Math.max(0, 1 - Math.abs(u - 0.59) / 0.071) * bow;
      const broad = Math.sin(Math.PI * u);
      const radial =
        radius * cos * (0.981 - 0.035 * sin + 0.015 * broad + 0.018 * rib);
      positions.push(
        radial * Math.sin(longitude),
        radius * sin + 0.26,
        radial * Math.cos(longitude),
      );
      const surface = blend(shadow, jade, 0.14 + 0.6 * t + 0.22 * broad);
      const leafVeins = Math.max(
        rib,
        col === 5 ? left.strength * 0.85 : 0,
        col === 13 ? right.strength * 0.78 : 0,
      );
      surface.lerp(vein, leafVeins * 0.92 + 0.11 * t * t);
      colors.push(surface.r, surface.g, surface.b);
      if (row < rows && col + 1 < columns.length) {
        const a = row * columns.length + col,
          b = a + columns.length;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const husk = new THREE.BufferGeometry();
  husk.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  husk.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  husk.setIndex(indices);
  husk.computeVertexNormals();

  const petals: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const socket = group(ball, [0, -0.26, 0]);
    socket.rotation.y = i * sector - 0.46;
    const petal = mesh(socket, husk, enamel);
    petal.name = "Spiral husk " + (i + 1);
    petals.push(petal);
  }
  ball.userData.setOpen = (fraction: number) => {
    const opening = THREE.MathUtils.clamp(fraction, 0, 1);
    for (const petal of petals) petal.rotation.x = opening * 0.98;
    // The seed contracts as the husks open to leave room for the capture effect.
    seed.scale.set(
      radius * (0.93 - 0.57 * opening),
      radius * (0.98 - 0.57 * opening),
      radius * (0.93 - 0.57 * opening),
    );
  };
  ball.userData.setGlow = (amount: number) => {
    heart.emissiveIntensity = 0.18 + 1.45 * THREE.MathUtils.clamp(amount, 0, 1);
  };
  ball.userData.setGlow(0);
  return ball;
}
