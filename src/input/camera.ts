function cameraError(cause: unknown): Error {
  const name = cause instanceof Error ? cause.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return new Error(
        "Allow camera access in your browser settings, then try again.",
      );
    case "NotFoundError":
    case "OverconstrainedError":
      return new Error(
        "No usable camera was found. Connect a camera and try again.",
      );
    case "NotReadableError":
    case "AbortError":
      return new Error(
        "The camera could not start. Close other apps using it and try again.",
      );
    default:
      return new Error(
        "The camera preview could not start. Check your camera and try again.",
      );
  }
}

export class CameraFeed {
  private video: HTMLVideoElement;
  private onInterrupted: (message: string) => void;
  private session: AbortController | null = null;
  private stream: MediaStream | null = null;

  constructor(
    video: HTMLVideoElement,
    onInterrupted: (message: string) => void,
  ) {
    this.video = video;
    this.onInterrupted = onInterrupted;
  }

  async start(): Promise<void> {
    this.stop();
    if (!globalThis.isSecureContext) {
      throw new Error(
        "Open this page over HTTPS or on localhost to use the camera.",
      );
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        "This browser does not provide camera access. Try a browser with camera support.",
      );
    }

    this.session = new AbortController();
    const { signal } = this.session;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
      });
      // The permission prompt can resolve after this view has been closed or replaced.
      if (signal.aborted) {
        stream.getTracks().forEach((track) => track.stop());
        signal.throwIfAborted();
      }
      this.stream = stream;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === "ended") {
        throw new DOMException("Camera disconnected", "NotReadableError");
      }

      const interrupt = () => {
        if (signal.aborted) return;
        this.stop();
        this.onInterrupted(
          "Camera interrupted. Reconnect your camera and enable it again.",
        );
      };
      track.addEventListener("ended", interrupt, { signal });
      stream.addEventListener("inactive", interrupt, { signal });
      this.video.addEventListener("error", interrupt, { signal });
      // Some devices mute briefly while changing exposure or returning from background.
      let muteTimeout: ReturnType<typeof setTimeout> | undefined;
      const clearMuteTimeout = () => clearTimeout(muteTimeout);
      const onMute = () => {
        clearMuteTimeout();
        muteTimeout = setTimeout(interrupt, 3000);
      };
      track.addEventListener("mute", onMute, { signal });
      track.addEventListener("unmute", clearMuteTimeout, { signal });
      signal.addEventListener("abort", clearMuteTimeout, { once: true });
      if (track.muted) onMute();

      this.video.playsInline = true;
      this.video.muted = true;
      this.video.srcObject = stream;
      await this.video.play();
      signal.throwIfAborted();
    } catch (cause) {
      signal.throwIfAborted();
      this.stop();
      throw cameraError(cause);
    }
  }

  stop(): void {
    this.session?.abort();
    this.session = null;
    const stream = this.stream;
    this.stream = null;
    if (!stream) return;
    if (this.video.srcObject === stream) {
      this.video.pause();
      this.video.srcObject = null;
    }
    stream.getTracks().forEach((track) => track.stop());
  }
}
