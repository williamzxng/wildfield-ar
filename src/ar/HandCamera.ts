import { CameraFeed } from "../input/camera";
import { visibleCameraRect } from "../input/hand";
import { HandOverlay } from "./handOverlay";
import type { FloorOptions } from "./types";

/** Hand tracking on the live rear-camera video, independent of floor tracking. */
export class HandCamera {
  private readonly video = document.createElement("video");
  private readonly feed: CameraFeed;
  private readonly hands: HandOverlay;
  private closed = false;
  private callback = 0;
  private lastVideoTime = -1;
  private readonly videoFrames =
    typeof this.video.requestVideoFrameCallback === "function";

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
    await this.feed.start();
    if (this.closed) return;
    this.hands.start();
    this.schedule();
  }

  private schedule() {
    if (this.closed) return;
    this.callback = this.videoFrames
      ? this.video.requestVideoFrameCallback(this.frame)
      : requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    if (this.closed) return;
    const { video, hands } = this;
    if (
      video.readyState >= 2 &&
      video.currentTime !== this.lastVideoTime &&
      hands.wantsFrame(now)
    ) {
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
        this.lastVideoTime = video.currentTime;
      }
    }
    this.schedule();
  };

  async stop() {
    this.dispose();
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    if (this.videoFrames) this.video.cancelVideoFrameCallback(this.callback);
    else cancelAnimationFrame(this.callback);
    this.feed.stop();
    this.hands.dispose();
    this.video.remove();
  }
}
