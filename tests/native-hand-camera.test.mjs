import assert from "node:assert/strict";
import test from "node:test";
import { HandOverlay } from "../src/ar/handOverlay.ts";
import { NativeHandCamera } from "../src/ar/nativeHandCamera.ts";

test("a native camera gap and stalled GPU read recover within the same AR session", async (t) => {
  for (const [key, value] of Object.entries({
    document: { createElement: () => ({}) },
    ImageData: class {
      constructor(width, height) {
        this.width = width;
        this.height = height;
        this.data = new Uint8ClampedArray(width * height * 4);
      }
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() =>
      previous
        ? Object.defineProperty(globalThis, key, previous)
        : Reflect.deleteProperty(globalThis, key),
    );
  }
  const frames = [];
  t.mock.method(HandOverlay.prototype, "start", () => {});
  t.mock.method(HandOverlay.prototype, "wantsFrame", () => true);
  t.mock.method(HandOverlay.prototype, "submit", (image, time) =>
    frames.push([time, image.data[0]]),
  );
  const disposed = t.mock.method(HandOverlay.prototype, "dispose", () => {});
  const session = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  });
  let camera = null;
  let completePending;
  const renderer = {
    xr: { enabled: true, getBinding: () => ({ getCameraImage: () => ({}) }) },
    getRenderTarget: () => null,
    setRenderTarget() {},
    render() {},
    getContext: () => ({ bindBuffer() {} }),
    readRenderTargetPixelsAsync: (_rt, _x, _y, _w, _h, pixels) =>
      new Promise((resolve) => {
        completePending = () => {
          pixels[0] = 17;
          resolve();
        };
      }),
    readRenderTargetPixels: (_rt, _x, _y, _w, _h, pixels) => {
      pixels[0] = 193;
    },
  };
  const statuses = [];
  const sampler = new NativeHandCamera(renderer, session, {}, (state) =>
    statuses.push(state),
  );
  const update = (now) =>
    sampler.update(
      now,
      {
        session,
        getViewerPose: () => ({ views: [{ camera }] }),
      },
      {},
    );
  update(0);
  update(5000);
  assert.equal(disposed.mock.callCount(), 0);
  camera = { width: 36, height: 64 };
  update(5010);
  update(6500);
  assert.deepEqual(frames, []);
  update(8600);
  assert.deepEqual(frames, [[8600, 193]]);
  completePending();
  await new Promise((resolve) => setImmediate(resolve));
  update(8640);
  update(8720);
  assert.deepEqual(frames, [
    [8600, 193],
    [8720, 193],
  ]);
  assert.deepEqual(statuses, []);
  sampler.dispose();
  update(9100);
  assert.equal(disposed.mock.callCount(), 1);
  assert.equal(frames.length, 2);
});
