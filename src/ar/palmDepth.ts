import { Vector2, Vector3, Vector4 } from "three";
import type { HandPose } from "./handMotion";
import { pixelsPerMetre } from "./palmHold";
import type { HandPoint } from "./riggedHand";

/** Keep the tracker from reversing the depth of an edge-on palm for a frame.
 * The wrist and knuckles still give reliable screen positions in this pose.
 * Both the glove and the ball use the corrected observation. */
export class PalmDepthContinuity {
  private readonly previousFace = new Vector3();
  private readonly previousShape = new Vector4();
  private readonly previousWrist = new Vector2();
  private readonly shape = new Vector4();
  private readonly imageFace = new Vector3();
  private readonly worldFace = new Vector3();
  private time = -Infinity;
  private side?: string;

  reset() {
    this.time = -Infinity;
  }

  observe(
    pose: HandPose,
    width: number,
    height: number,
    time: number,
  ): HandPose {
    const { image, world } = pose;
    if (image.length !== 21 || !(width > 0 && height > 0)) return pose;
    const xy = this.shape.set(
      (image[17].x - image[5].x) * width,
      (image[17].y - image[5].y) * height,
      (image[9].x - image[0].x) * width,
      (image[9].y - image[0].y) * height,
    );
    if (xy.lengthSq() < 36) return pose;
    const area = xy.x * xy.w - xy.y * xy.z;
    const narrow = Math.abs(area) / xy.lengthSq() < 0.19;
    const facing = (
      points: readonly HandPoint[],
      scale: number,
      normal: Vector3,
    ) => {
      const acrossZ = ((points[17].z ?? 0) - (points[5].z ?? 0)) * scale;
      const alongZ = ((points[9].z ?? 0) - (points[0].z ?? 0)) * scale;
      return normal
        .set(
          xy.y * alongZ - acrossZ * xy.w,
          acrossZ * xy.z - xy.x * alongZ,
          area,
        )
        .normalize();
    };
    facing(image, width, this.imageFace);
    const scale = pixelsPerMetre(image, world, width, height);
    const metric = !!world && scale > 0;
    if (metric) facing(world, scale, this.worldFace);
    const palmSize = xy.length();
    xy.divideScalar(palmSize);
    const wristTravel = Math.hypot(
      (image[0].x - this.previousWrist.x) * width,
      (image[0].y - this.previousWrist.y) * height,
    );
    // A true turn through edge-on changes the face progressively, or shows a
    // different projected wrist/knuckle direction. An inverted depth estimate
    // reverses XY of the normal while leaving its Z and the silhouette intact.
    const continuous =
      time > this.time &&
      time - this.time <= 380 &&
      wristTravel < Math.max(36, palmSize) &&
      this.side === pose.handedness &&
      narrow &&
      Math.abs(this.previousFace.z) < 0.65 &&
      xy.dot(this.previousShape) > 0.87;
    const reversed = (normal: Vector3) =>
      continuous &&
      Math.abs(normal.z) < 0.65 &&
      normal.dot(this.previousFace) < -0.5;
    const reverseImage = reversed(this.imageFace);
    const reverseWorld = metric && reversed(this.worldFace);
    const face = metric ? this.worldFace : this.imageFace;
    if (reverseWorld || (!metric && reverseImage)) {
      face.x = -face.x;
      face.y = -face.y;
    }
    // Degenerate, flattened depths should not overwrite the last usable
    // side-on observation during a moment of occlusion.
    if (!(continuous && Math.abs(face.z) > 0.9) && face.lengthSq() > 0.9) {
      this.previousFace.copy(face);
      this.previousShape.copy(xy);
      this.previousWrist.set(image[0].x, image[0].y);
      this.side = pose.handedness;
      this.time = time;
    }
    if (!reverseImage && !reverseWorld) return pose;
    const mirrorDepth = (points: readonly HandPoint[]) => {
      const wrist = points[0].z ?? 0;
      return points.map((p) => ({ ...p, z: 2 * wrist - (p.z ?? wrist) }));
    };
    return {
      ...pose,
      image: reverseImage ? mirrorDepth(image) : image,
      world: reverseWorld ? mirrorDepth(world!) : world,
    };
  }
}
