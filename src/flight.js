// Flight model for a small taildragger bush plane.
//
// Design goal: "between sim and arcade".
//   - Real-ish forces: lift, drag, thrust, weight, stalls, wind, payload mass.
//   - Friendly rotation: the stick commands a rotation RATE, and an optional
//     assist auto-trims pitch and gently levels the wings when you let go.
//   - Landing gear is three springy contact points with tyre friction, so the
//     plane rolls, bounces, ground-loops and noses over for honest reasons.
//
// Coordinates:
//   World: +Y up, north = -Z, east = +X.
//   Body:  +X right wing, +Y up, -Z nose (forward).
//   Angular velocity `omega` is in BODY axes:
//     +omega.x = nose up, -omega.z = roll right, -omega.y = yaw right.

import * as THREE from 'three';

const RHO = 1.225; // air density, kg/m^3
const G = 9.81;
const DEG = Math.PI / 180;

export const SPEC = {
  emptyMass: 560, // kg
  pilotMass: 80,
  maxFuel: 150, // litres
  fuelDensity: 0.72, // kg per litre
  mtow: 1150, // max take-off weight, kg (you CAN exceed it... it just hurts)
  inertia: new THREE.Vector3(1500, 2200, 1100), // pitch, yaw, roll (kg m^2)

  wingArea: 16.5,
  sideArea: 6,
  cl0: 0.25,
  clAlpha: 5.0, // per radian
  stallAlpha: 15 * DEG,
  cd0: 0.032,
  inducedK: 0.055,
  flapLift: [0, 0.35, 0.7], // extra CL per flap notch
  flapDrag: [0, 0.012, 0.035],

  maxThrust: 3300, // N, static
  propTopSpeed: 95, // m/s where the prop stops pulling
  fuelBurnLph: 38, // litres per GAME hour at full throttle
  vne: 72, // never-exceed speed, m/s

  // Landing gear contact points (body coords, at the bottom of the tyre).
  gear: [
    { name: 'left main', pos: new THREE.Vector3(-1.1, -1.35, -0.6), k: 60000, c: 6000, brakes: true },
    { name: 'right main', pos: new THREE.Vector3(1.1, -1.35, -0.6), k: 60000, c: 6000, brakes: true },
    { name: 'tailwheel', pos: new THREE.Vector3(0, -0.55, 4.6), k: 20000, c: 2200, steer: true },
  ],

  // Bits that should never touch the ground. They still collide (so you
  // scrape instead of falling through the world) but they cost you.
  strikePoints: [
    { name: 'propeller', pos: new THREE.Vector3(0, -1.05, -2.3), part: 'engine' },
    { name: 'nose', pos: new THREE.Vector3(0, -0.7, -1.9), part: 'engine' },
    { name: 'left wingtip', pos: new THREE.Vector3(-5.4, 0.85, 0), part: 'airframe' },
    { name: 'right wingtip', pos: new THREE.Vector3(5.4, 0.85, 0), part: 'airframe' },
    { name: 'belly', pos: new THREE.Vector3(0, -0.85, 1.4), part: 'airframe' },
    { name: 'tail', pos: new THREE.Vector3(0, 0.2, 5.3), part: 'airframe' },
    { name: 'cabin roof', pos: new THREE.Vector3(0, 1.1, -0.2), part: 'airframe', fatal: true },
  ],
};

/** Lift coefficient vs angle of attack, with a soft stall and flat-plate beyond. */
export function liftCoefficient(alpha, flapLift) {
  const base = SPEC.cl0 + flapLift;
  const as = SPEC.stallAlpha;
  let cl;
  if (alpha > as) {
    const peak = base + SPEC.clAlpha * as;
    cl = Math.max(peak * 0.55, peak - (alpha - as) * 3.0);
  } else if (alpha < -as) {
    const peak = base - SPEC.clAlpha * as;
    cl = Math.min(peak * 0.55, peak - (alpha + as) * 3.0);
  } else {
    cl = base + SPEC.clAlpha * alpha;
  }
  // Way past stall the wing is just a flat plate.
  const plate = 1.0 * Math.sin(2 * alpha);
  const t = Math.min(1, Math.max(0, (Math.abs(alpha) - 35 * DEG) / (20 * DEG)));
  return cl * (1 - t) + plate * t;
}

