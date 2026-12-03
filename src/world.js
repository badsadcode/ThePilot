// Everything in the valley that isn't the plane: terrain mesh, river and lake,
// forests, airstrips, cabins, windsocks.

import * as THREE from 'three';
import { Terrain, WORLD_SIZE, SEGMENTS, CELL, WATER_LEVEL, riverZ } from './terrain.js';
import { makeRng, fbm, smoothstep } from './noise.js';

// Airstrips. Heading is the direction you land/take off (degrees, 0 = north).
// `slopeDeg` > 0 means the strip climbs in the heading direction: land uphill!
export const STRIPS = [
  {
    id: 'home', name: 'Mosquito Creek', x: 200, z: 560, heading: 90, length: 520, width: 22,
    surface: 'gravel', home: true, fuelPrice: 2.0, repair: true, cabins: 5,
    blurb: 'Home base. Hangar, fuel, coffee of questionable vintage.',
  },
  {
    id: 'elk', name: 'Elk Lake', x: -1230, z: -1250, heading: 0, length: 340, width: 18, elevation: 28,
    surface: 'grass', fuelPrice: 3.2, cabins: 4,
    blurb: 'Fishing village on the lake. Always needs something.',
  },
  {
    id: 'ridge', name: 'Ridge Camp', x: -600, z: -2300, heading: 20, length: 240, width: 16, slopeDeg: 5,
    surface: 'grass', cabins: 2, difficulty: 2,
    blurb: 'Survey camp on a mountain shelf. Land uphill. Do not overshoot.',
  },
  {
    id: 'bar', name: "Hermit's Gravel Bar", x: 1900, z: riverZ(1900) + 48, heading: 106, length: 190, width: 14, elevation: 24,
    surface: 'gravel', cabins: 1, difficulty: 2, blend: 45,
    blurb: 'A gravel bar by the river. The hermit pays in cash and stories.',
  },
  {
    id: 'mine', name: 'Copper Notch Mine', x: 2300, z: 2500, heading: 250, length: 290, width: 18, slopeDeg: 3,
    surface: 'gravel', fuelPrice: 4.0, cabins: 3, difficulty: 1,
    blurb: 'Remote mine up the southern notch. Heavy cargo, good money.',
  },
];

const COLORS = {
  grass: new THREE.Color(0x5d7a3a),
  meadow: new THREE.Color(0x7d8f45),
  rock: new THREE.Color(0x6f6a62),
  darkRock: new THREE.Color(0x4f4b47),
  snow: new THREE.Color(0xf2f4f7),
  sand: new THREE.Color(0xb3a27a),
  riverbed: new THREE.Color(0x6b6553),
};

export class World {
  constructor(scene) {
    this.scene = scene;
    this.strips = STRIPS;
    this.terrain = new Terrain(STRIPS);
    this.windsocks = [];
    this.cabinLights = [];

    scene.add(this._buildTerrainMesh());
    scene.add(this._buildWater());
    for (const s of STRIPS) this._buildStrip(s);
    this._buildForest();
  }

  // --- Terrain -------------------------------------------------------------

