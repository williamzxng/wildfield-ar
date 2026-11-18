import assert from "node:assert/strict";
import test from "node:test";
import { floorMotion } from "../src/input/floor";

test("floor registration follows a textured patch and rejects an ambiguous floor", () => {
  const w = 120,
    h = 160,
    source = new Uint8Array(w * h),
    shifted = new Uint8Array(w * h);
  let seed = 17;
  for (let i = 0; i < source.length; i++) {
    seed = (1664525 * seed + 1013904223) >>> 0;
    source[i] = seed >>> 24;
  }
  for (let y = 2; y < h; y++)
    for (let x = 0; x < w - 3; x++)
      shifted[(y - 2) * w + x + 3] = source[y * w + x];
  const feet = { x: 0.5, y: 0.63 };
  assert.deepEqual(floorMotion(source, shifted, w, h, feet), {
    x: 3 / w,
    y: -2 / h,
  });
  const blank = new Uint8Array(w * h);
  assert.equal(floorMotion(blank, blank, w, h, feet), null);
});
