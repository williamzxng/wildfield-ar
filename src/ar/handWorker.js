// This is a classic worker because the bundled WASM loader uses importScripts.
let vision;
let files;
let options;
let model;
let usingGPU;

async function loadModel(delegate) {
  return vision.HandLandmarker.createFromOptions(files, {
    ...options,
    baseOptions: { ...options.baseOptions, delegate },
    canvas: new OffscreenCanvas(1, 1),
  });
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "start") {
      options = data.options;
      vision = await import(/* @vite-ignore */ data.sdk);
      files = await vision.FilesetResolver.forVisionTasks("/vision");
      try {
        // Keep live inference off the UI thread without competing with the
        // immersive renderer for shader compilation and per-frame GPU work.
        model = await loadModel("CPU");
        usingGPU = false;
      } catch {
        model = await loadModel("GPU");
        usingGPU = true;
      }
      self.postMessage({ type: "ready", delegate: usingGPU ? "GPU" : "CPU" });
      return;
    }
    const { pixels, time } = data;
    try {
      if (data.type === "check") {
        await model.setOptions({ runningMode: "IMAGE" });
        const passed = model.detect(pixels).landmarks[0]?.length === 21;
        await model.setOptions({ runningMode: "VIDEO" });
        self.postMessage({ type: "checked", passed });
        return;
      }
      let result;
      try {
        result = model.detectForVideo(pixels, time);
      } catch (error) {
        if (!usingGPU) throw error;
        usingGPU = false;
        model.close();
        model = await loadModel("CPU");
        result = model.detectForVideo(pixels, time);
      }
      const { landmarks, worldLandmarks, handedness } = result;
      self.postMessage({
        type: "result",
        delegate: usingGPU ? "GPU" : "CPU",
        result: { landmarks, worldLandmarks, handedness },
      });
    } finally {
      if ("close" in pixels) pixels.close();
    }
  } catch (error) {
    self.postMessage({ type: "error", reason: String(error) });
  }
};
