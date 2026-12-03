// Debug: turn + approach/flare traces. Usage: node tools/trace-turn-and-landing.mjs
import * as THREE from 'three';
import { FlightModel } from '../src/flight.js';
const flat = { heightAt: () => 0, normalAt: () => [0, 1, 0] };
const env = { terrain: flat, wind: new THREE.Vector3(), waterLevel: -100, gameHoursPerSecond: 1 / 120 };
const ev = [];
const p = new FlightModel();
p.pos.set(0, 500, 0); p.vel.set(0, 0, -40); p.throttle = 0.7;
for (let i = 0; i < 20 * 240; i++) {
  p.step(1 / 240, { pitch: 0, roll: i > 1200 ? 1 : 0, yaw: 0, brake: 0 }, env, ev);
  if (i % 480 === 0) console.log(`turn t=${(i/240).toFixed(0)} y=${p.pos.y.toFixed(0)} bank=${p.bank.toFixed(0)} hdg=${p.heading.toFixed(0)} ias=${p.telemetry.airspeed.toFixed(1)} beta=${p.telemetry.beta.toFixed(1)}`);
}
// Approach: 40 m up, slow, flaps 2, idle-ish, flare when low.
const q = new FlightModel();
q.pos.set(0, 40, 0); q.vel.set(0, -2, -27); q.throttle = 0.15; q.flaps = 2; q.alphaTrim = 0.08;
let touched = false;
for (let i = 0; i < 40 * 240 && !touched; i++) {
  const agl = q.pos.y - 1.3;
  const vsTarget = -0.25 - agl * 0.3;
  const pitch = agl < 8 ? Math.max(-1, Math.min(1, (vsTarget - q.telemetry.verticalSpeed) * 0.6)) : 0;
  if (agl < 6) q.throttle = 0;
  q.step(1 / 240, { pitch, roll: 0, yaw: 0, brake: 0 }, env, ev);
  if (i % 240 === 0) console.log(`appr t=${(i/240).toFixed(0)} agl=${agl.toFixed(1)} ias=${q.telemetry.airspeed.toFixed(1)} vs=${q.telemetry.verticalSpeed.toFixed(2)} aoa=${q.telemetry.alpha.toFixed(1)} pitch=${q.pitch.toFixed(1)}`);
  if (ev.some(e=>e.type==='touchdown')) touched = true;
}
console.log(ev);
for (let i = 0; i < 20 * 240; i++) q.step(1/240, { pitch: 0.3, roll: 0, yaw: 0, brake: i > 480 ? 1 : 0 }, env, ev);
console.log('rollout', (-q.pos.z).toFixed(0), 'm, speed', q.telemetry.groundSpeed.toFixed(1), 'crashed', q.crashReason, ev.slice(1));
