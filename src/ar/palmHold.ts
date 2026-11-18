import { Matrix4, Quaternion, Vector3 } from "three";
import type { HandPoint } from "./riggedHand";

const baselines = [
  [0, 5],
  [0, 9],
  [0, 17],
  [5, 17],
];
const wrist = new Vector3(),
  index = new Vector3(),
  little = new Vector3();
const along = new Vector3(),
  across = new Vector3(),
  normal = new Vector3();
const basis = new Matrix4();

/** Preserve the shell's existing orientation the instant the palm takes it. */
export function followPalm(
  shell: Quaternion,
  palm: Quaternion,
  offset?: Quaternion,
) {
  offset ??= palm.clone().invert().multiply(shell);
  shell.multiplyQuaternions(palm, offset);
  return offset;
}

/** Fit the relative metric depths to the same image scale as the glove. */
export function pixelsPerMetre(
  image: readonly HandPoint[],
  world: readonly HandPoint[] | undefined,
  width: number,
  height: number,
) {
  if (world?.length !== 21) return 0;
  let numerator = 0,
    denominator = 0;
  for (const [a, b] of baselines) {
    const d = Math.hypot(world[a].x - world[b].x, world[a].y - world[b].y);
    numerator +=
      d *
      Math.hypot(
        (image[a].x - image[b].x) * width,
        (image[a].y - image[b].y) * height,
      );
    denominator += d * d;
  }
  return denominator > 0.00005 ? numerator / denominator : 0;
}

/** Centre a sphere against the soft side of the palm. Its centre follows
 * the wrist and knuckles, including their roll, independently of fingertip motion. */
export function palmHold(
  image: readonly HandPoint[],
  width: number,
  height: number,
  radius: number,
  handedness?: string,
  world?: readonly HandPoint[],
  priorRotation?: Quaternion,
) {
  const metre = pixelsPerMetre(image, world, width, height);
  const depth = (i: number) =>
    metre && world
      ? ((world[0].z ?? 0) - (world[i].z ?? 0)) * metre
      : ((image[0].z ?? 0) - (image[i].z ?? 0)) * width;
  const joint = (out: Vector3, i: number) =>
    out.set(image[i].x * width, -image[i].y * height, depth(i));
  joint(wrist, 0);
  joint(index, 5);
  joint(little, 17);
  across.subVectors(little, index);
  joint(along, 9).sub(wrist);
  normal.crossVectors(across, along);
  // If occlusion flattens the knuckles into a line, a pixel of noise can
  // reverse the fitted normal. Keep the last face of this grip until the
  // camera once again resolves both dimensions of the palm.
  const longest = Math.max(across.lengthSq(), along.lengthSq());
  const stablePlane =
    longest > 0 && normal.lengthSq() > 0.035 * longest * longest;
  // Keep the shell tangent to the central palm pad. Contact compresses a
  // small amount of skin; it should not bury a larger ball deeper in the hand.
  const padDepth = 0.2 * along.length();
  const lift =
    padDepth + radius - Math.min(0.04 * along.length(), 0.12 * radius);
  let rotation = priorRotation;
  if (stablePlane) {
    normal.normalize();
    if (handedness === "Right") normal.negate();
    rotation = new Quaternion().setFromRotationMatrix(
      basis.makeBasis(
        across.crossVectors(along, normal).normalize(),
        along.normalize(),
        normal,
      ),
    );
  } else if (priorRotation) {
    normal.set(0, 0, 1).applyQuaternion(priorRotation);
  } else {
    normal.set(0, 0, 0);
  }
  const knuckles = index
    .add(little)
    .add(joint(across, 9))
    .add(joint(along, 13))
    .multiplyScalar(0.25);
  wrist.lerp(knuckles, 0.58).addScaledVector(normal, lift);
  return { x: wrist.x / width, y: -wrist.y / height, depth: wrist.z, rotation };
}
