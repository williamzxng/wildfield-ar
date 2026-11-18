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
  let monitor: number | undefined;
  let polling = false;

  function setPolling(enabled: boolean) {
    if (monitor !== undefined && polling === enabled) return;
    polling = enabled;
    window.clearInterval(monitor);
    monitor = window.setInterval(checkProgress, enabled ? 1000 / 30 : 200);
  }

  function decodedFrames() {
    const quality = video.getVideoPlaybackQuality?.();
    return quality ? quality.totalVideoFrames - quality.droppedVideoFrames : 0;
  }

  function presented(now: number) {
    if (!active) return;
    lastCallback = now;
    setPolling(false);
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
    setPolling(false);
  } else {
    setPolling(true);
  }
  function checkProgress() {
    const now = performance.now();
    if (
      !active ||
      document.hidden ||
      video.paused ||
      video.readyState < 2 ||
      now - lastCallback < 450
    )
      return;
    setPolling(true);
    const count = decodedFrames();
    const time = video.currentTime;
    if (count > 0 ? count === lastFrameCount : time === lastTime) return;
    lastFrameCount = count;
    lastTime = time;
    onFrame(now);
  }

  return () => {
    active = false;
    window.clearInterval(monitor);
    if (callback !== undefined) video.cancelVideoFrameCallback(callback);
  };
}
