// The co-pilot. A husky from BadZoo (assets/dog.glb: rigged, animated, 1240 triangles).
//
// Job description:
//   - Sits in the right seat.
//   - Howls at butter landings, flinches at hard ones.
//   - Hops out when the plane is parked and sniffs around.
//   - Runs back and jumps in when you open the throttle. The plane waits for him.
//   - Sleeps by the campfire.
//   - Occupies valuable cargo space while contributing nothing. Employee of the month.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const DOG_WEIGHT = 25; // kg, non-negotiable
const SCALE = 0.78;
const SEAT = new THREE.Vector3(0.27, -0.6, -0.5); // plane body coords, right seat
const DOOR = new THREE.Vector3(1.9, 0, -0.3); // where he hops out (right side)

export class Dog {
  constructor(scene, planeRoot) {
    this.scene = scene;
    this.planeRoot = planeRoot;
    this.name = 'Rivet';
    this.ready = false;
    this.mode = 'seat'; // seat | hopOut | roam | return | hopIn | camp
    this.parkedTime = 0;
    this.idleTimer = 0;
    this.target = new THREE.Vector3();
    this._from = new THREE.Vector3();
    this._to = new THREE.Vector3();
    this._t = 0;
    this.onBark = null; // callback for the sound
  }

  get aboard() {
    return !this.ready || this.mode === 'seat';
  }

