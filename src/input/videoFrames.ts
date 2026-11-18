/**
 * Present each fresh camera frame at most once to the consumer. If compositor
 * callbacks stop arriving, watch decoded video progress until they resume.
 */
export function watchCameraFrames(
  video: HTMLVideoElement,
  onFrame: (now: number) => void,
) {
  let active = true;
  let callback: number | undefined;
  let lastCallback = -Infinity;
  let lastFrameCount = -1;
  let lastTime = -1;

  function decodedFrames() {
    const quality = video.getVideoPlaybackQuality?.();
    return quality ? quality.totalVideoFrames - quality.droppedVideoFrames : 0;
  }

  function presented(now: number) {
    if (!active) return;
    lastCallback = now;
    lastFrameCount = decodedFrames();
    lastTime = video.currentTime;
    // The callback itself signals a new frame. A live stream's media clock
    // may repeat even when the camera is delivering distinct pictures.
    onFrame(now);
    if (active) callback = video.requestVideoFrameCallback(presented);
  }

  if (typeof video.requestVideoFrameCallback === "function") {
    lastCallback = performance.now();
    callback = video.requestVideoFrameCallback(presented);
  }
  const monitor = window.setInterval(() => {
    const now = performance.now();
    if (
      !active ||
      document.hidden ||
      video.paused ||
      video.readyState < 2 ||
      now - lastCallback < 450
    )
      return;
    const count = decodedFrames();
    const time = video.currentTime;
    if (count > 0 ? count === lastFrameCount : time === lastTime) return;
    lastFrameCount = count;
    lastTime = time;
    onFrame(now);
  }, 100);

  return () => {
    active = false;
    window.clearInterval(monitor);
    if (callback !== undefined) video.cancelVideoFrameCallback(callback);
  };
}