// Scratch objects so the hot loop does not allocate.
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _f = new THREE.Vector3();
const _t = new THREE.Vector3();
const _r = new THREE.Vector3();
const _n = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _vAir = new THREE.Vector3();
const _qInv = new THREE.Quaternion();
const _dq = new THREE.Quaternion();

export class FlightModel {
  constructor() {
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.omega = new THREE.Vector3();

    this.fuel = SPEC.maxFuel * 0.6;
    this.payload = 0; // kg of cargo + passengers
    this.health = { engine: 100, gear: 100, airframe: 100 };

    this.throttle = 0;
    this.flaps = 0;
    this.assist = true;
    this.alphaTrim = 3 * DEG;
    this.engineRunning = true;
    this.coughTimer = 0;
    this.crashed = false;
    this.crashReason = '';

    this.gearState = SPEC.gear.map(() => ({ touching: false, compression: 0 }));
    this.strikeState = SPEC.strikePoints.map(() => ({ touching: false }));
    this.airborneTime = 0;
    this.onGround = true;
    this.overspeedWarned = false;

    // Read-only numbers for the HUD / audio.
    this.telemetry = {
      airspeed: 0, groundSpeed: 0, alpha: 0, beta: 0, verticalSpeed: 0,
      stallWarning: false, thrust: 0, rpm: 0, gForce: 1, onGround: true,
    };

    // Smoothed control surface deflections (-1..1), for visuals too.
    this.surfaces = { pitch: 0, roll: 0, yaw: 0 };
  }

  get mass() {
    return SPEC.emptyMass + SPEC.pilotMass + this.fuel * SPEC.fuelDensity + this.payload;
  }

  /** Heading in degrees (0 = north, 90 = east). */
  get heading() {
    _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    let h = Math.atan2(_fwd.x, -_fwd.z) / DEG;
    if (h < 0) h += 360;
    return h;
  }

  /** Bank angle in degrees, positive = right wing down. */
  get bank() {
    _right.set(1, 0, 0).applyQuaternion(this.quat);
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    return Math.atan2(-_right.y, _up.y) / DEG;
  }

  /** Pitch attitude in degrees, positive = nose up. */
  get pitch() {
    _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    return Math.asin(Math.max(-1, Math.min(1, _fwd.y))) / DEG;
  }

