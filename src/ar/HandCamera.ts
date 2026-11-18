import { CameraFeed } from "../input/camera";
import { visibleCameraRect } from "../input/hand";
import { watchCameraFrames } from "../input/videoFrames";
import { HandOverlay } from "./handOverlay";
import type { FloorOptions } from "./types";

/** Hand tracking on the live rear-camera video, independent of floor tracking. */
export class HandCamera {
  private readonly video = document.createElement("video");
  private readonly feed: CameraFeed;
  private readonly hands: HandOverlay;
  private closed = false;
  private stopFrames?: () => void;

  constructor(
    private readonly options: Pick<
      FloorOptions,
      "host" | "overlay" | "onError" | "onHandStatus"
    >,
  ) {
    this.video.className = "hand-camera-video";
    this.video.setAttribute("aria-label", "Live rear camera");
    this.feed = new CameraFeed(this.video, (message) =>
      options.onError?.(message),
    );
    this.hands = new HandOverlay(options.overlay, options.onHandStatus);
  }

  async start() {
    this.options.host.append(this.video);
    // Keep the permission request on the user's gesture. Load the model while
    // the rear camera is opening so the two startup costs can overlap.
    const opening = this.feed.start();
    this.hands.start();
    await opening;
    if (this.closed) return;
    this.stopFrames = watchCameraFrames(this.video, this.frame);
  }

  private frame = (now: number) => {
    if (this.closed) return;
    const { video, hands } = this;
    if (video.readyState >= 2 && hands.wantsFrame(now)) {
      const width = video.clientWidth;
      const height = video.clientHeight;
      if (width && height && video.videoWidth && video.videoHeight) {
        const crop = visibleCameraRect(
          video.videoWidth,
          video.videoHeight,
          width,
          height,
        );
        hands.submit(video, now, undefined, crop);
      }
    }
  };

  async stop() {
    this.dispose();
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.stopFrames?.();
    this.feed.stop();
    this.hands.dispose();
    this.video.remove();
  }
}
