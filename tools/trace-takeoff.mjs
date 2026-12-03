// Debug helper: prints a flight trace. Usage: node tools/trace-takeoff.mjs
import * as THREE from 'three';
import { FlightModel } from '../src/flight.js';
const flat = { heightAt: () => 0, normalAt: () => [0, 1, 0] };
const env = { terrain: flat, wind: new THREE.Vector3(), waterLevel: -100, gameHoursPerSecond: 1 / 120 };
const p = new FlightModel();
p.placeOnGround(flat, 0, 0, 0);
p.throttle = 1;
const ev = [];
for (let i = 0; i < 25 * 240; i++) {
  const t = i / 240;
  const pitch = t > 8 && t < 11 ? 0.5 : 0;
  p.step(1 / 240, { pitch, roll: 0, yaw: 0, brake: 0 }, env, ev);
  if (i % 120 === 0) {
    const tm = p.telemetry;
    console.log(`t=${t.toFixed(1)} dist=${(-p.pos.z).toFixed(0)} y=${p.pos.y.toFixed(1)} ias=${tm.airspeed.toFixed(1)} aoa=${tm.alpha.toFixed(1)} pitch=${p.pitch.toFixed(1)} vs=${tm.verticalSpeed.toFixed(1)} gnd=${p.onGround} trim=${(p.alphaTrim*57.3).toFixed(1)}`);
  }
}
console.log(ev);
