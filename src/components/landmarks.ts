type Landmark = { x: number; y: number };
const fingers = [
  [0, 1, 2, 3, 4],
  [0, 5, 6, 7, 8],
  [5, 9, 10, 11, 12],
  [9, 13, 14, 15, 16],
  [13, 17, 18, 19, 20],
  [17, 0],
];

export function drawLandmarks(
  canvas: HTMLCanvasElement,
  points: Landmark[],
  pinch: boolean,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.clearRect(0, 0, w, h);
  if (points.length < 21) return;
  ctx.lineWidth = 2;
  ctx.strokeStyle = pinch ? "#f4d68c" : "#cafa93";
  for (const chain of fingers) {
    ctx.beginPath();
    chain.forEach((i, n) => {
      const p = points[i];
      if (n) ctx.lineTo(p.x * w, p.y * h);
      else ctx.moveTo(p.x * w, p.y * h);
    });
    ctx.stroke();
  }
  ctx.fillStyle = "#fcffed";
  points.forEach((p) => {
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, 3, 0, Math.PI * 2);
    ctx.fill();
  });
}
