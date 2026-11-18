import assert from "node:assert/strict";
import test from "node:test";
import { CameraFeed } from "../src/input/camera.ts";

function installDevices(t, getUserMedia) {
  for (const [target, key, value] of [
    [globalThis, "isSecureContext", true],
    [navigator, "mediaDevices", { getUserMedia }],
  ]) {
    const previous = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, value });
    t.after(() =>
      previous
        ? Object.defineProperty(target, key, previous)
        : Reflect.deleteProperty(target, key),
    );
  }
}

function devices() {
  const track = Object.assign(new EventTarget(), {
    readyState: "live",
    muted: false,
    stopped: false,
    stop() {
      this.stopped = true;
    },
  });
  const stream = Object.assign(new EventTarget(), {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  });
  const video = Object.assign(new EventTarget(), {
    srcObject: null,
    play: async () => {},
    pause() {},
  });
  return { track, stream, video };
}

test("camera starts muted, prefers rear video, and releases the stream when interrupted", async (t) => {
  const { stream, track, video } = devices();
  installDevices(t, async (options) => {
    assert.equal(options.audio, false);
    assert.equal(options.video.facingMode.ideal, "environment");
    return stream;
  });
  const messages = [];
  const feed = new CameraFeed(video, (message) => messages.push(message));
  await feed.start();
  assert.equal(video.srcObject, stream);
  assert.equal(video.playsInline, true);
  assert.equal(video.muted, true);
  track.dispatchEvent(new Event("ended"));
  stream.dispatchEvent(new Event("inactive"));
  assert.equal(messages.length, 1);
  assert.equal(track.stopped, true);
  assert.equal(video.srcObject, null);
});

test("a permission grant after stop releases its tracks without touching a newer feed", async (t) => {
  const older = devices(),
    newer = devices();
  let grant;
  let requests = 0;
  installDevices(t, () =>
    ++requests === 1
      ? new Promise((resolve) => {
          grant = resolve;
        })
      : Promise.resolve(newer.stream),
  );
  const feed = new CameraFeed(older.video, () => {});
  const pending = feed.start();
  feed.stop();
  await feed.start();
  grant(older.stream);
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(older.track.stopped, true);
  assert.equal(newer.track.stopped, false);
  assert.equal(older.video.srcObject, newer.stream);
  feed.stop();
  assert.equal(newer.track.stopped, true);
});

test("permission and secure-origin failures have actionable messages", async (t) => {
  installDevices(t, async () => {
    throw new DOMException("denied", "NotAllowedError");
  });
  const feed = new CameraFeed(devices().video, () => {});
  await assert.rejects(feed.start(), /permission|allow/i);
  Object.defineProperty(globalThis, "isSecureContext", {
    configurable: true,
    value: false,
  });
  await assert.rejects(feed.start(), /HTTPS/);
});
