// Camera modes: smooth chase cam, cockpit, and a free orbit (drag to look).

import * as THREE from 'three';

const MODES = ['chase', 'cockpit', 'orbit'];

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'chase';
    this.orbitYaw = 0;
    this.orbitPitch = 0.25;
    this.distance = 16;
    this.look = { yaw: 0, pitch: 0 }; // extra look offset from mouse drag
    this._pos = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._initialised = false;
  }

  cycle() {
    this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length];
    this.look.yaw = 0;
    this.look.pitch = 0;
    this._initialised = false;
    return this.mode;
  }

  update(dt, fm, mouse) {
    const cam = this.camera;
    if (mouse.dragging || mouse.dx || mouse.dy) {
      this.look.yaw -= mouse.dx * 0.005;
      this.look.pitch = Math.max(-1.2, Math.min(1.2, this.look.pitch - mouse.dy * 0.005));
    } else if (this.mode !== 'orbit') {
      // Drift back to centre when you let go.
      this.look.yaw *= Math.max(0, 1 - dt * 1.5);
      this.look.pitch *= Math.max(0, 1 - dt * 1.5);
    }
    this.distance = Math.max(7, Math.min(60, this.distance + mouse.wheel * 2));

    if (this.mode === 'cockpit') {
      cam.near = 0.1;
      const eye = new THREE.Vector3(-0.25, 0.62, -0.75).applyQuaternion(fm.quat).add(fm.pos);
      cam.position.copy(eye);
      cam.quaternion.copy(fm.quat);
      const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.look.pitch - 0.12, this.look.yaw, 0, 'YXZ'));
      cam.quaternion.multiply(look);
      cam.updateProjectionMatrix();
      return;
    }
    cam.near = 0.5;
    cam.updateProjectionMatrix();

    // Chase: sit behind the flight path (heading of velocity), not glued to the nose.
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(fm.quat);
    let yaw;
    if (this.mode === 'orbit') {
      yaw = this.look.yaw;
    } else {
      const v = fm.vel;
      const dir = Math.hypot(v.x, v.z) > 6 ? new THREE.Vector3(v.x, 0, v.z) : new THREE.Vector3(fwd.x, 0, fwd.z);
      yaw = Math.atan2(-dir.x, -dir.z) + this.look.yaw;
    }
    const pitch = (this.mode === 'orbit' ? this.orbitPitch : 0.18) + this.look.pitch;
    const offset = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    ).multiplyScalar(this.distance);
    const wantPos = fm.pos.clone().add(offset);
    const wantTarget = fm.pos.clone().addScaledVector(fwd, 4);
    if (!this._initialised) {
      this._pos.copy(wantPos);
      this._target.copy(wantTarget);
      this._initialised = true;
    }
    const k = 1 - Math.exp(-dt * (this.mode === 'orbit' ? 20 : 4));
    this._pos.lerp(wantPos, k);
    this._target.lerp(wantTarget, 1 - Math.exp(-dt * 12));
    cam.position.copy(this._pos);
    cam.lookAt(this._target);
  }
}