  _buildTerrainMesh() {
    const n = SEGMENTS + 1;
    const pos = new Float32Array(n * n * 3);
    const col = new Float32Array(n * n * 3);
    const t = this.terrain;
    const c = new THREE.Color();
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const i = iz * n + ix;
        const x = ix * CELL - WORLD_SIZE / 2;
        const z = iz * CELL - WORLD_SIZE / 2;
        const h = t.heights[i];
        pos[i * 3] = x;
        pos[i * 3 + 1] = h;
        pos[i * 3 + 2] = z;
        this._groundColor(x, z, h, c);
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
      }
    }
    // Two triangles per cell, same split as Terrain.heightAt().
    const idx = new Uint32Array(SEGMENTS * SEGMENTS * 6);
    let k = 0;
    for (let iz = 0; iz < SEGMENTS; iz++) {
      for (let ix = 0; ix < SEGMENTS; ix++) {
        const a = iz * n + ix;
        const b = (iz + 1) * n + ix;
        const cc = (iz + 1) * n + ix + 1;
        const d = iz * n + ix + 1;
        idx[k++] = a; idx[k++] = b; idx[k++] = d;
        idx[k++] = b; idx[k++] = cc; idx[k++] = d;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  }

  _groundColor(x, z, h, out) {
    const [nx, ny] = this.terrain.normalAt(x, z);
    const slope = 1 - ny; // 0 flat .. 1 vertical
    const n = fbm(x * 0.01, z * 0.01, 3, 7) * 0.5 + 0.5;
    out.copy(COLORS.grass).lerp(COLORS.meadow, n * 0.7);
    if (h < WATER_LEVEL + 3) out.lerp(COLORS.sand, 0.6);
    if (Math.abs(z - riverZ(x)) < 75 && h < WATER_LEVEL + 6) out.copy(COLORS.riverbed);
    out.lerp(COLORS.rock, smoothstep(0.12, 0.3, slope));
    out.lerp(COLORS.darkRock, smoothstep(0.35, 0.6, slope) * 0.6);
    const snowLine = 820 + fbm(x * 0.003, z * 0.003, 2, 9) * 120;
    out.lerp(COLORS.snow, smoothstep(snowLine, snowLine + 120, h) * (1 - smoothstep(0.3, 0.55, slope) * 0.7));
    return out;
  }

  _buildWater() {
    const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshPhongMaterial({
      color: 0x2f5d73, shininess: 80, specular: 0x88aacc, transparent: true, opacity: 0.88,
    });
    const water = new THREE.Mesh(geo, mat);
    water.position.y = WATER_LEVEL;
    this.water = water;
    return water;
  }

  // --- Airstrips & settlements -------------------------------------------

  /** World position of a point given in strip coordinates (along, across). */
  stripPoint(s, along, across, out = new THREE.Vector3()) {
    const x = s.x + s.dirX * along + s.dirZ * across;
    const z = s.z + s.dirZ * along - s.dirX * across;
    return out.set(x, this.terrain.heightAt(x, z), z);
  }

  _buildStrip(s) {
    const group = new THREE.Group();
    const yaw = -s.heading * Math.PI / 180;

    // Runway surface: a thin sloped slab sitting on the flattened ground.
    const color = s.surface === 'gravel' ? 0xa38d6d : 0x6f8a45;
    const geo = new THREE.PlaneGeometry(s.width, s.length, 1, 8);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: -2 });
    const surf = new THREE.Mesh(geo, mat);
    const posAttr = geo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const lx = posAttr.getX(i);
      const lz = posAttr.getZ(i);
      // Local -z is "along" the heading.
      const p = this.stripPoint(s, -lz, -lx); // keeps the triangle winding facing up
      posAttr.setXYZ(i, p.x, p.y + 0.06, p.z);
    }
    geo.computeVertexNormals();
    surf.receiveShadow = true;
    group.add(surf);

    // Edge markers: orange-and-white boards every 40 m, plus threshold bars.
    const markerGeo = new THREE.BoxGeometry(0.6, 0.35, 0.6);
    const orange = new THREE.MeshLambertMaterial({ color: 0xff7a1a });
    const white = new THREE.MeshLambertMaterial({ color: 0xf5f5f0 });
    const markers = [];
    for (let a = -s.length / 2; a <= s.length / 2 + 0.1; a += 40) {
      for (const side of [-1, 1]) markers.push([a, side * (s.width / 2 + 1)]);
    }
    for (const end of [-1, 1]) {
      for (let c = -s.width / 2; c <= s.width / 2; c += 3) markers.push([end * s.length / 2, c, true]);
    }
    markers.forEach(([a, c, thr], i) => {
      const m = new THREE.Mesh(markerGeo, thr ? white : i % 2 ? orange : white);
      this.stripPoint(s, a, c, m.position);
      m.position.y += 0.18;
      m.rotation.y = yaw;
      group.add(m);
    });

    // Windsock at the touchdown end.
    const sockPos = this.stripPoint(s, -s.length / 2 + 30, s.width / 2 + 12);
    group.add(this._buildWindsock(sockPos));

    // Cabins along one side, near the far end.
    const rng = makeRng(s.x * 7 + s.z * 13);
    for (let i = 0; i < s.cabins; i++) {
      const along = s.length / 2 - 40 - i * 26 + (rng() - 0.5) * 8;
      const across = -(s.width / 2 + 28 + rng() * 14);
      const p = this.stripPoint(s, along, across);
      group.add(this._buildCabin(p, yaw + (rng() - 0.5) * 0.5, rng));
    }
    if (s.home) {
      const p = this.stripPoint(s, -s.length / 2 + 70, s.width / 2 + 40);
      group.add(this._buildHangar(p, yaw));
    }
    if (s.fuelPrice) {
      const p = this.stripPoint(s, s.length / 2 - 20, s.width / 2 + 10);
      group.add(this._buildFuelDrums(p));
    }

    s.group = group;
    this.scene.add(group);
  }

  _buildWindsock(p) {
    const g = new THREE.Group();
    g.position.copy(p);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 6, 6), new THREE.MeshLambertMaterial({ color: 0xdddddd }));
    pole.position.y = 3;
    g.add(pole);
    const sockPivot = new THREE.Group();
    sockPivot.position.y = 5.8;
    const sockGeo = new THREE.CylinderGeometry(0.45, 0.2, 3, 10, 1, true);
    sockGeo.rotateZ(Math.PI / 2);
    sockGeo.translate(1.5, 0, 0);
    const sock = new THREE.Mesh(sockGeo, new THREE.MeshLambertMaterial({ color: 0xff6a00, side: THREE.DoubleSide }));
    sockPivot.add(sock);
    g.add(sockPivot);
    this.windsocks.push(sockPivot);
    return g;
  }

  _buildCabin(p, yaw, rng) {
    const g = new THREE.Group();
    g.position.copy(p);
    g.rotation.y = yaw;
    const w = 5 + rng() * 3;
    const d = 4 + rng() * 2;
    const logs = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHSL(0.07, 0.45, 0.22 + rng() * 0.12) });
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, 3, d), logs);
    body.position.y = 1.2; // a little sunk in, handles slopes
    body.castShadow = true;
    g.add(body);
    const roofGeo = new THREE.CylinderGeometry(0.01, d * 0.75, w * 1.1, 4, 1);
    roofGeo.rotateZ(Math.PI / 2);
    roofGeo.rotateX(Math.PI / 4);
    roofGeo.scale(1, 0.5, 1);
    const roof = new THREE.Mesh(roofGeo, new THREE.MeshLambertMaterial({ color: 0x5a3b2a }));
    roof.position.y = 3.4;
    roof.castShadow = true;
    g.add(roof);
    // A window that glows at night.
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.7), new THREE.MeshBasicMaterial({ color: 0x222018 }));
    win.position.set(w * 0.2, 1.7, d / 2 + 0.02);
    g.add(win);
    this.cabinLights.push(win.material);
    return g;
  }

  _buildHangar(p, yaw) {
    const g = new THREE.Group();
    g.position.copy(p);
    g.rotation.y = yaw + Math.PI / 2;
    const shellGeo = new THREE.CylinderGeometry(9, 9, 22, 16, 1, false, -Math.PI / 2, Math.PI);
    shellGeo.rotateX(Math.PI / 2);
    shellGeo.rotateZ(Math.PI / 2);
    const shell = new THREE.Mesh(shellGeo, new THREE.MeshLambertMaterial({ color: 0x8a9096, side: THREE.DoubleSide }));
    shell.position.y = 0;
    shell.castShadow = true;
    g.add(shell);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(8, 1.5, 0.2), new THREE.MeshLambertMaterial({ color: 0xc23b22 }));
    sign.position.set(0, 7, 11.1);
    g.add(sign);
    return g;
  }

  _buildFuelDrums(p) {
    const g = new THREE.Group();
    g.position.copy(p);
    const geo = new THREE.CylinderGeometry(0.3, 0.3, 0.9, 10);
    const mat = new THREE.MeshLambertMaterial({ color: 0xb02a1a });
    for (let i = 0; i < 6; i++) {
      const d = new THREE.Mesh(geo, mat);
      d.position.set((i % 3) * 0.65, 0.45 + Math.floor(i / 3) * 0.0, Math.floor(i / 3) * 0.65);
      d.castShadow = true;
      g.add(d);
    }
    return g;
  }

  // --- Forest ---------------------------------------------------------------

  _buildForest() {
    const rng = makeRng(1234);
    const t = this.terrain;
    const trees = [];
    const tries = 26000;
    for (let i = 0; i < tries; i++) {
      const x = (rng() - 0.5) * (WORLD_SIZE - 200);
      const z = (rng() - 0.5) * (WORLD_SIZE - 200);
      const h = t.heightAt(x, z);
      if (h < WATER_LEVEL + 2 || h > 760) continue;
      const [, ny] = t.normalAt(x, z);
      if (ny < 0.82) continue;
      // Patchy forests, not a uniform carpet.
      if (fbm(x * 0.002, z * 0.002, 3, 42) < -0.05) continue;
      if (this._nearStrip(x, z)) continue;
      const scale = 0.7 + rng() * 0.8;
      trees.push({ x, y: h, z, height: 13 * scale, radius: 2.6 * scale });
    }
    this.trees = trees;

    // Spatial hash for collision checks.
    this.treeGrid = new Map();
    for (const tr of trees) {
      const key = `${Math.floor(tr.x / 50)},${Math.floor(tr.z / 50)}`;
      if (!this.treeGrid.has(key)) this.treeGrid.set(key, []);
      this.treeGrid.get(key).push(tr);
    }

    const foliageGeo = new THREE.ConeGeometry(1, 1, 7);
    foliageGeo.translate(0, 0.5, 0);
    const trunkGeo = new THREE.CylinderGeometry(0.12, 0.16, 1, 5);
    trunkGeo.translate(0, 0.5, 0);
    const foliage = new THREE.InstancedMesh(foliageGeo, new THREE.MeshLambertMaterial({ color: 0x2c4a2a }), trees.length);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x4a3524 }), trees.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const tint = new THREE.Color();
    trees.forEach((tr, i) => {
      p.set(tr.x, tr.y + tr.height * 0.18, tr.z);
      s.set(tr.radius, tr.height * 0.82, tr.radius);
      m.compose(p, q, s);
      foliage.setMatrixAt(i, m);
      tint.setHSL(0.3 + rng() * 0.06, 0.35 + rng() * 0.15, 0.17 + rng() * 0.08);
      foliage.setColorAt(i, tint);
      p.set(tr.x, tr.y, tr.z);
      s.set(tr.radius, tr.height * 0.3, tr.radius);
      m.compose(p, q, s);
      trunks.setMatrixAt(i, m);
    });
    foliage.castShadow = true;
    this.scene.add(foliage, trunks);
  }

  /** True near a strip or in its approach corridors (so landings are possible). */
  _nearStrip(x, z) {
    for (const s of STRIPS) {
      const dx = x - s.x;
      const dz = z - s.z;
      const along = dx * s.dirX + dz * s.dirZ;
      const across = Math.abs(dx * s.dirZ - dz * s.dirX);
      const halfL = s.length / 2;
      if (Math.abs(along) < halfL + 60 && across < s.width / 2 + 60) return true;
      // Approach corridors widen with distance from the threshold.
      const beyond = Math.abs(along) - halfL;
      if (beyond > 0 && beyond < 900 && across < 40 + beyond * 0.2) return true;
    }
    return false;
  }

  /** Does a point (the plane's centre) sit inside a tree? */
  treeHit(pos) {
    const cx = Math.floor(pos.x / 50);
    const cz = Math.floor(pos.z / 50);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const list = this.treeGrid.get(`${ix},${iz}`);
        if (!list) continue;
        for (const tr of list) {
          if (pos.y > tr.y + tr.height - 1 || pos.y < tr.y) continue;
          // Cone gets narrower towards the top.
          const frac = (pos.y - tr.y) / tr.height;
          const r = tr.radius * (1 - frac) + 1.5; // +1.5: plane body
          if ((pos.x - tr.x) ** 2 + (pos.z - tr.z) ** 2 < r * r) return true;
        }
      }
    }
    return false;
  }

  /** The strip the plane is on, if any (point within the surface + small margin). */
  stripAt(x, z) {
    for (const s of STRIPS) {
      const dx = x - s.x;
      const dz = z - s.z;
      const along = dx * s.dirX + dz * s.dirZ;
      const across = dx * s.dirZ - dz * s.dirX;
      if (Math.abs(along) < s.length / 2 + 40 && Math.abs(across) < s.width / 2 + 45) return s;
    }
    return null;
  }

  /** Animate wind socks and night lights. */
  update(wind, nightness) {
    const speed = Math.hypot(wind.x, wind.z);
    const dir = Math.atan2(-wind.z, wind.x); // sock streams downwind
    const droop = Math.max(0, 1 - speed / 8) * 1.1;
    for (const sock of this.windsocks) {
      sock.rotation.set(0, dir, -droop);
    }
    const glow = nightness > 0.3 ? 0xffc46b : 0x222018;
    for (const m of this.cabinLights) m.color.setHex(glow);
  }
}
