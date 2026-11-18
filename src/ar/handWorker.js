// A classic worker lets MediaPipe load its version-matched Emscripten script.
// The SDK itself is an ES module, loaded from the same build as the WASM.
let vision;
let files;
let model;
let usingGPU;

async function loadModel(delegate) {
  return vision.HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: "/hand_landmarker.task", delegate },
    canvas: new OffscreenCanvas(1, 1),
    runningMode: "VIDEO",
    numHands: 1,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "start") {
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
    const { bitmap, time } = data;
    try {
      const { landmarks } = model.detectForVideo(bitmap, time);
      self.postMessage({ type: "result", points: landmarks[0] ?? [] });
    } catch (error) {
      if (!usingGPU) throw error;
      usingGPU = false;
      model.close();
      model = await loadModel("CPU");
      self.postMessage({ type: "result", points: [] });
    } finally {
      bitmap.close();
    }
  } catch (error) {
    self.postMessage({ type: "error", reason: String(error) });
  }
};