  async load(url) {
    const gltf = await new GLTFLoader().loadAsync(url);
    this.root = gltf.scene;
    this.root.scale.setScalar(SCALE);
    this.root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.frustumCulled = false; // skinned mesh bounds don't follow the animation
      }
    });
    this.mixer = new THREE.AnimationMixer(this.root);
    this.actions = {};
    this.speeds = {};
    const json = gltf.parser.json;
    gltf.animations.forEach((clip, i) => {
      this.actions[clip.name] = this.mixer.clipAction(clip);
      this.speeds[clip.name] = (json.animations?.[i]?.extras?.speed ?? 0) * SCALE;
    });
    this.mixer.addEventListener('finished', (e) => {
      if (e.action === this.current && this._onDone) {
        const cb = this._onDone;
        this._onDone = null;
        cb();
      }
    });
    this._sit();
    this.ready = true;
  }

  // --- Animation helpers ----------------------------------------------------

  play(name, { once = false, fade = 0.25, onDone = null } = {}) {
    const next = this.actions[name];
    if (!next) return;
    if (next === this.current && !once) return;
    next.reset();
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    next.enabled = true;
    if (this.current) next.crossFadeFrom(this.current, fade, false);
    next.play();
    this.current = next;
    this._onDone = onDone;
  }

  duration(name) {
    return this.actions[name]?.getClip().duration ?? 1;
  }

  _sit() {
    this.planeRoot.add(this.root);
    this.root.position.copy(SEAT);
    this.root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI); // dog faces +Z, plane nose is -Z
    this.mode = 'seat';
    this.play('Sit');
  }

  _worldPoint(local, terrain, out) {
    out.copy(local).applyMatrix4(this.planeRoot.matrixWorld);
    out.y = terrain.heightAt(out.x, out.z);
    return out;
  }

  _faceTowards(p) {
    const dx = p.x - this.root.position.x;
    const dz = p.z - this.root.position.z;
    if (dx * dx + dz * dz < 1e-4) return;
    const want = Math.atan2(dx, dz); // dog forward is +Z
    const cur = this.root.rotation.y;
    let d = want - cur;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.root.rotation.y = cur + d * 0.15;
  }

  // --- Reactions --------------------------------------------------------------

  /** kind: 'butter' | 'hard' | 'greet' */
  react(kind) {
    if (!this.ready) return;
    if (kind === 'butter') {
      this.play('Roar', { once: true, onDone: () => this.mode === 'seat' && this.play('Sit') });
      this.onBark?.(2);
    } else if (kind === 'hard') {
      this.play('Hit', { once: true, onDone: () => this.mode === 'seat' && this.play('Sit') });
    } else if (kind === 'greet') {
      const back = () => (this.mode === 'seat' ? this.play('Sit') : this.play('Idle'));
      this.play('Jump', { once: true, onDone: back });
      this.onBark?.(3);
    }
  }

  // --- Camping ------------------------------------------------------------------

  startCamp(firePos, terrain) {
    if (!this.ready) return;
    this.scene.attach(this.root);
    this.root.rotation.set(0, Math.random() * Math.PI * 2, 0);
    this.root.position.set(firePos.x + 1.6, 0, firePos.z + 0.8);
    this.root.position.y = terrain.heightAt(this.root.position.x, this.root.position.z);
    this.mode = 'camp';
    this.play('Sleep', { fade: 0.6 });
  }

  endCamp() {
    if (!this.ready) return;
    this.mode = 'roam';
    this.idleTimer = 0;
    this.react('greet'); // GOOD MORNING
  }

  // --- Brain ------------------------------------------------------------------

  /**
   * @param ctx { fm, terrain, wantsToGo: bool (throttle up), parked: bool }
   */
  update(dt, ctx) {
    if (!this.ready) return;
    this.mixer.update(dt);
    const { terrain } = ctx;
    const pos = this.root.position;

    // Safety net: if the plane somehow got away (crash, tow, debug), he's
    // magically back in his seat. Dogs are like that.
    if ((ctx.fm.crashed || !ctx.fm.onGround) && this.mode !== 'seat' && this.mode !== 'camp') {
      this._sit();
      return;
    }

    switch (this.mode) {
      case 'seat':
        this.parkedTime = ctx.parked ? this.parkedTime + dt : 0;
        if (this.parkedTime > 2.5 && !ctx.wantsToGo) this._hopOut(terrain);
        break;

      case 'hopOut':
      case 'hopIn': {
        this._t += dt / this._jumpTime;
        const t = Math.min(1, this._t);
        pos.lerpVectors(this._from, this._to, t);
        pos.y += Math.sin(t * Math.PI) * 0.9;
        if (this.mode === 'hopIn') this._worldPoint(SEAT, terrain, this._to).y = this._seatWorldY();
        if (t >= 1) {
          if (this.mode === 'hopIn') this._sit();
          else {
            this.mode = 'roam';
            this.idleTimer = 0.5;
            this.play('Idle');
          }
        }
        break;
      }

      case 'roam': {
        if (ctx.wantsToGo || !ctx.parked) {
          this.mode = 'return';
          break;
        }
        if (this.idleTimer > 0) {
          this.idleTimer -= dt;
          if (this.idleTimer <= 0) this._pickSpot(terrain);
          break;
        }
        this._moveTowards(this.target, 'Walk', dt, terrain, 0.4, () => {
          // Arrived: sniff, sit or just stand there being a good boy.
          const r = Math.random();
          this.play(r < 0.4 ? 'Eat' : r < 0.7 ? 'Sit' : 'Idle');
          this.idleTimer = 2 + Math.random() * 4;
        });
        break;
      }

      case 'return': {
        const door = this._worldPoint(DOOR, terrain, this._to);
        const far = pos.distanceTo(door) > 12;
        this._moveTowards(door.clone(), far ? 'Gallop' : 'Trot', dt, terrain, 0.5, () => this._hopIn(terrain));
        break;
      }

      case 'camp':
        break;
    }
  }

  _seatWorldY() {
    return SEAT.clone().applyMatrix4(this.planeRoot.matrixWorld).y;
  }

  _hopOut(terrain) {
    this.planeRoot.updateMatrixWorld();
    this.scene.attach(this.root);
    this._from.copy(this.root.position);
    this._worldPoint(DOOR, terrain, this._to);
    this.root.rotation.set(0, this.root.rotation.y, 0);
    this._jumpTime = Math.max(0.6, this.duration('Jump') * 0.8);
    this._t = 0;
    this.mode = 'hopOut';
    this.play('Jump', { once: true });
  }

  _hopIn(terrain) {
    this._from.copy(this.root.position);
    this._worldPoint(SEAT, terrain, this._to).y = this._seatWorldY();
    this._jumpTime = Math.max(0.6, this.duration('Jump') * 0.8);
    this._t = 0;
    this.mode = 'hopIn';
    this.play('Jump', { once: true });
  }

  _pickSpot(terrain) {
    // Somewhere on the door side of the plane (so he doesn't walk through
    // the landing gear), clear of the propeller.
    const a = (Math.random() - 0.5) * Math.PI * 0.9;
    const r = 4 + Math.random() * 7;
    const local = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r + 1);
    this._worldPoint(local, terrain, this.target);
  }

  _moveTowards(target, gait, dt, terrain, arriveDist, onArrive) {
    const pos = this.root.position;
    const dx = target.x - pos.x;
    const dz = target.z - pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < arriveDist) {
      onArrive();
      return;
    }
    this.play(gait);
    const step = Math.min(dist, (this.speeds[gait] || 1) * dt);
    pos.x += (dx / dist) * step;
    pos.z += (dz / dist) * step;
    pos.y = terrain.heightAt(pos.x, pos.z);
    this._faceTowards(target);
  }
}
