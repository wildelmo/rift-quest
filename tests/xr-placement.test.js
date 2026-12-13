import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Euler, Group, Matrix4, Quaternion, Scene, Vector3 } from 'three';
import { Room } from '../src/game/room.js';
import { XRInput } from '../src/input/input.js';

const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-6, `${value} != ${expected}`);

test('placement waits for tracked poses after launch, reset and a late tracking jump', () => {
  const input = new XRInput({ xr: {
    getSession: () => ({ inputSources: [] }), getReferenceSpace: () => ({}),
  } });
  const sample = (x, y, emulatedPosition = false) => input.poll({
    getViewerPose: () => x == null ? null : {
      transform: { position: new Vector3(x, y, 0), orientation: new Quaternion() }, emulatedPosition,
    },
  });
  assert.equal(sample(null).head, null);
  assert.equal(sample(0, 1.6, true).head, null);
  assert.ok(!sample(0, 0).placeRoom);
  assert.ok(!sample(3, 1.6).placeRoom);
  assert.ok(sample(3.01, 1.61).placeRoom);
  assert.ok(!sample(3.1, 1.62).placeRoom); // leaning should never drag the arena along
  input.requestPlacement();
  assert.ok(!sample(3.1, 1.62).placeRoom);
  assert.ok(!sample(3.1, 1.62, true).placeRoom);
  assert.ok(!sample(3.1, 1.62).placeRoom);
  assert.ok(sample(3.1, 1.62).placeRoom);
  assert.equal(sample(null).head, null);
  assert.ok(!sample(0, 3.2).placeRoom);
  assert.ok(input.placementPending);
  assert.ok(!sample(0, 1.2).placeRoom);
  assert.ok(sample(0, 1.2).placeRoom);
});

function vrTracking(bounded) {
  const ref = {}, floorSpace = bounded ? {} : null;
  const input = new XRInput({ xr: {
    getSession: () => ({ inputSources: [] }), getReferenceSpace: () => ref,
  } });
  input.reset({ vr: true, floorSpace });
  const pose = y => ({ transform: { position: new Vector3(0, y, 0), orientation: new Quaternion() } });
  const sample = (y, floorY = 0) => input.poll({
    getViewerPose: () => y == null ? null : pose(y),
    getPose: (space, relativeTo) => {
      assert.ok(bounded);
      assert.equal(space, floorSpace);
      assert.equal(relativeTo, ref);
      return floorY == null ? null : pose(floorY);
    },
  });
  const settle = (y, floorY) => {
    assert.ok(!sample(y, floorY).placeRoom);
    const frame = sample(y, floorY);
    assert.ok(frame.placeRoom);
    near(frame.head.position.y, y);
    return frame.floorY;
  };
  return { input, sample, settle };
}

test('the headset room-scale floor wins over the local origin and follows its resets', () => {
  const { input, sample, settle } = vrTracking(true);
  near(settle(1.78, 0.6), 0.6);
  // Stand up and sit down under continuous tracking. The floor stays put.
  for (const y of [1.88, 1.98, 2.08, 2.18, 2.28, 2.18, 2.08, 1.98]) {
    assert.ok(!sample(y, 0.6).placeRoom);
    near(input.floorY, 0.6);
  }
  input.requestPlacement();
  near(settle(1.28, -0.1), -0.1);
  input.requestPlacement();
  near(settle(1.28, null), -0.1);
  // A real floor recalibration can change the floor without moving the head.
  input.requestPlacement();
  near(settle(1.28, 0.1), 0.1);
});

test('a three-foot reset preserves the pre-reset floor even if the new height looks plausible', () => {
  for (const height of [1.2, 1.72]) {
    const { input, sample, settle } = vrTracking(false);
    near(settle(height), 0);
    for (const shift of [0.9144, 0.9144, 1.8288, -0.9144, 0]) {
      input.requestPlacement();
      assert.ok(!sample(height + shift).placeRoom);
      assert.equal(sample(null).head, null);
      input.requestPlacement();
      near(settle(height + shift), shift);
    }
    // The event and initial samples can precede the actual tracking jump.
    input.requestPlacement();
    near(settle(height), 0);
    near(settle(height + 0.9144), 0.9144);
    // Several intermediate samples must not overwrite the pre-reset height.
    input.requestPlacement();
    for (const delta of [0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1]) {
      assert.ok(!sample(height + delta).placeRoom);
    }
    near(settle(height), 0);
    input.reset({ vr: true });
    near(settle(1.6), 0);
  }
});

test('VR placements stay level and absolute across repeated tilted, offset resets', () => {
  const room = new Room(new Scene());
  const bay = new Group();
  const table = {
    matrix: new Matrix4().makeTranslation(0.9, 0.48, -1),
    poly: [[-0.5, -0.3], [0.5, -0.3], [0.5, 0.3], [-0.5, 0.3]],
    orientation: 'horizontal', label: 'table',
  };
  room.setPlanes([table], bay);
  for (const [y, floor] of [[1.75, 0], [3.5, 1.75], [3.5, 1.75], [2.1144, 0.9144], [1.08, 0], [1.6, 0]]) {
    const eyeHeight = y - floor;
    const eye = new Vector3(4 * y, y, -2 * y);
    const q = new Quaternion().setFromEuler(new Euler(0.5, y, 0.3, 'YXZ'));
    room.placeFromHead(eye, q, floor);
    near(bay.worldToLocal(eye.clone()).distanceTo(new Vector3(0, eyeHeight, 0)), 0);
    near(new Vector3(0, 1, 0).applyQuaternion(bay.quaternion).y, 1);
    near(room.arena.worldToLocal(eye.clone()).distanceTo(new Vector3(0, 0.27, 0.4)), 0);
    near(room.floorY, 0.27 - eyeHeight);
    near(room.surfaces[0].y, room.floorY + 0.48);
    assert.ok(room.surfaces[0].contains(0.9, -0.6));
  }
});

test('mixed reality drops the virtual offset and forgets a lost floor plane', () => {
  const room = new Room(new Scene());
  const bay = new Group();
  room.setPlanes([], bay);
  room.placeFromHead(new Vector3(3, 3, 0), new Quaternion());
  const floor = { matrix: new Matrix4().makeTranslation(0, 0.1, 0), label: 'floor', orientation: 'horizontal' };
  room.setPlanes([floor]);
  room.placeFromHead(new Vector3(0, 1.5, 0), new Quaternion());
  near(room.floorY, -1.13);
  room.setPlanes([]);
  near(room.floorY, -1.23);
  assert.equal(room.virtualRoom, null);
  assert.equal(bay.position.x, 3);
});
