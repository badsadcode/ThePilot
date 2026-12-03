// The plane's looks: a faded red high-wing taildragger with fat tundra tyres.
// Built from primitives so there are no asset files to load. Body axes match
// flight.js: +X right wing, +Y up, -Z nose.

import * as THREE from 'three';

const PAINT = 0xa8432f; // sun-faded red
const CREAM = 0xe6dcc2;
const PATCH = 0x8f8f88; // the bit that got replaced after The Incident
const DARK = 0x2a2a2a;
const GLASS = 0x223344;

/** A box whose back end (+Z) is scaled down, for the tail cone. */
function taperedBox(length, w0, h0, w1, h1, lift1 = 0) {
  const geo = new THREE.BoxGeometry(1, 1, length);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const back = p.getZ(i) > 0;
    p.setX(i, p.getX(i) * (back ? w1 : w0));
    p.setY(i, p.getY(i) * (back ? h1 : h0) + (back ? lift1 : 0));
  }
  geo.computeVertexNormals();
  return geo;
}

function mesh(geo, color, opts = {}) {
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, ...opts }));
  m.castShadow = true;
  return m;
}

/** Cylinder stretched between two points. */
function rod(a, b, radius, color) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const geo = new THREE.CylinderGeometry(radius, radius, dir.length(), 6);
  const m = mesh(geo, color);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return m;
}

