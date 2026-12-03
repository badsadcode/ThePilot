// The valley: a heightfield sampled on a regular grid.
//
// Important: physics and rendering read the SAME grid with the SAME triangle
// split, so wheels touch exactly the ground you see. No floating, no sinking.

import { fbm, ridged, smoothstep, lerp } from './noise.js';

export const WORLD_SIZE = 8000; // metres, square, centred on (0, 0)
export const SEGMENTS = 320; // grid cells per side -> 25 m cells
export const CELL = WORLD_SIZE / SEGMENTS;
export const WATER_LEVEL = 22; // metres

// Compass convention used everywhere: north = -Z, east = +X.

/** Centre line of the river, as z for a given x. */
export function riverZ(x) {
  return 350 * Math.sin(x * 0.0011) + 180 * Math.sin(x * 0.0027 + 1.3);
}

export const LAKE = { x: -1800, z: -1300, radius: 520 };

/** Natural ground height before airstrips are carved in. */
export function naturalHeight(x, z) {
  const hills = fbm(x * 0.0007, z * 0.0007, 5, 1); // -1..1
  const peaks = ridged(x * 0.00045 + 3.1, z * 0.00045 - 1.7, 5, 2); // 0..1

  // Wide valley around the river, mountains further away.
  const dRiver = Math.abs(z - riverZ(x));
  const valley = smoothstep(120, 1500, dRiver);

  // A wall of mountains around the map edge keeps everyone inside.
  const rim = smoothstep(2600, 3900, Math.max(Math.abs(x), Math.abs(z)));

  let h = 30 + hills * 10 + valley * (70 + hills * 90 + peaks * peaks * 1500) + rim * 600;

  // River bed.
  h -= (1 - smoothstep(20, 80, dRiver)) * 22;

  // Lake basin.
  const dLake = Math.hypot(x - LAKE.x, z - LAKE.z);
  h = lerp(h, 8, 1 - smoothstep(LAKE.radius * 0.6, LAKE.radius * 1.5, dLake));

  return h;
}

/**
 * Height of an airstrip surface at a point, plus how strongly the strip
 * overrides the natural ground there (1 = fully flattened).
 */
function stripInfluence(strip, x, z) {
  const dx = x - strip.x;
  const dz = z - strip.z;
  // Local strip axes: "along" points down the runway in the heading direction.
  const along = dx * strip.dirX + dz * strip.dirZ;
  const across = dx * strip.dirZ - dz * strip.dirX;
  const halfL = strip.length / 2 + 30;
  const halfW = strip.width / 2 + 25;
  const outside = Math.max(Math.abs(along) - halfL, Math.abs(across) - halfW, 0);
  const weight = 1 - smoothstep(0, strip.blend ?? 90, outside);
  const clampedAlong = Math.max(-halfL, Math.min(halfL, along));
  const h = strip.elevation + clampedAlong * Math.tan(strip.slope);
  return { h, weight };
}

export class Terrain {
  /** @param {Array} strips airstrips (see world.js). Their elevation is filled in here. */
  constructor(strips = []) {
    this.size = WORLD_SIZE;
    this.segments = SEGMENTS;
    this.verts = SEGMENTS + 1;
    this.heights = new Float32Array(this.verts * this.verts);

    for (const s of strips) {
      const rad = (s.heading * Math.PI) / 180;
      s.dirX = Math.sin(rad);
      s.dirZ = -Math.cos(rad);
      s.slope = ((s.slopeDeg ?? 0) * Math.PI) / 180;
      if (s.elevation === undefined) s.elevation = naturalHeight(s.x, s.z);
    }

    for (let iz = 0; iz < this.verts; iz++) {
      for (let ix = 0; ix < this.verts; ix++) {
        const x = ix * CELL - WORLD_SIZE / 2;
        const z = iz * CELL - WORLD_SIZE / 2;
        let h = naturalHeight(x, z);
        for (const s of strips) {
          const inf = stripInfluence(s, x, z);
          if (inf.weight > 0) h = lerp(h, inf.h, inf.weight);
        }
        this.heights[iz * this.verts + ix] = h;
      }
    }
  }

  vertexHeight(ix, iz) {
    ix = Math.max(0, Math.min(this.segments, ix));
    iz = Math.max(0, Math.min(this.segments, iz));
    return this.heights[iz * this.verts + ix];
  }

  /**
   * Ground height at any world point. Uses the same two-triangles-per-cell
   * split as the rendered mesh (diagonal from (ix, iz+1) to (ix+1, iz)).
   */
  heightAt(x, z) {
    const gx = (x + WORLD_SIZE / 2) / CELL;
    const gz = (z + WORLD_SIZE / 2) / CELL;
    const ix = Math.max(0, Math.min(this.segments - 1, Math.floor(gx)));
    const iz = Math.max(0, Math.min(this.segments - 1, Math.floor(gz)));
    const fx = Math.max(0, Math.min(1, gx - ix));
    const fz = Math.max(0, Math.min(1, gz - iz));
    const ha = this.vertexHeight(ix, iz);
    const hb = this.vertexHeight(ix, iz + 1);
    const hc = this.vertexHeight(ix + 1, iz + 1);
    const hd = this.vertexHeight(ix + 1, iz);
    if (fx + fz <= 1) return ha + (hd - ha) * fx + (hb - ha) * fz;
    return hc + (hb - hc) * (1 - fx) + (hd - hc) * (1 - fz);
  }

  /** Surface normal (unit) at a world point, as [x, y, z]. */
  normalAt(x, z) {
    const e = 0.75;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    const nx = -dx / (2 * e);
    const nz = -dz / (2 * e);
    const len = Math.hypot(nx, 1, nz);
    return [nx / len, 1 / len, nz / len];
  }
}
