import assert from "node:assert/strict";
import test from "node:test";
import { HandOverlay } from "../src/ar/handOverlay.ts";

test("hand inference snapshots only one camera frame at a time and discards stale results after a camera reset", (t) => {
  let worker,
    removed = false,
    terminated = false;
  const captures = [],
    joints = [],
    states = [];
  const surface = {
    clientWidth: 200,
    clientHeight: 400,
    style: {},
    setAttribute() {},
    remove() {
      removed = true;
    },
    getContext: () => ({
      clearRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      fill() {},
      arc(x, y) {
        joints.push([x, y]);
      },
    }),
  };
  const fakeDocument = Object.assign(new EventTarget(), {
    hidden: false,
    createElement: () => surface,
  });
  const fakeWindow = Object.assign(new EventTarget(), { setTimeout });
  class TestSnapshot {
    getContext() {
      return { drawImage: (...args) => captures.push(args) };
    }
    transferToImageBitmap() {
      return {};
    }
  }
  class TestWorker {
    constructor() {
      worker = this;
    }
    postMessage() {}
    terminate() {
      terminated = true;
    }
    reply(data) {
      this.onmessage({ data });
    }
  }
  for (const [key, value] of Object.entries({
    Worker: TestWorker,
    OffscreenCanvas: TestSnapshot,
    document: fakeDocument,
    window: fakeWindow,
    ImageData: class {},
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() =>
      previous
        ? Object.defineProperty(globalThis, key, previous)
        : Reflect.deleteProperty(globalThis, key),
    );
  }
  const subject = new HandOverlay({ append() {} }, (status) =>
    states.push(status),
  );
  const frame = { width: 1080, height: 1920 };
  const result = {
    type: "result",
    points: Array.from({ length: 21 }, () => ({ x: 0.1, y: 0.3 })),
  };
  subject.start();
  worker.reply({ type: "ready" });
  subject.submit(frame, 100);
  subject.submit(frame, 200);
  assert.deepEqual(captures, [[frame, 0, 0, 360, 640]]);
  subject.clear();
  worker.reply(result);
  assert.equal(joints.length, 0);
  subject.submit(frame, 200, (p) => ({ x: 1 - p.x, y: p.y }));
  worker.reply(result);
  assert.equal(joints.length, 21);
  assert.deepEqual(joints[8], [180, 120]);
  assert.deepEqual(states, ["loading", "searching", "tracked"]);
  assert.equal(subject.wantsFrame(205), false);
  subject.submit(frame, 300);
  subject.dispose();
  worker.reply(result);
  assert.equal(joints.length, 21);
  assert.ok(removed && terminated);
  assert.equal(subject.wantsFrame(500), false);
});