export class PlaneModel {
  constructor() {
    const root = new THREE.Group();
    this.root = root;

    // Fuselage.
    const cabin = mesh(new THREE.BoxGeometry(1.1, 1.35, 2.5), PAINT);
    cabin.position.set(0, 0.05, -0.45);
    root.add(cabin);
    const tail = mesh(taperedBox(4.4, 1.1, 1.2, 0.3, 0.45, 0.25), PAINT);
    tail.position.set(0, 0.02, 3.0);
    root.add(tail);
    const stripe = mesh(taperedBox(4.42, 1.12, 0.18, 0.32, 0.08, 0.27), CREAM);
    stripe.position.set(0, 0.12, 3.0);
    root.add(stripe);
    const cowl = mesh(new THREE.CylinderGeometry(0.5, 0.58, 0.9, 12), CREAM);
    cowl.rotation.x = Math.PI / 2;
    cowl.position.set(0, -0.05, -2.1);
    root.add(cowl);
    const spinner = mesh(new THREE.ConeGeometry(0.2, 0.4, 12), DARK);
    spinner.rotation.x = -Math.PI / 2;
    spinner.position.set(0, -0.05, -2.75);
    root.add(spinner);

    // Windows.
    const glass = new THREE.MeshLambertMaterial({ color: GLASS });
    const windshield = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.6), glass);
    windshield.position.set(0, 0.45, -1.71);
    windshield.rotation.x = -0.35;
    windshield.rotation.y = Math.PI;
    root.add(windshield);
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.55), glass);
      w.position.set(side * 0.56, 0.35, -0.5);
      w.rotation.y = side * Math.PI / 2;
      root.add(w);
    }

    // Instrument panel (seen from the cockpit view).
    const panel = mesh(new THREE.BoxGeometry(1.0, 0.22, 0.1), 0x1c1c1c);
    panel.position.set(0, -0.05, -1.55);
    root.add(panel);

    // Wings (high wing). Each side has an aileron on a hinge.
    this.ailerons = [];
    for (const side of [-1, 1]) {
      const wing = mesh(new THREE.BoxGeometry(5.1, 0.14, 1.25), side < 0 ? PAINT : PAINT);
      wing.position.set(side * 2.95, 0.78, -0.35);
      root.add(wing);
      if (side < 0) {
        const patch = mesh(new THREE.BoxGeometry(1.2, 0.15, 0.9), PATCH);
        patch.position.set(-1.6, 0.79, -0.4);
        root.add(patch);
      }
      const tip = mesh(new THREE.BoxGeometry(0.15, 0.16, 1.6), CREAM);
      tip.position.set(side * 5.47, 0.78, -0.2);
      root.add(tip);
      const hinge = new THREE.Group();
      hinge.position.set(side * 3.9, 0.78, 0.28);
      const ail = mesh(new THREE.BoxGeometry(2.9, 0.08, 0.38), CREAM);
      ail.position.z = 0.19;
      hinge.add(ail);
      hinge.userData.side = side;
      root.add(hinge);
      this.ailerons.push(hinge);
      // Inboard flap.
      const flapHinge = new THREE.Group();
      flapHinge.position.set(side * 1.65, 0.78, 0.28);
      const flap = mesh(new THREE.BoxGeometry(2.4, 0.08, 0.38), PAINT);
      flap.position.z = 0.19;
      flapHinge.add(flap);
      root.add(flapHinge);
      (this.flaps ??= []).push(flapHinge);

      // Wing struts.
      root.add(rod(new THREE.Vector3(side * 0.55, -0.55, -0.6), new THREE.Vector3(side * 2.9, 0.72, -0.7), 0.04, DARK));
      root.add(rod(new THREE.Vector3(side * 0.55, -0.55, -0.1), new THREE.Vector3(side * 2.9, 0.72, 0.1), 0.04, DARK));

      // Main gear leg + tundra tyre.
      root.add(rod(new THREE.Vector3(side * 0.45, -0.55, -0.6), new THREE.Vector3(side * 1.05, -0.97, -0.6), 0.05, DARK));
      const tyre = mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.3, 14), 0x1a1a1a);
      tyre.rotation.z = Math.PI / 2;
      tyre.position.set(side * 1.1, -0.97, -0.6);
      root.add(tyre);
      const hub = mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.32, 8), CREAM);
      hub.rotation.z = Math.PI / 2;
      hub.position.copy(tyre.position);
      root.add(hub);
    }

    // Tail surfaces.
    const hStab = mesh(new THREE.BoxGeometry(3.4, 0.08, 0.75), PAINT);
    hStab.position.set(0, 0.3, 4.75);
    root.add(hStab);
    this.elevator = new THREE.Group();
    this.elevator.position.set(0, 0.3, 5.12);
    const elev = mesh(new THREE.BoxGeometry(3.3, 0.06, 0.4), CREAM);
    elev.position.z = 0.2;
    this.elevator.add(elev);
    root.add(this.elevator);

    const fin = mesh(taperedBox(0.9, 0.08, 1.2, 0.06, 1.0, 0.1), PAINT);
    fin.position.set(0, 0.95, 4.85);
    root.add(fin);
    this.rudder = new THREE.Group();
    this.rudder.position.set(0, 0.95, 5.3);
    const rud = mesh(new THREE.BoxGeometry(0.06, 1.35, 0.45), CREAM);
    rud.position.z = 0.22;
    this.rudder.add(rud);
    root.add(this.rudder);

    // Tailwheel.
    root.add(rod(new THREE.Vector3(0, -0.2, 4.4), new THREE.Vector3(0, -0.42, 4.6), 0.03, DARK));
    const tw = mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 10), 0x1a1a1a);
    tw.rotation.z = Math.PI / 2;
    tw.position.set(0, -0.42, 4.6);
    root.add(tw);

    // Propeller: two blades + a blurry disc when spinning fast.
    this.prop = new THREE.Group();
    this.prop.position.set(0, -0.05, -2.62);
    const blade = mesh(new THREE.BoxGeometry(0.14, 1.9, 0.04), 0x222222);
    this.prop.add(blade);
    root.add(this.prop);
    this.propDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.95, 24),
      new THREE.MeshBasicMaterial({ color: 0x777777, transparent: true, opacity: 0, depthWrite: false }),
    );
    this.propDisc.position.copy(this.prop.position);
    root.add(this.propDisc);

    // The pilot (you). Bobble head for morale.
    const head = mesh(new THREE.SphereGeometry(0.17, 10, 8), 0xe0b090);
    head.position.set(-0.25, 0.42, -0.65);
    root.add(head);
    const cap = mesh(new THREE.SphereGeometry(0.18, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0x2d5a2d);
    cap.position.copy(head.position).add(new THREE.Vector3(0, 0.04, 0));
    root.add(cap);
    this.head = head;

    // Exhaust smoke for a sick engine.
    this.smoke = [];
    const smokeMat = new THREE.MeshBasicMaterial({ color: 0x333333, transparent: true, opacity: 0, depthWrite: false });
    for (let i = 0; i < 18; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.3, 6, 5), smokeMat.clone());
      puff.visible = false;
      this.smoke.push({ mesh: puff, life: 0 });
    }
    this._smokeTimer = 0;
  }

  /** Add the smoke puffs to the world (they live in world space). */
  addSmokeTo(scene) {
    for (const p of this.smoke) scene.add(p.mesh);
  }

  /** Sync the visual model with the flight model. */
  update(fm, dt) {
    this.root.position.copy(fm.pos);
    this.root.quaternion.copy(fm.quat);

    const s = fm.surfaces;
    for (const a of this.ailerons) a.rotation.x = s.roll * 0.35 * a.userData.side;
    this.flaps.forEach((f) => (f.rotation.x = fm.flaps * 0.3));
    this.elevator.rotation.x = s.pitch * 0.4;
    this.rudder.rotation.y = -s.yaw * 0.45;

    const rpm = fm.telemetry.rpm;
    this.prop.rotation.z += (rpm / 60) * Math.PI * 2 * dt * 0.13; // strobed, so it reads as spinning
    this.propDisc.material.opacity = Math.min(this.cockpitView ? 0.08 : 0.35, rpm / 5000);
    this.prop.visible = rpm < 1400;

    // Engine smoke when health is low.
    const sick = (1 - fm.health.engine / 100);
    this._smokeTimer -= dt;
    if (fm.engineRunning && sick > 0.55 && this._smokeTimer <= 0) {
      this._smokeTimer = 0.25 - sick * 0.15;
      const p = this.smoke.find((q) => q.life <= 0);
      if (p) {
        p.life = 2.5;
        p.mesh.visible = true;
        p.mesh.position.set(0.4, -0.5, -1.9).applyQuaternion(fm.quat).add(fm.pos);
        p.mesh.scale.setScalar(0.6);
      }
    }
    for (const p of this.smoke) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.mesh.position.y += dt * 0.8;
      p.mesh.scale.multiplyScalar(1 + dt * 0.9);
      p.mesh.material.opacity = Math.max(0, p.life / 2.5) * 0.45;
      if (p.life <= 0) p.mesh.visible = false;
    }
  }
}
