import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { StableFloorTarget } from "../src/ar/StableFloorTarget";

const patch = new Vector3(0.1, -1.4, -1.7);

test("intermittent floor observations produce a stable button and expire after sustained loss", () => {
  const filter = new StableFloorTarget();
  assert.equal(filter.observe(patch, 0), null);
  assert.equal(filter.observe(null, 100), null);
  assert.deepEqual(filter.observe(patch, 200), patch);
  for (const t of [216, 300, 440, 700]) assert.deepEqual(filter.observe(null, t), patch);
  assert.equal(filter.updated, false);
  assert.deepEqual(filter.observe(patch, 715), patch);
  assert.equal(filter.observe(null, 1330), null);
  assert.equal(filter.targetAt(1330), null);
  assert.equal(filter.observe(patch, 1350), null);
});

test("a noisy outlier cannot move the ring but a sustained change of target can", () => {
  const filter = new StableFloorTarget();
  const next = patch.clone().add(new Vector3(0.8, -0.02, 0.3));
  filter.observe(patch, 0);
  filter.observe(patch, 200);
  assert.deepEqual(filter.observe(next, 225), patch);
  assert.deepEqual(filter.observe(patch, 240), patch);
  assert.deepEqual(filter.observe(next, 260), patch);
  assert.deepEqual(filter.observe(next, 450), next);
  filter.reset();
  assert.equal(filter.targetAt(460), null);
  assert.equal(filter.observe(next, 475), null);
});
