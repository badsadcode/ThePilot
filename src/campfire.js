// Campfire + tent, shown while you camp overnight. Flickers, glows, crackles (visually).

import * as THREE from 'three';

export class Campfire {
  constructor(scene) {
    const g = new THREE.Group();
    g.visible = false;
    this.group = g;

    const logMat = new THREE.MeshLambertMaterial({ color: 0x4a3020 });
    for (let i = 0; i < 4; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.9, 6), logMat);
      log.rotation.z = Math.PI / 2 - 0.35;
      log.rotation.y = (i / 4) * Math.PI * 2;
      log.position.y = 0.15;
      g.add(log);
    }
    const stoneMat = new THREE.MeshLambertMaterial({ color: 0x6b6862 });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const s = new THREE.Mesh(new THREE.DodecahedronGeometry(0.13, 0), stoneMat);
      s.position.set(Math.cos(a) * 0.55, 0.06, Math.sin(a) * 0.55);
      g.add(s);
    }
    this.flames = [];
    const colors = [0xff5a1a, 0xff9a2a, 0xffd25a];
    colors.forEach((c, i) => {
      const f = new THREE.Mesh(
        new THREE.ConeGeometry(0.28 - i * 0.07, 0.8 - i * 0.15, 7),
        new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9 - i * 0.1 }),
      );
      f.position.y = 0.45 - i * 0.03;
      g.add(f);
      this.flames.push(f);
    });
    this.light = new THREE.PointLight(0xff8a3a, 0, 25, 1.6);
    this.light.position.y = 0.8;
    g.add(this.light);

    // A sad little tent.
    const tentGeo = new THREE.ConeGeometry(1.3, 1.4, 4, 1, true);
    tentGeo.rotateY(Math.PI / 4);
    tentGeo.scale(1.3, 1, 1);
    const tent = new THREE.Mesh(tentGeo, new THREE.MeshLambertMaterial({ color: 0x3d6b4a, side: THREE.DoubleSide }));
    tent.position.set(-2.4, 0.7, 0.6);
    tent.castShadow = true;
    g.add(tent);

    scene.add(g);
    this.t = 0;
  }

  show(pos) {
    this.group.position.copy(pos);
    this.group.visible = true;
  }

  hide() {
    this.group.visible = false;
    this.light.intensity = 0;
  }

  update(dt) {
    if (!this.group.visible) return;
    this.t += dt;
    this.flames.forEach((f, i) => {
      const s = 0.8 + Math.sin(this.t * (9 + i * 3)) * 0.12 + Math.random() * 0.12;
      f.scale.set(1, s, 1);
      f.rotation.y += dt * (1 + i);
    });
    this.light.intensity = 30 + Math.sin(this.t * 13) * 6 + Math.random() * 8;
  }
}
