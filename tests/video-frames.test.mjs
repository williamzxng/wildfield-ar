import assert from "node:assert/strict";
import test from "node:test";
import { watchCameraFrames } from "../src/input/videoFrames.ts";

test("camera callbacks and the playback counter independently keep moving video available", (t) => {
  let now = 0,
    count = 0,
    callback,
    monitor,
    monitorDelay,
    cancelled = false;
  for (const [key, value] of Object.entries({
    window: {
      setInterval(fn, delay) {
        monitor = fn;
        monitorDelay = delay;
        return 2;
      },
      clearInterval() {
        monitor = undefined;
      },
    },
    document: { hidden: false },
    performance: { now: () => now },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() =>
      previous
        ? Object.defineProperty(globalThis, key, previous)
        : Reflect.deleteProperty(globalThis, key),
    );
  }
  const video = {
    paused: false,
    readyState: 4,
    currentTime: 0,
    getVideoPlaybackQuality: () => ({
      totalVideoFrames: count,
      droppedVideoFrames: 0,
    }),
    requestVideoFrameCallback(fn) {
      callback = fn;
      return 1;
    },
    cancelVideoFrameCallback() {
      cancelled = true;
    },
  };
  const times = [];
  const stop = watchCameraFrames(video, (time) => times.push(time));
  for (now of [30, 60]) {
    count++;
    callback(now);
  }
  // The video clock stayed at zero, but both compositor frames were fresh.
  assert.deepEqual(times, [30, 60]);
  now = 550;
  count++;
  monitor();
  assert.ok(monitorDelay <= 34, "sample fresh fallback frames at camera speed");
  now = 650;
  monitor(); // A frozen decoded frame must not be processed twice.
  now = 685;
  count++;
  callback(now);
  assert.ok(monitorDelay > 100, "use a slower watchdog with healthy callbacks");
  assert.deepEqual(times, [30, 60, 550, 685]);
  stop();
  callback(800);
  assert.equal(times.length, 4);
  assert.equal(monitor, undefined);
  assert.equal(cancelled, true);
});
