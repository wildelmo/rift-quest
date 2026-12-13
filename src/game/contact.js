import * as THREE from 'three';
import { segmentSphere } from '../engine/math.js';

// The swept centre first touches an expanded collider. Keep that fraction so
// effects can land on its surface even if the bolt crossed it in a single step.
export function testHull(s, target) {
  const p = target.pos;
  const t = segmentSphere(s.px, s.py, s.pz, s.x, s.y, s.z, p.x, p.y, p.z, target.radius + s.radius);
  if (t < 0) return null;
  s.entry = t;
  return 'hit';
}

const contact = new THREE.Vector3();

function strike(s, target, t) {
  contact.set(s.px + t * (s.x - s.px), s.py + t * (s.y - s.py), s.pz + t * (s.z - s.pz));
  // A shot can start inside a volume, e.g. after an enemy moves across it.
  contact.sub(target.pos);
  if (contact.lengthSq() < 1e-12) contact.set(s.px - s.x, s.py - s.y, s.pz - s.z);
  if (contact.lengthSq() < 1e-12) contact.set(0, 0, 1);
  contact.setLength(target.radius).add(target.pos);
  if (s.pierce) {
    s.hits.add(target);
  } else {
    s.dead = true;
    // The last rendered head and first rendered impact share a location.
    s.x = contact.x; s.y = contact.y; s.z = contact.z;
  }
  target.damage(s.dmg, contact);
}

export function resolveHullHits(s, targets) {
  let nearest = null, first = Infinity;
  for (const target of targets) {
    if (!target.alive || s.hits?.has(target) || target.testShot(s) !== 'hit') continue;
    if (s.pierce) strike(s, target, s.entry);
    else if (s.entry < first) {
      first = s.entry;
      nearest = target;
    }
  }
  if (nearest) strike(s, nearest, first);
}
