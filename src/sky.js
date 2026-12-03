// Day/night cycle: sun, sky colour, fog, stars and a shadow-casting sun that
// follows the plane around (shadows are the best landing aid there is).

import * as THREE from 'three';

const SKY_DAY = new THREE.Color(0x9cc7e6);
const SKY_DUSK = new THREE.Color(0xe39a6b);
const SKY_NIGHT = new THREE.Color(0x16203a);
const MOON = new THREE.Color(0x9fb0dd);

export class Sky {
  constructor(scene, renderer) {
    this.scene = scene;
    scene.background = new THREE.Color();
    scene.fog = new THREE.Fog(0x9cc7e6, 800, 5200);

    this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0x4a5a3a, 0.9);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 1.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60;
    sc.near = 10; sc.far = 900;
    this.sun.shadow.bias = -0.0005;
    scene.add(this.sun, this.sun.target);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Stars: a sphere of points that only shows at night.
    const starGeo = new THREE.BufferGeometry();
    const pts = [];
    for (let i = 0; i < 1500; i++) {
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      if (u < 0.05) continue;
      pts.push(r * Math.cos(th) * 7000, u * 7000, r * Math.sin(th) * 7000);
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
      color: 0xffffff, size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false,
    }));
    scene.add(this.stars);

    this.nightness = 0;
  }

  /**
   * @param {number} hour 0..24 game clock
   * @param {THREE.Vector3} focus where the shadow camera should look (the plane)
   * @param {THREE.Vector3} cameraPos for keeping the star dome centred
   */
  update(hour, focus, cameraPos) {
    // Long northern summer days: sunrise about 05:50, sunset about 20:10.
    // Morning sun in the east (+X), midday sun in the south (+Z).
    const az = ((hour - 13) / 24) * Math.PI * 2;
    const elev = Math.cos(az) * 0.8 + 0.25; // -0.55 .. 1.05
    const sunDir = new THREE.Vector3(-Math.sin(az), Math.max(-0.3, elev), Math.cos(az) * 0.6).normalize();

    const day = THREE.MathUtils.smoothstep(elev, -0.12, 0.25);
    const dusk = Math.max(0, 1 - Math.abs(elev) / 0.25) * (elev > -0.15 ? 1 : 0);
    this.nightness = 1 - day;

    const sky = SKY_NIGHT.clone().lerp(SKY_DAY, day).lerp(SKY_DUSK, dusk * 0.55);
    this.scene.background.copy(sky);
    this.scene.fog.color.copy(sky);

    // By day the directional light is the sun; at night it becomes the moon,
    // shining from the opposite side of the sky. Dim and blue, but you can
    // still find the ground (which is the important part).
    const night = elev < -0.05;
    const lightDir = night ? sunDir.clone().multiplyScalar(-1).setY(Math.max(0.35, -elev)) : sunDir;
    lightDir.normalize();
    if (night) {
      this.sun.intensity = 0.45 * (1 - day);
      this.sun.color.copy(MOON);
    } else {
      this.sun.intensity = 1.7 * day;
      this.sun.color.setRGB(1, 0.85 + 0.15 * (1 - dusk), 0.7 + 0.3 * (1 - dusk));
    }
    this.hemi.intensity = 0.55 + 0.45 * day;
    this.hemi.color.copy(MOON).lerp(new THREE.Color(0xcfe6ff), day);
    this.hemi.groundColor.setHex(0x4a5a3a).lerp(new THREE.Color(0x1a2030), 1 - day);
    this.stars.material.opacity = Math.max(0, 1 - day * 1.6);
    this.stars.position.copy(cameraPos);

    // Shadow camera follows the plane.
    this.sun.position.copy(focus).addScaledVector(lightDir, 400);
    this.sun.target.position.copy(focus);
  }
}
