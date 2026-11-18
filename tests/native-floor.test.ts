import assert from "node:assert/strict";
import test from "node:test";
import { Matrix4 } from "three";
import { NativeFloorAR, NativeFloorPose } from "../src/ar/NativeFloorAR";

const reference = {} as XRReferenceSpace;
const source = {} as XRHitTestSource;
const level = new Matrix4().makeRotationY(0.72).setPosition(0.1, -1.5, -1.4);

function poseFrom(matrix: Matrix4) {
  const [x, y, z] = matrix.elements.slice(12, 15);
  return {
    emulatedPosition: false,
    transform: { matrix: matrix.toArray(), position: { x, y, z } },
  };
}

function fixture() {
  let eye: Matrix4 | null = new Matrix4();
  let ground: Matrix4 | null = level;
  let anchorPose: Matrix4 | null = level;
  let tracked = true;
  let deletes = 0;
  let hitRequests = 0;
  const anchor: XRAnchor = {
    anchorSpace: new EventTarget(),
    delete: () => {
      deletes++;
    },
  };
  let create: (() => Promise<XRAnchor>) | undefined;
  const frame = {
    getViewerPose: () => eye && poseFrom(eye),
    getHitTestResults: () => {
      hitRequests++;
      return ground
        ? [{ getPose: () => poseFrom(ground!), createAnchor: create }]
        : [];
    },
    get trackedAnchors() {
      return new Set(tracked ? [anchor] : []);
    },
    getPose: () => anchorPose && poseFrom(anchorPose),
  } as unknown as XRFrame;
  const placement = new NativeFloorPose();
  const update = (now: number) =>
    placement.update(frame, reference, source, now);
  return {
    placement,
    anchor,
    update,
    setEye: (m: Matrix4 | null) => {
      eye = m;
    },
    setGround: (m: Matrix4 | null) => {
      ground = m;
    },
    setAnchorPose: (m: Matrix4 | null) => {
      anchorPose = m;
    },
    setTracked: (v: boolean) => {
      tracked = v;
    },
    anchorFactory: (factory: () => Promise<XRAnchor>) => {
      create = factory;
    },
    deleted: () => deletes,
    requests: () => hitRequests,
    ready: () => {
      assert.equal(update(0), "scanning");
      assert.equal(update(125), "scanning");
      assert.equal(update(240), "ready");
    },
    tap: () => {
      placement.place();
      assert.equal(update(256), "placed");
    },
  };
}

test("a wall, an overhead plane, a distant hit, and an unstable hit cannot be placed", () => {
  for (const ground of [
    new Matrix4().makeRotationX(Math.PI / 2).setPosition(0, -1, -1),
    new Matrix4().makeTranslation(0, 1, -1),
    new Matrix4().makeTranslation(0, -1, -8),
    null,
  ]) {
    const f = fixture();
    f.setGround(ground);
    for (const t of [0, 120, 240, 360]) {
      f.placement.place();
      assert.equal(f.update(t), "scanning");
    }
  }
  const f = fixture();
  for (const t of [0, 120, 240, 360]) {
    f.setGround(level.clone().setPosition(t / 1000, -1.5, -1.4));
    assert.equal(f.update(t), "scanning");
  }
});

test("tapping through a brief hit gap places the last displayed floor pose", () => {
  const f = fixture();
  f.ready();
  assert.equal(f.update(390), "ready");
  f.setGround(null);
  assert.equal(f.update(405), "ready");
  assert.equal(f.update(510), "ready");
  assert.equal(f.placement.placed, false);
  f.placement.place();
  assert.equal(f.update(550), "placed");
  assert.deepEqual(f.placement.matrix.toArray(), level.toArray());
});

test("prolonged hit loss expires the ring and discards a stale tap", () => {
  const f = fixture();
  f.ready();
  f.setGround(null);
  assert.equal(f.update(650), "ready");
  f.placement.place();
  assert.equal(f.update(900), "scanning");
  assert.equal(f.placement.placed, false);
  f.setGround(level);
  assert.equal(f.update(910), "scanning");
  assert.equal(f.update(1140), "ready");
});

test("brief camera jitter between tap and valid hit cannot move the placed model", async () => {
  const f = fixture();
  f.anchorFactory(async () => f.anchor);
  f.ready();
  const shiftedHit = level.clone().setPosition(0.12, -1.5, -1.4);
  f.placement.place();
  f.setGround(shiftedHit);
  f.setAnchorPose(shiftedHit);
  assert.equal(f.update(260), "placed");
  await Promise.resolve();
  assert.equal(f.update(275), "placed");
  for (let i = 0; i < 16; ++i) {
    assert.ok(Math.abs(f.placement.matrix.elements[i] - level.elements[i]) < 1e-9);
  }
});