  /** Sit the plane on its three wheels at (x, z), facing `headingDeg`. */
  placeOnGround(terrain, x, z, headingDeg) {
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -headingDeg * DEG);
    // Three-point attitude: line through mains and tailwheel is level.
    const m = SPEC.gear[0].pos;
    const t = SPEC.gear[2].pos;
    const tailDown = Math.atan2(t.y - m.y, t.z - m.z);
    const pitchQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), tailDown);
    this.quat.copy(yaw).multiply(pitchQ);
    let lowest = Infinity;
    for (const g of SPEC.gear) {
      _v.copy(g.pos).applyQuaternion(this.quat);
      lowest = Math.min(lowest, _v.y);
    }
    this.pos.set(x, terrain.heightAt(x, z) - lowest - 0.05, z);
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.crashed = false;
    this.crashReason = '';
    this.throttle = 0;
    this.airborneTime = 0;
    this.gearState.forEach((s) => (s.touching = true));
    this.strikeState.forEach((s) => (s.touching = false));
  }

  /**
   * Advance the simulation.
   * @param {number} dt seconds (call with small fixed steps, e.g. 1/240)
   * @param {object} ctl {pitch, roll, yaw: -1..1, brake: 0..1}
   * @param {object} env {terrain, wind: Vector3, waterLevel, gameHoursPerSecond, treeHit(pos) -> bool}
   * @param {Array} events output list; things like touchdowns and damage get pushed here.
   */
  step(dt, ctl, env, events) {
    if (this.crashed) return;
    const spec = SPEC;
    const mass = this.mass;

    // --- Controls: surfaces move smoothly towards the input ---------------
    const s = this.surfaces;
    const rate = 6 * dt;
    s.pitch += Math.max(-rate, Math.min(rate, ctl.pitch - s.pitch));
    s.roll += Math.max(-rate, Math.min(rate, ctl.roll - s.roll));
    s.yaw += Math.max(-rate, Math.min(rate, ctl.yaw - s.yaw));

    // --- Body axes in world space ---------------------------------------
    _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    _right.set(1, 0, 0).applyQuaternion(this.quat);
    _qInv.copy(this.quat).invert();

    // --- Air-relative velocity -------------------------------------------
    _vAir.copy(this.vel).sub(env.wind);
    const V = _vAir.length();
    _v.copy(_vAir).applyQuaternion(_qInv); // body frame
    const u = -_v.z; // forward airspeed
    const alpha = Math.atan2(-_v.y, Math.abs(u) + 0.01);
    const beta = Math.atan2(_v.x, Math.hypot(u, _v.y) + 0.01);
    const q = 0.5 * RHO * V * V;

    const force = _f.set(0, -mass * G, 0);
    const torque = _t.set(0, 0, 0); // body frame

    // --- Aerodynamic forces ----------------------------------------------
    const airframePenalty = 1 + (1 - this.health.airframe / 100) * 0.6;
    // Ground effect: within about a wingspan of the ground the wing gets a
    // cushion of extra lift and less drag. This is what makes buttery
    // landings (and floating halfway down the strip) possible.
    const agl = this.pos.y - env.terrain.heightAt(this.pos.x, this.pos.z) - 1.3;
    const ge = Math.max(0, 1 - agl / 11) ** 2;
    if (V > 0.5) {
      const cl = liftCoefficient(alpha, spec.flapLift[this.flaps]) * (u < 0 ? 0.2 : 1) * (1 + 0.2 * ge);
      const cd = (spec.cd0 + spec.flapDrag[this.flaps]) * airframePenalty + spec.inducedK * cl * cl * (1 - 0.5 * ge)
        + Math.abs(Math.sin(alpha)) * 0.9; // body drag when slewing through the air
      _v2.copy(_vAir).multiplyScalar(1 / V); // airflow direction
      _n.crossVectors(_right, _v2).normalize(); // lift direction
      force.addScaledVector(_n, q * spec.wingArea * cl);
      force.addScaledVector(_v2, -q * spec.wingArea * cd);
      force.addScaledVector(_right, -q * spec.sideArea * beta);
    }

    // --- Engine ----------------------------------------------------------
    const hours = dt * env.gameHoursPerSecond;
    if (this.engineRunning && (this.fuel <= 0 || this.health.engine <= 0)) {
      this.engineRunning = false;
      events.push({ type: 'engineOut', reason: this.fuel <= 0 ? 'Out of fuel' : 'Engine seized' });
    }
    let thrust = 0;
    if (this.engineRunning) {
      const eh = this.health.engine / 100;
      let power = 0.6 + 0.4 * eh;
      // A tired engine coughs.
      if (this.coughTimer > 0) {
        this.coughTimer -= dt;
        power *= 0.25;
      } else if (eh < 0.45 && Math.random() < dt * (0.45 - eh) * 0.8) {
        this.coughTimer = 0.4 + Math.random() * 0.5;
        events.push({ type: 'cough' });
      }
      thrust = this.throttle * spec.maxThrust * power * Math.max(0.2, 1 - Math.max(0, u) / spec.propTopSpeed);
      force.addScaledVector(_fwd, thrust);
      this.fuel = Math.max(0, this.fuel - (0.12 + 0.88 * this.throttle) * spec.fuelBurnLph * hours);
      this.health.engine = Math.max(0, this.health.engine - (0.3 + this.throttle) * 0.6 * hours);
    }

    // --- Rotation: friendly rate control + weathervane stability ----------
    const qFwd = 0.5 * RHO * Math.max(0, u) * Math.abs(u);
    const propWash = this.engineRunning ? this.throttle * 0.35 : 0;
    const authority = Math.min(1.4, qFwd / 550 + propWash); // control power
    const stability = Math.min(1.4, qFwd / 550); // weathervane needs real airflow

    // Auto-trim: when the stick is released, hold the angle of attack you had.
    if (this.assist && Math.abs(ctl.pitch) < 0.05 && !this.onGround) {
      const target = Math.max(-4 * DEG, Math.min(10 * DEG, alpha));
      this.alphaTrim += (target - this.alphaTrim) * Math.min(1, dt * 0.8);
    } else if (!this.assist) {
      this.alphaTrim = 3 * DEG;
    }
    // In a banked turn the wing needs more angle of attack to hold altitude.
    const loadFactor = 1 / Math.max(0.5, Math.cos(this.bank * DEG));
    const turnComp = this.assist && !this.onGround ? (loadFactor - 1) * 5 * DEG : 0;
    const alphaErr = Math.max(-0.6, Math.min(0.6, alpha - this.alphaTrim - turnComp));

    const w = this.omega;
    let pitchTarget = s.pitch * 0.9;
    // Stall protection (assist): pulling back fades out near the critical angle.
    if (this.assist && pitchTarget > 0 && !this.onGround) {
      const margin = (spec.stallAlpha - 1 * DEG - alpha) / (5 * DEG);
      pitchTarget *= Math.max(0, Math.min(1, margin));
    }
    let rollTarget = -s.roll * 1.15;
    const yawTarget = -s.yaw * 0.7;

    if (this.assist && !this.onGround) {
      const bank = this.bank * DEG;
      if (Math.abs(ctl.roll) < 0.05) {
        // Wing leveller: with the stick centred, gently roll back to level.
        if (Math.abs(bank) < 100 * DEG) rollTarget = bank * 0.6;
      } else if (Math.sign(-rollTarget) === Math.sign(bank)) {
        // Bank limiter: rolling further in fades out between 35 and 50 degrees.
        rollTarget *= Math.max(0, Math.min(1, (50 * DEG - Math.abs(bank)) / (15 * DEG)));
      }
    }

    // In a banked turn the nose has to keep yawing and pitching round the
    // horizon. Damping is measured relative to that "coordinated" rotation,
    // otherwise the plane would fight its own turn and skid/sink.
    const bankRad = this.bank * DEG;
    const turnRate = this.onGround ? 0 : -(G * Math.tan(Math.max(-1.2, Math.min(1.2, bankRad)))) / Math.max(15, V);
    const coord = _n.set(0, turnRate, 0).applyQuaternion(_qInv); // world yaw rate in body axes

    const angAcc = _v2.set(
      authority * 4 * (pitchTarget + coord.x - w.x) - stability * 6 * alphaErr,
      authority * 3 * (yawTarget + coord.y - w.y) - stability * 5 * beta,
      authority * 5 * (rollTarget + coord.z - w.z),
    );
    // A little wing-drop wobble near the stall, to warn you.
    const stallness = Math.max(0, alpha - (spec.stallAlpha - 2 * DEG)) / (6 * DEG);
    if (stallness > 0 && !this.onGround) angAcc.z += (Math.random() - 0.5) * 6 * Math.min(1, stallness) * stability;
    // Baseline damping so nothing spins forever.
    angAcc.addScaledVector(w, -0.4);

    // --- Ground contacts --------------------------------------------------
    let anyGear = false;
    let landingReported = false;
    const terrain = env.terrain;
    for (let i = 0; i < spec.gear.length; i++) {
      const g = spec.gear[i];
      const st = this.gearState[i];
      const touching = this._contact(g.pos, g.k, g.c, terrain, force, torque, st, (pVel, n, fn, fwdDir, sideDir) => {
        // Tyre friction: wheels roll forward, resist sideways.
        let steerFwd = fwdDir;
        let steerSide = sideDir;
        if (g.steer) {
          const steer = -s.yaw * 25 * DEG; // tailwheel follows the rudder
          const c = Math.cos(steer);
          const sn = Math.sin(steer);
          steerFwd = _r.copy(fwdDir).multiplyScalar(c).addScaledVector(sideDir, -sn).clone();
          steerSide = _r.copy(sideDir).multiplyScalar(c).addScaledVector(fwdDir, sn).clone();
        }
        const vLong = pVel.dot(steerFwd);
        const vLat = pVel.dot(steerSide);
        const latF = Math.max(-0.9 * fn, Math.min(0.9 * fn, -vLat * 9000));
        const mu = 0.03 + (g.brakes ? ctl.brake * 0.55 : 0);
        const longF = Math.max(-mu * fn, Math.min(mu * fn, -vLong * 3000));
        return _r.copy(steerSide).multiplyScalar(latF).addScaledVector(steerFwd, longF);
      });
      if (touching && !st.touching) {
        const vs = st.impactSpeed;
        if (this.airborneTime > 1.5 && g.brakes && !landingReported) {
          landingReported = true; // one report per landing, not one per wheel
          events.push({ type: 'touchdown', verticalSpeed: vs });
        }
        if (vs > 3.2) {
          const dmg = (vs - 3.2) * 22;
          this.health.gear = Math.max(0, this.health.gear - dmg);
          events.push({ type: 'damage', part: 'gear', amount: dmg, what: 'Hard landing' });
          if (this.health.gear <= 0) this._crash('The landing gear folded. Spectacularly.', events);
        }
      }
      st.touching = touching;
      anyGear = anyGear || touching;
    }

    for (let i = 0; i < spec.strikePoints.length; i++) {
      const p = spec.strikePoints[i];
      const st = this.strikeState[i];
      let hitSpeed = 0;
      const touching = this._contact(p.pos, 120000, 9000, terrain, force, torque, st, (pVel, n, fn) => {
        hitSpeed = pVel.length();
        // Scraping: lots of friction in every direction.
        _r.copy(pVel).addScaledVector(n, -pVel.dot(n));
        const sp = _r.length();
        if (sp < 1e-4) return _r.set(0, 0, 0);
        return _r.multiplyScalar(-Math.min(0.7 * fn, sp * 4000) / sp);
      });
      if (touching && !st.touching) {
        if (p.fatal) this._crash('Upside down is not a landing configuration.', events);
        else if (hitSpeed > 14) this._crash(`${p.name} hit the ground at ${Math.round(hitSpeed * 1.94)} knots.`, events);
        else {
          const dmg = p.name === 'propeller' && this.engineRunning ? 35 : 4 + hitSpeed * 2.5;
          this.health[p.part] = Math.max(0, this.health[p.part] - dmg);
          events.push({ type: 'damage', part: p.part, amount: dmg, what: `${p.name} strike` });
        }
      }
      st.touching = touching;
    }

    this.onGround = anyGear;
    this.airborneTime = anyGear ? 0 : this.airborneTime + dt;
    if (anyGear) angAcc.y += -1.2 * w.y; // tyres scrub away yaw wobble

    // --- Integrate --------------------------------------------------------
    const I = spec.inertia;
    angAcc.x += torque.x / I.x;
    angAcc.y += torque.y / I.y;
    angAcc.z += torque.z / I.z;

    const prevVy = this.vel.y;
    this.vel.addScaledVector(force, dt / mass);
    this.pos.addScaledVector(this.vel, dt);
    w.addScaledVector(angAcc, dt);
    // Body-frame rotation: q = q * exp(omega * dt / 2)
    const wl = w.length();
    if (wl > 1e-8) {
      _dq.setFromAxisAngle(_v.copy(w).multiplyScalar(1 / wl), wl * dt);
      this.quat.multiply(_dq).normalize();
    }

    // --- Hazards ----------------------------------------------------------
    if (V > spec.vne) {
      this.health.airframe = Math.max(0, this.health.airframe - dt * 6);
      if (!this.overspeedWarned) events.push({ type: 'overspeed' });
      this.overspeedWarned = true;
      if (this.health.airframe <= 0) this._crash('The wings decided to leave without you.', events);
    } else {
      this.overspeedWarned = false;
    }
    const ground = terrain.heightAt(this.pos.x, this.pos.z);
    if (ground < env.waterLevel && this.pos.y < env.waterLevel + 0.6) {
      this._crash('You went for a swim. The plane did not enjoy it.', events);
    }
    if (env.treeHit && env.treeHit(this.pos)) this._crash('You found a tree. The tree won.', events);
    if (this.pos.y < ground - 2) this._crash('Lithobraking.', events); // safety net

    // --- Telemetry --------------------------------------------------------
    const tm = this.telemetry;
    tm.airspeed = Math.max(0, u);
    tm.groundSpeed = Math.hypot(this.vel.x, this.vel.z);
    tm.verticalSpeed = this.vel.y;
    tm.alpha = alpha / DEG;
    tm.beta = beta / DEG;
    tm.stallWarning = !this.onGround && alpha > spec.stallAlpha - 2 * DEG && u > 3;
    tm.thrust = thrust;
    tm.rpm = this.engineRunning ? 700 + this.throttle * 1700 + Math.max(0, u) * 6 : 0;
    tm.gForce = 1 + (this.vel.y - prevVy) / dt / G;
    tm.onGround = this.onGround;
    tm.load = force.length();
  }

  /**
   * Spring-damper contact between one body point and the terrain.
   * `friction(pointVel, normal, normalForce, fwdDir, sideDir)` returns a
   * tangential force Vector3. `state.impactSpeed` records how fast the point
   * was moving into the ground at first contact. Returns true if touching.
   */
  _contact(localPos, k, c, terrain, force, torque, state, friction) {
    const rW = _r.copy(localPos).applyQuaternion(this.quat); // lever arm, world
    const px = this.pos.x + rW.x;
    const py = this.pos.y + rW.y;
    const pz = this.pos.z + rW.z;
    const h = terrain.heightAt(px, pz);
    const depth = h - py;
    if (depth <= 0) return false;

    const [nx, ny, nz] = terrain.normalAt(px, pz);
    const n = new THREE.Vector3(nx, ny, nz);
    const lever = rW.clone();
    // Velocity of this point: v + omega_world x r
    const omegaW = this.omega.clone().applyQuaternion(this.quat);
    const pVel = new THREE.Vector3().crossVectors(omegaW, lever).add(this.vel);
    const vn = pVel.dot(n);

    // Remember how fast we arrived (for hard-landing checks).
    if (!state.touching) state.impactSpeed = Math.max(0, -vn);

    const fn = Math.max(0, k * depth * ny - c * vn);
    const total = n.clone().multiplyScalar(fn);

    // Wheel directions on the ground plane.
    const fwdDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quat);
    fwdDir.addScaledVector(n, -fwdDir.dot(n)).normalize();
    const sideDir = new THREE.Vector3().crossVectors(fwdDir, n).normalize();
    const tangential = pVel.clone().addScaledVector(n, -vn);
    total.add(friction(tangential, n, fn, fwdDir, sideDir));

    force.add(total);
    // Torque in body frame = r_body x F_body
    const fBody = total.applyQuaternion(_qInv.copy(this.quat).invert());
    torque.add(new THREE.Vector3().crossVectors(localPos, fBody));
    return true;
  }

  _crash(reason, events) {
    if (this.crashed) return;
    this.crashed = true;
    this.crashReason = reason;
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    events.push({ type: 'crash', reason });
  }
}
