// Heads-up display: instruments, status bars, job list, minimap, toasts.
// Plain DOM, updated a few times per frame-ish. Units are pilot units:
// knots, feet, feet per minute.

import { WORLD_SIZE, WATER_LEVEL } from './terrain.js';
import { SPEC } from './flight.js';

const KN = 1.94384;
const FT = 3.28084;
const $ = (id) => document.getElementById(id);

function healthColor(v) {
  return v > 60 ? 'var(--good)' : v > 30 ? 'var(--warn)' : 'var(--bad)';
}

export class Hud {
  constructor(world, career) {
    this.world = world;
    this.career = career;
    this.el = {};
    for (const id of ['hud', 'ias', 'alt', 'agl', 'vs', 'hdg', 'navArrow', 'navName', 'navDist', 'thrBar', 'thrTxt',
      'fuelBar', 'fuelTxt', 'engBar', 'engTxt', 'gearBar', 'gearTxt', 'afBar', 'afTxt', 'flapsTxt', 'massTxt',
      'assistTxt', 'windTxt', 'day', 'clock', 'money', 'jobsList', 'warn', 'prompt', 'toasts', 'minimap', 'bigmapCanvas']) {
      this.el[id] = $(id);
    }
    this.mapBase = this._renderMapBase(360);
    this._jobsKey = '';
  }

  show(on) {
    this.el.hud.classList.toggle('hidden', !on);
  }

  toast(text, kind = '', ms = 3200) {
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.textContent = text;
    this.el.toasts.appendChild(t);
    while (this.el.toasts.children.length > 4) this.el.toasts.firstChild.remove();
    setTimeout(() => t.remove(), ms);
  }

  setPrompt(text) {
    if (this.el.prompt.textContent !== text) this.el.prompt.textContent = text;
  }

  /** Where the nav arrow points: first job's destination, else home. */
  navTarget() {
    const job = this.career.jobs[0];
    const id = job ? job.to : 'home';
    return this.career.byId[id];
  }

  update(fm, wind) {
    const e = this.el;
    const tm = fm.telemetry;
    const ground = this.world.terrain.heightAt(fm.pos.x, fm.pos.z);
    e.ias.textContent = Math.round(tm.airspeed * KN);
    e.alt.textContent = Math.round(fm.pos.y * FT);
    e.agl.textContent = Math.max(0, Math.round((fm.pos.y - ground - 1.3) * FT));
    const vs = Math.round((tm.verticalSpeed * 196.85) / 10) * 10;
    e.vs.textContent = (vs > 0 ? '+' : '') + vs;
    e.hdg.textContent = String(Math.round(fm.heading) % 360).padStart(3, '0');

    const target = this.navTarget();
    const dx = target.x - fm.pos.x;
    const dz = target.z - fm.pos.z;
    let bearing = (Math.atan2(dx, -dz) * 180) / Math.PI;
    if (bearing < 0) bearing += 360;
    const rel = bearing - fm.heading;
    e.navArrow.style.transform = `rotate(${rel}deg)`;
    e.navName.textContent = target.name;
    e.navDist.textContent = `${(Math.hypot(dx, dz) / 1852).toFixed(1)} nm · brg ${String(Math.round(bearing) % 360).padStart(3, '0')}° · rwy ${String(Math.round(target.heading / 10) || 36).padStart(2, '0')}`;

    const bar = (el, txt, v, label, color) => {
      el.style.width = `${Math.max(0, Math.min(100, v))}%`;
      el.style.background = color ?? healthColor(v);
      txt.textContent = label;
    };
    bar(e.thrBar, e.thrTxt, fm.throttle * 100, `${Math.round(fm.throttle * 100)}%`, 'var(--accent)');
    const fuelPct = (fm.fuel / SPEC.maxFuel) * 100;
    bar(e.fuelBar, e.fuelTxt, fuelPct, `${Math.round(fm.fuel)} L`, fuelPct > 25 ? 'var(--good)' : fuelPct > 10 ? 'var(--warn)' : 'var(--bad)');
    bar(e.engBar, e.engTxt, fm.health.engine, `${Math.round(fm.health.engine)}%`);
    bar(e.gearBar, e.gearTxt, fm.health.gear, `${Math.round(fm.health.gear)}%`);
    bar(e.afBar, e.afTxt, fm.health.airframe, `${Math.round(fm.health.airframe)}%`);

    e.flapsTxt.textContent = `FLAPS ${fm.flaps}`;
    const mass = Math.round(fm.mass);
    e.massTxt.textContent = `${mass} kg`;
    e.massTxt.style.color = mass > SPEC.mtow ? 'var(--bad)' : '';
    e.assistTxt.textContent = fm.assist ? 'ASSIST' : 'MANUAL';
    const ws = Math.hypot(wind.x, wind.z) * KN;
    let from = (Math.atan2(-wind.x, wind.z) * 180) / Math.PI; // direction wind blows FROM
    if (from < 0) from += 360;
    e.windTxt.textContent = `WIND ${String(Math.round(from)).padStart(3, '0')}°/${Math.round(ws)}kn`;

    const c = this.career;
    e.day.textContent = `Day ${c.day}`;
    e.clock.textContent = c.clock;
    e.money.textContent = `$${Math.round(c.money).toLocaleString()}`;
    e.money.style.color = c.money < 0 ? 'var(--bad)' : '';

    const jobsKey = c.jobs.map((j) => j.id).join(',') + Math.floor(c.totalHours * 4) + c.dogName;
    if (jobsKey !== this._jobsKey) {
      this._jobsKey = jobsKey;
      const dogLine = `<div class="job"><div>🐕 ${c.dogName}</div><div class="meta">co-pilot · 25 kg · contributes nothing</div></div>`;
      e.jobsList.innerHTML = dogLine + (c.jobs.length
        ? c.jobs.map((j) => {
          const left = j.deadline ? j.deadline - c.totalHours : null;
          const due = left === null ? '' : left > 0 ? ` · ${Math.floor(left)}h${String(Math.floor((left % 1) * 60)).padStart(2, '0')} left` : ' · LATE';
          return `<div class="job"><div>${j.kind === 'passenger' ? '🧍 ' : '📦 '}${j.title}</div><div class="meta">→ ${c.byId[j.to].name} · ${j.weight} kg · $${j.pay}${due}</div></div>`;
        }).join('')
        : '<div class="muted">No jobs aboard. Stop at a strip and press J.</div>');
    }

    // Warnings.
    const warns = [];
    if (fm.crashed) tm.stallWarning = false;
    if (tm.stallWarning) warns.push('STALL');
    if (tm.airspeed > SPEC.vne * 0.95) warns.push('OVERSPEED');
    if (fm.fuel < 15 && fm.engineRunning) warns.push('LOW FUEL');
    if (!fm.engineRunning) warns.push('ENGINE OUT');
    const w = warns.join(' · ');
    if (e.warn.textContent !== w) e.warn.textContent = w;

    this._drawMinimap(fm);
  }

