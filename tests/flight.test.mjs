// Sanity checks for the flight model on a perfectly flat, endless field.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FlightModel } from '../src/flight.js';

const flat = { heightAt: () => 0, normalAt: () => [0, 1, 0] };
const env = { terrain: flat, wind: new THREE.Vector3(), waterLevel: -100, gameHoursPerSecond: 1 / 120 };
const DT = 1 / 240;

function run(plane, seconds, ctl, log) {
  const events = [];
  for (let i = 0; i < seconds / DT; i++) {
    plane.step(DT, ctl, env, events);
    if (log && i % 240 === 0) log(i * DT, plane);
  }
  return events;
}

const idle = { pitch: 0, roll: 0, yaw: 0, brake: 0 };

test('sits still on its wheels at idle', () => {
  const p = new FlightModel();
  p.placeOnGround(flat, 0, 0, 0);
  const ev = run(p, 5, idle);
  assert.equal(p.crashed, false);
  assert.ok(p.vel.length() < 0.05, `drifting at ${p.vel.length()}`);
  assert.ok(p.onGround);
  assert.equal(ev.filter((e) => e.type === 'damage').length, 0);
});

test('takes off with full power and a little back pressure', () => {
  const p = new FlightModel();
  p.placeOnGround(flat, 0, 0, 0);
  p.throttle = 1;
  run(p, 8, idle);
  run(p, 3, { ...idle, pitch: 0.5 });
  const ev = run(p, 10, idle);
  const dist = Math.hypot(p.pos.x, p.pos.z);
  assert.equal(p.crashed, false, p.crashReason);
  assert.ok(p.pos.y > 20, `only climbed to ${p.pos.y.toFixed(1)} m after ${dist.toFixed(0)} m`);
  assert.ok(Math.abs(p.bank) < 10, `banked ${p.bank}`);
  assert.equal(ev.filter((e) => e.type === 'damage').length, 0);
});

test('hands-off cruise stays roughly level and straight', () => {
  const p = new FlightModel();
  p.pos.set(0, 500, 0);
  p.vel.set(0, 0, -45);
  p.throttle = 0.65;
  p.alphaTrim = 0.05;
  const h0 = p.heading;
  run(p, 30, idle);
  assert.equal(p.crashed, false);
  assert.ok(Math.abs(p.bank) < 5, `bank ${p.bank}`);
  assert.ok(Math.abs(p.heading - h0) < 10 || Math.abs(p.heading - h0) > 350, `heading drifted to ${p.heading}`);
  assert.ok(p.pos.y > 400 && p.pos.y < 700, `altitude ${p.pos.y}`);
});

test('a banked turn changes heading', () => {
  const p = new FlightModel();
  p.pos.set(0, 500, 0);
  p.vel.set(0, 0, -45);
  p.throttle = 0.7;
  run(p, 1.0, { ...idle, roll: 1 });
  run(p, 10, { ...idle, roll: 0.0, pitch: 0.15 });
  assert.equal(p.crashed, false);
  const h = p.heading;
  assert.ok(h > 20 && h < 340, `heading only ${h}`);
});

test('a gentle landing does no damage, a hard one does', () => {
  for (const [vs, shouldDamage] of [[1.2, false], [6, true]]) {
    const p = new FlightModel();
    p.placeOnGround(flat, 0, 0, 0);
    p.pos.y += 1.5;
    p.vel.set(0, -vs, -25);
    p.airborneTime = 5;
    const ev = run(p, 3, idle);
    const dmg = ev.filter((e) => e.type === 'damage' && e.part === 'gear').length > 0;
    assert.equal(dmg, shouldDamage, `vs ${vs}: ${JSON.stringify(ev)}`);
  }
});

test('holding a turn with assist: bank limited, heading changes, little height lost', () => {
  const p = new FlightModel();
  p.pos.set(0, 500, 0);
  p.vel.set(0, 0, -40);
  p.throttle = 0.7;
  run(p, 5, idle);
  const y0 = p.pos.y;
  run(p, 15, { ...idle, roll: 1 });
  assert.equal(p.crashed, false);
  assert.ok(Math.abs(p.bank) < 55, `bank ${p.bank}`);
  assert.ok(p.pos.y > y0 - 120, `lost ${(y0 - p.pos.y).toFixed(0)} m in the turn`);
  assert.ok(Math.abs(p.telemetry.beta) < 6, `sideslip ${p.telemetry.beta}`);
  run(p, 8, idle);
  assert.ok(Math.abs(p.bank) < 5, `wings did not level: ${p.bank}`);
});

test('engine-out glide is controllable', () => {
  const p = new FlightModel();
  p.pos.set(0, 600, 0);
  p.vel.set(0, 0, -40);
  p.fuel = 0;
  const ev = run(p, 30, idle);
  assert.ok(ev.some((e) => e.type === 'engineOut'));
  assert.equal(p.crashed, false);
  const sink = -p.telemetry.verticalSpeed;
  assert.ok(sink > 0.5 && sink < 6, `sink rate ${sink}`);
});