test("a placed local transform survives camera translation, new hits, and temporary loss", () => {
  const f = fixture();
  f.ready();
  f.tap();
  const requests = f.requests();
  f.setEye(new Matrix4().makeRotationY(0.6).setPosition(0.7, 0.2, 0.4));
  f.setGround(new Matrix4().makeTranslation(1, -1, -2.5));
  assert.equal(f.update(280), "placed");
  assert.deepEqual(f.placement.matrix.toArray(), level.toArray());
  assert.equal(f.requests(), requests);
  f.setEye(null);
  assert.equal(f.update(300), "lost");
  f.setEye(new Matrix4().makeTranslation(-0.5, 0, 0.1));
  assert.equal(f.update(321), "placed");
  assert.deepEqual(f.placement.matrix.toArray(), level.toArray());
  f.placement.referenceReset();
  assert.equal(f.placement.status, "scanning");
  assert.equal(f.placement.placed, false);
});

test("native anchor restores its entire floor transform on relocalization", async () => {
  const f = fixture();
  f.anchorFactory(async () => f.anchor);
  f.ready();
  f.tap();
  await Promise.resolve();
  f.setTracked(false);
  assert.equal(f.update(280), "lost");
  f.setTracked(true);
  f.setAnchorPose(null);
  assert.equal(f.update(300), "lost");
  const relocalized = new Matrix4()
    .makeRotationY(-1.3)
    .setPosition(0.42, -1.48, -1.33);
  f.setAnchorPose(relocalized);
  assert.equal(f.update(316), "placed");
  assert.deepEqual(f.placement.matrix.toArray(), relocalized.toArray());
  f.placement.referenceReset();
  assert.equal(f.placement.status, "lost");
  assert.equal(f.update(332), "placed");
  f.placement.reset();
  assert.equal(f.deleted(), 1);
  assert.equal(f.placement.placed, false);
});

test("a late anchor after reposition is released and cannot hijack the new placement", async () => {
  const f = fixture();
  let settle!: (a: XRAnchor) => void;
  f.anchorFactory(
    () =>
      new Promise((r) => {
        settle = r;
      }),
  );
  f.ready();
  f.tap();
  f.placement.reset();
  settle(f.anchor);
  await Promise.resolve();
  assert.equal(f.deleted(), 1);
  assert.equal(f.placement.status, "scanning");
});

test("when the optional anchor request fails, the measured local pose still tracks", async () => {
  const f = fixture();
  f.anchorFactory(async () => {
    throw new DOMException("Anchors unavailable", "NotSupportedError");
  });
  f.ready();
  f.tap();
  await Promise.resolve();
  f.setEye(new Matrix4().makeTranslation(1, 0.1, 0));
  f.setGround(null);
  assert.equal(f.update(300), "placed");
  assert.deepEqual(f.placement.matrix.toArray(), level.toArray());
  f.placement.referenceReset();
  assert.equal(f.placement.status, "scanning");
});

test("start requests an immersive session within the gesture and ends a late permission grant", async (t) => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => {
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalNav)
      Object.defineProperty(globalThis, "navigator", originalNav);
    else Reflect.deleteProperty(globalThis, "navigator");
  });
  let resolve!: (s: XRSession) => void;
  let requested = false;
  let ended = false;
  const overlay = {} as HTMLElement;
  const requestSession = (mode: string, init: XRSessionInit) => {
    assert.equal(mode, "immersive-ar");
    assert.deepEqual(init.requiredFeatures, ["local", "hit-test"]);
    assert.equal(init.domOverlay?.root, overlay);
    requested = true;
    return new Promise<XRSession>((r) => {
      resolve = r;
    });
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { isSecureContext: true },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { xr: { requestSession } },
  });
  const engine = new NativeFloorAR({
    host: overlay,
    overlay,
    onStatus: () => {},
    onEnd: () => {},
  });
  const start = engine.start();
  assert.equal(requested, true);
  await engine.stop();
  resolve({
    end: async () => {
      ended = true;
    },
  } as XRSession);
  await assert.rejects(start, { name: "AbortError" });
  assert.equal(ended, true);
});
