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
        model = await loadModel("GPU");
        usingGPU = true;
      } catch {
        model = await loadModel("CPU");
        usingGPU = false;
      }
      self.postMessage({ type: "ready" });
      return;
    }
    const { pixels, time } = data;
    try {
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
        result: { landmarks, worldLandmarks, handedness },
      });
    } finally {
      if ("close" in pixels) pixels.close();
    }
  } catch (error) {
    self.postMessage({ type: "error", reason: String(error) });
  }
};
