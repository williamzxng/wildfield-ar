type Point = { x: number; y: number };

/** Estimate local image translation around the feet. A consensus of textured
 * patches rejects occlusions and leaves an untextured floor stationary. */
export function floorMotion(
  previous: Uint8Array,
  current: Uint8Array,
  width: number,
  height: number,
  anchor: Point,
): Point | null {
  const matches: Point[] = [];
  const search = 9,
    margin = search + 3;
  for (const v of [-0.06, 0.015, 0.09]) {
    for (const u of [-0.15, -0.075, 0, 0.075, 0.15]) {
      const x = Math.round((anchor.x + u) * width);
      const y = Math.round((anchor.y + v) * height);
      if (
        x < margin ||
        x >= width - margin ||
        y < margin ||
        y >= height - margin
      )
        continue;
      let sum = 0,
        squares = 0;
      const patch = [];
      for (let row = -2; row <= 2; row++)
        for (let col = -2; col <= 2; col++) {
          const index = (row + y) * width + x + col;
          patch.push(index);
          sum += previous[index];
          squares += previous[index] ** 2;
        }
      if (squares / 25 - (sum / 25) ** 2 < 65) continue;
      let best = Infinity,
        second = Infinity,
        winner: Point = { x: 0, y: 0 };
      for (let dy = -search; dy <= search; dy++)
        for (let dx = -search; dx <= search; dx++) {
          const shift = dy * width + dx;
          let cost = 0;
          for (const i of patch) {
            cost += Math.abs(previous[i] - current[i + shift]);
            if (cost >= second) break;
          }
          if (cost < best) {
            second = best;
            best = cost;
            winner = { x: dx, y: dy };
          } else if (cost < second) second = cost;
        }
      if (best / 25 < 20 && second - best > Math.max(9, best * 0.1))
        matches.push(winner);
    }
  }
  if (matches.length < 4) return null;
  const median = (values: number[]) =>
    values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const dx = median(matches.map((p) => p.x)),
    dy = median(matches.map((p) => p.y));
  const agrees = matches.filter((p) => Math.hypot(p.x - dx, p.y - dy) <= 1.6);
  if (agrees.length < Math.max(4, matches.length * 0.6)) return null;
  return { x: dx / width, y: dy / height };
}

export function followFloor(
  video: HTMLVideoElement,
  surface: HTMLElement,
  feet: () => Point,
  move: (x: number, y: number) => void,
): () => void {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return () => {};
  let previous: Uint8Array | undefined,
    origin: Point = feet(),
    lastTime = -1;
  const timer = window.setInterval(() => {
    if (document.hidden || video.readyState < 2 || !video.videoWidth) {
      previous = undefined;
      return;
    }
    if (lastTime === video.currentTime) return;
    lastTime = video.currentTime;
    const box = surface.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const ratio = box.width / box.height;
    const width = Math.min(176, Math.round(176 * ratio)),
      height = Math.min(176, Math.round(176 / ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      previous = undefined;
    }
    const sw = Math.min(video.videoWidth, video.videoHeight * ratio),
      sh = sw / ratio;
    ctx.drawImage(
      video,
      (video.videoWidth - sw) / 2,
      (video.videoHeight - sh) / 2,
      sw,
      sh,
      0,
      0,
      width,
      height,
    );
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const frame = new Uint8Array(width * height);
    for (let i = 0; i < frame.length; i++)
      frame[i] = (rgba[i * 4] + 2 * rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 4;
    if (previous) {
      const motion = floorMotion(previous, frame, width, height, origin);
      if (motion) {
        if (!motion.x && !motion.y) return;
        origin = { x: origin.x + motion.x, y: origin.y + motion.y };
        move(origin.x, origin.y);
      } else origin = feet();
    } else origin = feet();
    previous = frame;
  }, 100);
  return () => clearInterval(timer);
}
