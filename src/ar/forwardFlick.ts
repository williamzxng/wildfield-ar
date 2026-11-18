import { clamp } from "../game/encounter";
import type { CatchMotion } from "./catchGesture";
import type { HandPoint } from "./riggedHand";
import type { Quaternion } from "three";

type PalmSize = {
  time: number;
  across: number;
  along: number;
  diagonal: number;
  rotation?: Quaternion;
};
type Span = "across" | "along" | "diagonal";
const palmSpans: readonly Span[] = ["across", "along", "diagonal"];

/** A push along the viewing ray has little screen travel. Two perpendicular
 * palm spans shrinking together provide evidence of forward motion. Neither
 * span depends on the thumb or index fingertip opening up. */
export class ForwardFlick {
  private samples: PalmSize[] = [];
  private impulse?: PalmSize & {
    speed: number;
    expires: number;
    needsSnap: boolean;
    spans: [Span, Span];
  };

  reset() {
    this.samples = [];
    this.impulse = undefined;
  }

  miss() {
    this.samples = [];
  }

  discardTurn() {
    const latest = this.samples.at(-1);
    this.samples = latest ? [latest] : [];
    this.impulse = undefined;
  }

  record(
    image: readonly HandPoint[],
    width: number,
    height: number,
    time: number,
    world?: readonly HandPoint[],
    rotation?: Quaternion,
  ) {
    if (
      image.length !== 21 ||
      !(width > 0 && height > 0) ||
      !Number.isFinite(time)
    )
      return;
    // Remove foreshortening at every wrist angle. On a diagonal wrist turn
    // both *projected* spans can shrink together even at constant distance.
    const span = (a: number, b: number) => {
      const pixels = Math.hypot(
        (image[a].x - image[b].x) * width,
        (image[a].y - image[b].y) * height,
      );
      if (world?.length !== 21) {
        return Math.hypot(
          pixels,
          ((image[a].z ?? 0) - (image[b].z ?? 0)) * width,
        );
      }
      const dx = world[a].x - world[b].x,
        dy = world[a].y - world[b].y;
      const dz = (world[a].z ?? 0) - (world[b].z ?? 0);
      const facing = Math.hypot(dx, dy) / Math.hypot(dx, dy, dz);
      return pixels >= 10 && facing >= 0.5 ? pixels / facing : 0;
    };
    const sample: PalmSize = {
      time,
      across: span(5, 17),
      along: span(0, 9),
      diagonal: span(0, 17),
      rotation,
    };
    if (palmSpans.filter((key) => sample[key] >= 12).length < 2)
      return this.miss();
    const previous = this.samples.at(-1);
    if (previous && time <= previous.time) return;
    const pulse = this.impulse;
    if (pulse) {
      // Repositioning a closed hand can prime a push. If the player then
      // rolls their wrist to inspect it, that earlier push is no longer a throw.
      // Continued extension through the turn can produce its own impulse below.
      const turned =
        rotation && pulse.rotation && rotation.angleTo(pulse.rotation) > 0.52;
      if (
        turned ||
        pulse.spans.every((key) => sample[key] > pulse[key] * 1.055)
      )
        this.impulse = undefined;
    }
    this.samples = this.samples.filter((point) => time - point.time <= 440);
    if (previous) {
      for (const from of this.samples) {
        const dt = time - from.time;
        if (dt < 35) continue;
        // Keep the same anatomical lengths on both ends of a comparison. If
        // a wrist turns edge-on during the throw, the wrist and its diagonal
        // are still observed on both frames, including the last face-on one.
        const [a, b] = palmSpans.filter(
          (key) => Math.min(sample[key], previous[key], from[key]) >= 12,
        );
        if (!a || !b || sample[a] >= previous[a] || sample[b] >= previous[b])
          continue;
        const across = 1 - sample[a] / from[a];
        const along = 1 - sample[b] / from[b];
        const turn =
          from.rotation && rotation ? from.rotation.angleTo(rotation) : 0;
        // Turning about the wrist changes how far the knuckles sit from the
        // lens. Discount the contraction this much angular travel of a palm
        // at this apparent size can explain before looking for a push.
        const pivot =
          Math.max(from[a], from[b]) / (0.7 * Math.max(width, height));
        const shrink = (across + along) / 2 - 2 * Math.sin(turn / 2) * pivot;
        const speed = (1000 * shrink) / dt;
        if (
          Math.min(across, along) < 0.025 ||
          Math.max(across, along) > 0.48 ||
          Math.abs(across - along) > Math.min(0.12, shrink * 1.1) ||
          Math.min(from[a] - sample[a], from[b] - sample[b]) < 1.3 ||
          speed < 0.26
        )
          continue;
        const needsSnap = shrink < 0.055;
        if (needsSnap && (shrink < 0.033 || speed < 0.33)) continue;
        if (
          needsSnap &&
          this.impulse &&
          !this.impulse.needsSnap &&
          time <= this.impulse.expires
        )
          continue;
        this.impulse = {
          ...sample,
          spans: [a, b],
          speed: clamp(0.72 + speed, 0.9, 2.4),
          needsSnap,
          expires: time + clamp((time - previous.time) * 2.5, 230, 380),
        };
        break;
      }
    }
    this.samples.push(sample);
  }

  motion(time: number, briskOpening = false): CatchMotion | null {
    const pulse = this.impulse;
    if (
      !pulse ||
      time < pulse.time ||
      time > pulse.expires ||
      (pulse.needsSnap && !briskOpening)
    )
      return null;
    return {
      vx: 0,
      vy: 0,
      speed: pulse.speed,
      style: "normal",
      spin: 0,
      forward: true,
    };
  }
}