  // --- Maps -----------------------------------------------------------------

  _renderMapBase(px) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = px;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(px, px);
    const t = this.world.terrain;
    for (let j = 0; j < px; j++) {
      for (let i = 0; i < px; i++) {
        const x = (i / px - 0.5) * WORLD_SIZE;
        const z = (j / px - 0.5) * WORLD_SIZE;
        const h = t.heightAt(x, z);
        const hl = t.heightAt(x - 20, z - 20);
        const shade = Math.max(-1, Math.min(1, (h - hl) / 25)) * 30;
        let r, g, b;
        if (h < WATER_LEVEL) [r, g, b] = [52, 92, 112];
        else if (h > 850) [r, g, b] = [225, 228, 232];
        else if (h > 450) [r, g, b] = [120, 112, 100];
        else [r, g, b] = [86 + h * 0.06, 112 - h * 0.02, 60];
        const k = (j * px + i) * 4;
        img.data[k] = r + shade;
        img.data[k + 1] = g + shade;
        img.data[k + 2] = b + shade;
        img.data[k + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  }

  _drawMap(ctx, size, fm, labels) {
    ctx.drawImage(this.mapBase, 0, 0, size, size);
    const toPx = (x, z) => [(x / WORLD_SIZE + 0.5) * size, (z / WORLD_SIZE + 0.5) * size];
    const targets = new Set(this.career.jobs.map((j) => j.to));
    for (const s of this.world.strips) {
      const [px, pz] = toPx(s.x, s.z);
      const len = (s.length / WORLD_SIZE) * size + 4;
      ctx.save();
      ctx.translate(px, pz);
      ctx.rotate((s.heading * Math.PI) / 180);
      ctx.fillStyle = s.home ? '#ff8a3d' : '#f4efe2';
      ctx.fillRect(-2, -len / 2, 4, len);
      ctx.restore();
      if (targets.has(s.id)) {
        ctx.strokeStyle = '#ffcc4d';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, pz, labels ? 14 : 8, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (labels) {
        ctx.font = '600 14px system-ui, sans-serif';
        ctx.fillStyle = '#000a';
        ctx.fillText(s.name, px + 11, pz + 5);
        ctx.fillStyle = '#fff';
        ctx.fillText(s.name, px + 10, pz + 4);
      }
    }
    const [px, pz] = toPx(fm.pos.x, fm.pos.z);
    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate((fm.heading * Math.PI) / 180);
    ctx.fillStyle = '#ff3b2f';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    const s = labels ? 10 : 6;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(s * 0.7, s);
    ctx.lineTo(0, s * 0.5);
    ctx.lineTo(-s * 0.7, s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  _drawMinimap(fm) {
    const cv = this.el.minimap;
    this._drawMap(cv.getContext('2d'), cv.width, fm, false);
  }

  drawBigMap(fm) {
    const cv = this.el.bigmapCanvas;
    const ctx = cv.getContext('2d');
    this._drawMap(ctx, cv.width, fm, true);
    ctx.fillStyle = '#000a';
    ctx.fillRect(0, cv.height - 30, cv.width, 30);
    ctx.fillStyle = '#fff';
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillText('N ↑   ·   orange = home   ·   yellow ring = delivery   ·   M to close', 12, cv.height - 10);
  }
}
