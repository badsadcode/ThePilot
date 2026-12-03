// The Pilot: entry point. Wires world, plane, career, HUD and the game loop.
//
// Game states:
//   start   -> title card, waiting for a click (also unlocks audio)
//   flying  -> physics running (includes taxiing and sitting on the ground)
//   panel   -> strip services / camp menu open, physics paused
//   paused  -> pause menu
//   crashed -> crash report, waiting for "continue"

import * as THREE from 'three';
import { World, STRIPS } from './world.js';
import { WATER_LEVEL, WORLD_SIZE } from './terrain.js';
import { FlightModel, SPEC } from './flight.js';
import { PlaneModel } from './planeModel.js';
import { Career, gradeLanding } from './career.js';
import { Sky } from './sky.js';
import { CameraRig } from './cameraRig.js';
import { Input, KEYS_HELP } from './input.js';
import { Hud } from './hud.js';
import { Audio } from './audio.js';
import { fbm, makeRng } from './noise.js';
import { Dog, DOG_WEIGHT } from './dog.js';
import { Campfire } from './campfire.js';

const TIME_SCALE = 30; // game seconds per real second (a day lasts 48 real minutes)
const PHYSICS_DT = 1 / 240;
const $ = (id) => document.getElementById(id);

function showError(err) {
  const el = $('error');
  el.textContent = `Something broke: ${err?.message ?? err}\n${err?.stack ?? ''}`;
  el.classList.remove('hidden');
}
window.addEventListener('error', (e) => showError(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => showError(e.reason));

// --- Setup -------------------------------------------------------------------

const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.5, 9000);

const world = new World(scene);
const sky = new Sky(scene, renderer);
const fm = new FlightModel();
const plane = new PlaneModel();
scene.add(plane.root);
plane.addSmokeTo(scene);

// Landing light, for those questionable night arrivals.
const landingLight = new THREE.SpotLight(0xfff2d0, 0, 600, 0.35, 0.5, 1.2);
landingLight.position.set(0, -0.2, -2);
landingLight.target.position.set(0, -6, -60);
plane.root.add(landingLight, landingLight.target);

const career = new Career(STRIPS);
const hadSave = career.load(fm);

// The co-pilot. Loads in the background; the game works fine without him (but why would you).
const dog = new Dog(scene, plane.root);
dog.name = career.dogName;
const campfire = new Campfire(scene);
dog.load('assets/dog.glb').then(() => {
  if (state !== 'start') dog.react('greet');
}).catch((err) => console.warn('The dog ran off:', err));
const rig = new CameraRig(camera);
const input = new Input();
input.attachCanvas(canvas);
const hud = new Hud(world, career);
const audio = new Audio();
dog.onBark = (n) => audio.bark(n);

let state = 'start';
let wind = new THREE.Vector3();
let windBase = new THREE.Vector3();
let windDay = -1;
let simTime = 0;
let wasOnGround = true;
let departedFrom = null;
let currentStrip = null;
let waitingToastShown = false;
const events = [];

function spawnAtStrip(id) {
  if (dog.ready && dog.mode !== 'seat') dog._sit(); // the co-pilot comes along
  const s = career.byId[id] ?? career.byId.home;
  const p = world.stripPoint(s, -s.length / 2 + 25, 0);
  fm.placeOnGround(world.terrain, p.x, p.z, s.heading);
  fm.engineRunning = fm.fuel > 0 && fm.health.engine > 0;
  fm.flaps = 0;
  career.lastStrip = s.id;
  departedFrom = s.id;
  wasOnGround = true;
  rig._initialised = false;
}
spawnAtStrip(career.lastStrip);

// --- Start screen ---------------------------------------------------------------

$('startControls').innerHTML = KEYS_HELP.map(([k, v]) => `<kbd>${k}</kbd><span>${v}</span>`).join('');
$('loadNote').textContent = hadSave
  ? `Welcome back. Day ${career.day}, $${Math.round(career.money)} in the biscuit tin.`
  : 'Your career saves automatically in this browser.';
$('loading').classList.add('hidden');
$('startBtn').addEventListener('click', () => {
  audio.start();
  $('start').classList.add('hidden');
  hud.show(true);
  state = 'flying';
  hud.toast(`Welcome to ${career.byId[career.lastStrip].name}. Press J for jobs.`, 'good', 5000);
  dog.react('greet');
});

// --- Wind ---------------------------------------------------------------------

function updateWind(agl) {
  if (career.day !== windDay) {
    windDay = career.day;
    const rng = makeRng(career.day * 7919);
    const dir = rng() * Math.PI * 2;
    const speed = 1 + rng() * 6; // m/s
    windBase.set(Math.cos(dir) * speed, 0, Math.sin(dir) * speed);
  }
  const gust = fbm(simTime * 0.25, 3.7, 3, 11);
  const gust2 = fbm(simTime * 0.3, 9.1, 3, 12);
  const gradient = 0.55 + 0.45 * Math.min(1, Math.max(0, agl / 80)); // calmer near the ground
  wind.copy(windBase).multiplyScalar(gradient * (1 + gust * 0.35));
  wind.x += gust2 * 1.2;
  wind.y = fbm(simTime * 0.6, 1.3, 2, 13) * 0.6 * Math.min(1, agl / 30); // light bumps aloft
}

// --- Panels: strip services, camp, pause, crash ----------------------------

function closeModal(id) {
  $(id).classList.add('hidden');
  state = 'flying';
  career.save(fm);
}

function openServices() {
  if (!fm.onGround || fm.telemetry.groundSpeed > 1) {
    hud.toast('Come to a stop first.', 'warn');
    return;
  }
  const strip = world.stripAt(fm.pos.x, fm.pos.z);
  state = 'panel';
  fm.throttle = 0;
  if (strip) {
    career.lastStrip = strip.id;
    const receipts = career.deliverAt(strip.id);
    renderServices(strip, receipts);
  } else {
    renderCamp();
  }
  $('panel').classList.remove('hidden');
}

const fmtHours = (h) => {
  const mins = Math.round(h * 60);
  return `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}`;
};

function jobCard(j, action) {
  const dest = career.byId[j.to];
  const dist = (career.distanceKm(career.byId[j.from], dest) / 1.852).toFixed(1);
  const due = j.deadline ? ` · due in ${fmtHours(Math.max(0, j.deadline - career.totalHours))}` : '';
  const flags = [j.fragile ? 'fragile' : '', j.nervous ? 'nervous flyer' : '', dest.slopeDeg ? `${dest.slopeDeg}° sloped strip` : '',
    `${dest.length} m strip`].filter(Boolean).join(' · ');
  return `<div class="jobCard">
    <div>
      <div class="title">${j.kind === 'passenger' ? '🧍' : '📦'} ${j.title}</div>
      <div class="meta">to <b>${dest.name}</b> · ${dist} nm · ${j.weight} kg${due}</div>
      <div class="meta">${j.quirk ?? ''}${j.quirk ? ' · ' : ''}${flags}</div>
    </div>
    <div><div class="pay">$${j.pay}${j.kind === 'passenger' ? '+tip' : ''}</div>${action}</div>
  </div>`;
}

function renderServices(strip, receipts = []) {
  const body = $('panelBody');
  const room = SPEC.maxFuel - fm.fuel;
  const payloadRoom = SPEC.mtow - fm.mass;
  let html = `<h2>${strip.name}</h2><p class="muted">${strip.blurb}</p>`;
  if (receipts.length) {
    html += '<h3>Delivered</h3>' + receipts.map((r) => `<p class="receipt">✔ ${r.job.title}: +$${r.pay}${r.notes.length ? ` <span class="muted">(${r.notes.join(', ')})</span>` : ''}</p>`).join('');
  }

  html += `<h3>Job board <span class="muted">· weight margin ${Math.round(payloadRoom)} kg before overweight</span></h3>`;
  const board = career.board(strip.id);
  html += board.length
    ? board.map((j) => jobCard(j, `<button data-act="accept" data-id="${j.id}">Load</button>`)).join('')
    : '<p class="muted">Nothing left on the board. Check back in a few hours.</p>';

  if (career.jobs.length) {
    html += '<h3>Aboard</h3>' + career.jobs.map((j) => jobCard(j, `<button data-act="drop" data-id="${j.id}">Unload</button>`)).join('');
  }

  html += '<h3>Services</h3><div class="btnRow">';
  if (strip.fuelPrice) {
    const fill = Math.ceil(room * strip.fuelPrice);
    html += `<button data-act="fuel" data-l="999" ${room < 0.5 ? 'disabled' : ''}>Fill up (${Math.round(room)} L, $${fill})</button>`;
    html += `<button data-act="fuel" data-l="20" ${room < 0.5 ? 'disabled' : ''}>+20 L ($${Math.ceil(20 * strip.fuelPrice)})</button>`;
    html += `<span class="muted">$${strip.fuelPrice.toFixed(2)}/L</span>`;
  } else {
    html += '<span class="muted">No fuel here. Hope you planned ahead.</span>';
  }
  html += '</div>';
  if (strip.repair) {
    html += '<div class="btnRow" style="margin-top:8px">';
    for (const part of ['engine', 'gear', 'airframe']) {
      const cost = career.repairCost(fm, part);
      html += `<button data-act="repair" data-part="${part}" ${cost <= 0 ? 'disabled' : ''}>Repair ${part} ($${cost})</button>`;
    }
    html += `<button data-act="kit" ${career.kits >= 3 ? 'disabled' : ''}>Buy repair kit ($120) · have ${career.kits}</button></div>`;
  }
  html += `<h3>Rest</h3><div class="btnRow">
    <button data-act="camp">Camp here until 06:00 (${fmtHours(career.sleepHours())})</button>
    <button data-act="field" ${career.kits <= 0 ? 'disabled' : ''}>Field repair (kit ${career.kits})</button>
  </div>`;
  html += `<h3>Logbook</h3><div class="logList">${career.log.slice(0, 12).map((l) => `<div>Day ${l.day} ${l.time} · ${l.text}</div>`).join('')}</div>`;
  html += '<div class="btnRow" style="margin-top:16px;justify-content:flex-end"><button class="primary" data-act="close">Back to the plane</button></div>';
  body.innerHTML = html;
  body.dataset.strip = strip.id;
}

function renderCamp() {
  const body = $('panelBody');
  body.dataset.strip = '';
  body.innerHTML = `<h2>Middle of nowhere</h2>
    <p class="muted">No strip, no people, just you, the plane and an alarming number of mosquitoes.</p>
    <h3>Rest</h3><div class="btnRow">
      <button data-act="camp">Pitch a tent under the wing until 06:00 (${fmtHours(career.sleepHours())})</button>
      <button data-act="field" ${career.kits <= 0 ? 'disabled' : ''}>Field repair (kit ${career.kits})</button>
    </div>
    <div class="btnRow" style="margin-top:16px;justify-content:flex-end"><button class="primary" data-act="close">Back to the plane</button></div>`;
}

$('panelBody').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const stripId = $('panelBody').dataset.strip;
  const strip = stripId ? career.byId[stripId] : null;
  let err = null;
  switch (btn.dataset.act) {
    case 'accept': {
      const job = career.accept(stripId, Number(btn.dataset.id));
      if (job) hud.toast(`${job.kind === 'passenger' ? job.title + ' climbs aboard' : job.title + ' loaded'}.`, 'good');
      break;
    }
    case 'drop':
      career.abandon(Number(btn.dataset.id));
      break;
    case 'fuel':
      err = career.buyFuel(strip, fm, Number(btn.dataset.l));
      if (!err && !fm.engineRunning && fm.health.engine > 0) fm.engineRunning = true;
      break;
    case 'repair':
      err = career.repair(fm, btn.dataset.part);
      if (!err && btn.dataset.part === 'engine' && fm.fuel > 0) fm.engineRunning = true;
      break;
    case 'kit':
      err = career.buyKit();
      break;
    case 'field':
      err = career.fieldRepair(fm);
      if (!err) hud.toast('Duct tape applied. Confidence restored (mostly).', 'good');
      break;
    case 'camp':
      startCamp(strip ? `at ${strip.name}` : 'in the wilderness');
      return;
    case 'close':
      closeModal('panel');
      return;
  }
  if (err) hud.toast(err, 'warn');
  fm.payload = career.payload + DOG_WEIGHT;
  if (strip) renderServices(strip);
  else renderCamp();
  career.save(fm);
});

// --- Camping: a short night-time scene by the fire -----------------------------

const CAMP_SECONDS = 8;
let camp = null;

function startCamp(where) {
  $('panel').classList.add('hidden');
  state = 'camping';
  const hours = career.sleepHours();
  career.camp(where);
  const firePos = new THREE.Vector3(4.5, 0, 3).applyMatrix4(plane.root.matrixWorld);
  firePos.y = world.terrain.heightAt(firePos.x, firePos.z);
  campfire.show(firePos);
  dog.startCamp(firePos, world.terrain);
  camp = { t: 0, hours, firePos };
  hud.setPrompt(`Zzz… ${dog.name} is snoring by the fire.`);
}

function updateCamp(dt) {
  const step = Math.min(dt, CAMP_SECONDS - camp.t);
  camp.t += step;
  career.advance((camp.hours * step) / CAMP_SECONDS);
  // Slow cinematic orbit around the fire.
  const a = camp.t * 0.12;
  camera.position.set(camp.firePos.x + Math.cos(a) * 14, camp.firePos.y + 5, camp.firePos.z + Math.sin(a) * 14);
  camera.lookAt(camp.firePos.x, camp.firePos.y + 1, camp.firePos.z);
  if (camp.t >= CAMP_SECONDS) {
    campfire.hide();
    dog.endCamp();
    hud.setPrompt('');
    hud.toast(`Slept ${fmtHours(camp.hours)}. Good morning! ${dog.name} is ready for work. Allegedly.`, 'good', 4500);
    camp = null;
    rig._initialised = false;
    state = 'flying';
    career.save(fm);
  }
}

function openPause() {
  state = 'paused';
  $('pauseBody').innerHTML = `<h2>Paused</h2>
    <div class="controls">${KEYS_HELP.map(([k, v]) => `<kbd>${k}</kbd><span>${v}</span>`).join('')}</div>
    <div class="btnRow">
      <button data-act="resume" class="primary">Resume</button>
      <button data-act="assist">Flight assist: ${fm.assist ? 'ON' : 'OFF'}</button>
      <button data-act="invert">Pitch keys: ${input.invertPitch ? 'inverted' : 'normal'}</button>
      <button data-act="mute">Sound: ${audio.muted ? 'off' : 'on'}</button>
      <button data-act="dogname">Rename co-pilot (${dog.name})</button>
    </div>
    <div class="btnRow" style="margin-top:10px">
      <button data-act="tow">Tow me back to ${career.byId[career.lastStrip].name} ($100)</button>
      <button data-act="wipe">Start a new career</button>
    </div>
    <h3>Stats</h3><p class="muted">Flights ${career.stats.flights} · deliveries ${career.stats.deliveries} · butter landings ${career.stats.butter} · crashes ${career.stats.crashes} · earned $${career.stats.earned}</p>`;
  $('pause').classList.remove('hidden');
}

$('pauseBody').addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act) return;
  if (act === 'resume') return closeModal('pause');
  if (act === 'assist') fm.assist = !fm.assist;
  if (act === 'invert') input.invertPitch = !input.invertPitch;
  if (act === 'mute') audio.toggleMute();
  if (act === 'dogname') {
    const name = prompt('What is your co-pilot called?', dog.name)?.trim();
    if (name) {
      const old = dog.name;
      dog.name = career.dogName = name.slice(0, 24);
      career.addLog(`${old} is now called ${dog.name}. He does not care.`);
      audio.bark(1);
    }
  }
  if (act === 'tow') {
    career.money -= 100;
    career.advance(2);
    career.addLog(`Got towed back to ${career.byId[career.lastStrip].name}. Embarrassing.`);
    spawnAtStrip(career.lastStrip);
    dog.react('greet');
    return closeModal('pause');
  }
  if (act === 'wipe') {
    if (!confirm('Wipe your save and start over?')) return;
    Career.wipeSave();
    career.reset();
    dog.name = career.dogName;
    fm.fuel = SPEC.maxFuel * 0.6;
    fm.health = { engine: 100, gear: 100, airframe: 100 };
    fm.payload = 0;
    spawnAtStrip('home');
    return closeModal('pause');
  }
  openPause();
});

function onCrash(reason) {
  state = 'crashed';
  career.stats.crashes += 1;
  const lost = career.jobs.length;
  const fee = 250;
  career.money -= fee;
  career.jobs = [];
  fm.payload = 0;
  career.addLog(`Crashed: ${reason} Recovery cost $${fee}.`);
  audio.thump(1);
  $('crashBody').innerHTML = `<h2>💥 Well, that happened.</h2>
    <p>${reason.charAt(0).toUpperCase() + reason.slice(1)}</p>
    <p class="muted">Search &amp; rescue hauled you and what's left of the plane back to Mosquito Creek.
    Recovery fee <b>$${fee}</b>.${lost ? ` ${lost} job${lost > 1 ? 's' : ''} lost.` : ''} The mechanic patched it up enough to fly. Barely.</p>
    <p class="muted">${dog.name} is fine. ${dog.name} is always fine.</p>
    <div class="btnRow" style="margin-top:14px"><button class="primary" id="crashOk">Back to the hangar</button></div>`;
  $('crash').classList.remove('hidden');
  $('crashOk').onclick = () => {
    $('crash').classList.add('hidden');
    for (const part of Object.keys(fm.health)) fm.health[part] = Math.max(25, Math.min(fm.health[part], 60));
    fm.fuel = Math.max(fm.fuel, 30);
    career.advance(6);
    spawnAtStrip('home');
    state = 'flying';
    dog.react('greet');
    career.save(fm);
  };
  career.save(fm);
}

// --- Events from the flight model ---------------------------------------------

function handleEvents() {
  for (const ev of events) {
    switch (ev.type) {
      case 'touchdown': {
        const g = gradeLanding(ev.verticalSpeed);
        const fpm = Math.round(ev.verticalSpeed * 196.85);
        hud.toast(`${'★'.repeat(g.stars)}${'☆'.repeat(3 - g.stars)} ${g.label} · ${fpm} fpm`, g.stars >= 2 ? 'good' : g.stars === 1 ? '' : 'warn');
        career.noteLanding(ev.verticalSpeed);
        if (g.stars === 3) {
          career.stats.butter += 1;
          dog.react('butter');
          hud.toast(`${dog.name} howls with approval.`, 'good');
        } else if (g.stars === 0) {
          dog.react('hard');
          if (Math.random() < 0.5) hud.toast(`${dog.name} gives you a look.`, 'warn');
        }
        audio.thump(Math.min(1, ev.verticalSpeed / 4));
        break;
      }
      case 'damage':
        hud.toast(`${ev.what}! ${ev.part} −${Math.round(ev.amount)}%`, 'bad');
        audio.thump(0.7);
        break;
      case 'engineOut':
        hud.toast(`${ev.reason}! Find somewhere flat. Now.`, 'bad', 5000);
        break;
      case 'cough':
        if (Math.random() < 0.3) hud.toast('*cough cough* The engine is not well.', 'warn');
        break;
      case 'overspeed':
        hud.toast('Overspeed! Ease off before something bends.', 'bad');
        break;
      case 'crash':
        onCrash(ev.reason);
        break;
    }
  }
  events.length = 0;
}

// --- Main loop ----------------------------------------------------------------

let last = performance.now();
let accumulator = 0;
let saveTimer = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  input.update(dt);

  if (input.tap('KeyM')) {
    $('bigmap').classList.toggle('hidden');
  }
  if (state === 'flying') {
    if (input.tap('Escape') || input.tap('KeyP')) openPause();
    else if (input.tap('KeyJ')) openServices();
  } else if (state === 'paused' && (input.tap('Escape') || input.tap('KeyP'))) {
    closeModal('pause');
  } else if (state === 'panel' && (input.tap('Escape') || input.tap('KeyJ'))) {
    closeModal('panel');
  }

  const ground = world.terrain.heightAt(fm.pos.x, fm.pos.z);
  const agl = fm.pos.y - ground;

  if (state === 'flying') {
    // Discrete controls.
    if (input.isDown('KeyR')) fm.throttle = Math.min(1, fm.throttle + dt * 0.6);
    if (input.isDown('KeyF')) fm.throttle = Math.max(0, fm.throttle - dt * 0.6);
    if (input.tap('KeyX')) {
      fm.flaps = (fm.flaps + 1) % 3;
      hud.toast(`Flaps ${fm.flaps}`, '', 1200);
    }
    if (input.tap('KeyH')) {
      fm.assist = !fm.assist;
      hud.toast(fm.assist ? 'Flight assist ON' : 'Flight assist OFF. Good luck.', '', 2000);
    }
    if (input.tap('KeyI')) {
      input.invertPitch = !input.invertPitch;
      hud.toast(input.invertPitch ? 'Pitch keys inverted' : 'Pitch keys normal', '', 1500);
    }
    if (input.tap('KeyC')) hud.toast(`Camera: ${rig.cycle()}`, '', 1200);

    updateWind(agl);
    const ctl = {
      pitch: input.axes.pitch,
      roll: input.axes.roll,
      yaw: input.axes.yaw,
      brake: input.isDown('Space', 'KeyB') ? 1 : 0,
    };
    // Parking brake: at idle and (nearly) stopped, hold position, even on slopes.
    if (fm.onGround && fm.throttle < 0.05 && fm.telemetry.groundSpeed < 1.5) ctl.brake = 1;
    const env = {
      terrain: world.terrain,
      wind,
      waterLevel: WATER_LEVEL,
      gameHoursPerSecond: TIME_SCALE / 3600,
      treeHit: (p) => world.treeHit(p),
    };
    fm.payload = career.payload + DOG_WEIGHT;
    // Nobody leaves without the co-pilot.
    const wantedThrottle = fm.throttle;
    if (!dog.aboard) {
      ctl.brake = 1;
      fm.throttle = 0;
      if (wantedThrottle > 0.05 && !waitingToastShown) {
        hud.toast(`Waiting for ${dog.name} to get in…`, '', 2000);
        waitingToastShown = true;
      }
    } else {
      waitingToastShown = false;
    }
    accumulator += dt;
    while (accumulator >= PHYSICS_DT) {
      fm.step(PHYSICS_DT, ctl, env, events);
      accumulator -= PHYSICS_DT;
      simTime += PHYSICS_DT;
    }
    fm.throttle = wantedThrottle;
    career.advance((dt * TIME_SCALE) / 3600);

    // Off the edge of the map?
    if (Math.max(Math.abs(fm.pos.x), Math.abs(fm.pos.z)) > WORLD_SIZE / 2 - 100 && !fm.crashed) {
      fm._crash('You flew off the edge of the map. Search & rescue was not amused.', events);
    }

    // Takeoff / landing bookkeeping.
    if (wasOnGround && !fm.onGround && agl > 8) {
      wasOnGround = false;
      career.stats.flights += 1;
      const from = world.stripAt(fm.pos.x, fm.pos.z) ?? (departedFrom ? career.byId[departedFrom] : null);
      if (from) career.addLog(`Departed ${from.name}${career.jobs.length ? ` with ${career.jobs.length} job${career.jobs.length > 1 ? 's' : ''}` : ''}.`);
    }
    if (!wasOnGround && fm.onGround && fm.telemetry.groundSpeed < 3) {
      wasOnGround = true;
      const s = world.stripAt(fm.pos.x, fm.pos.z);
      departedFrom = s?.id ?? null;
      if (s) {
        career.lastStrip = s.id;
        career.addLog(`Landed at ${s.name}.`);
      } else {
        career.addLog('Landed somewhere that is definitely not an airstrip.');
      }
      career.save(fm);
    }
    handleEvents();

    // Context prompt.
    currentStrip = fm.onGround ? world.stripAt(fm.pos.x, fm.pos.z) : null;
    const stopped = fm.onGround && fm.telemetry.groundSpeed < 1;
    if (stopped && currentStrip) {
      const due = career.jobs.filter((j) => j.to === currentStrip.id).length;
      hud.setPrompt(due ? `${currentStrip.name}: press J to deliver ${due} job${due > 1 ? 's' : ''}` : `${currentStrip.name}: press J for jobs & services`);
    } else if (stopped && !currentStrip) {
      hud.setPrompt('Press J to camp here');
    } else {
      hud.setPrompt('');
    }

    saveTimer += dt;
    if (saveTimer > 20) {
      saveTimer = 0;
      if (!fm.crashed) career.save(fm);
    }
  }

  if (state === 'camping') updateCamp(dt);

  // The dog lives his life in every state except the title screen.
  if (state !== 'start') {
    dog.update(dt, {
      fm,
      terrain: world.terrain,
      parked: fm.onGround && fm.telemetry.groundSpeed < 0.3 && !fm.crashed,
      wantsToGo: fm.throttle > 0.05,
    });
  }
  campfire.update(dt);

  // Visuals (run in every state so the scene stays alive behind menus).
  plane.cockpitView = rig.mode === 'cockpit';
  plane.update(fm, state === 'flying' ? dt : 0);
  if (state !== 'camping') rig.update(dt, fm, input.mouse);
  // Keep the camera out of the ground.
  const camGround = world.terrain.heightAt(camera.position.x, camera.position.z);
  if (camera.position.y < camGround + 1.2 && rig.mode !== 'cockpit') camera.position.y = camGround + 1.2;
  sky.update(career.hour, fm.pos, camera.position);
  landingLight.intensity = sky.nightness > 0.3 ? 120 : 0;
  world.update(wind, sky.nightness);
  if (state !== 'start') hud.update(fm, wind);
  if (!$('bigmap').classList.contains('hidden')) hud.drawBigMap(fm);
  audio.update(state === 'flying' ? fm : { telemetry: { rpm: 0, airspeed: 0 }, throttle: 0, coughTimer: 0 });

  renderer.render(scene, camera);
  input.endFrame();
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Debug handle for the console (and for automated screenshots).
window.thePilot = {
  fm, career, world, camera, rig, spawnAtStrip, dog,
  get state() { return state; },
  set state(v) { state = v; },
  /** Run the physics for `seconds` with fixed controls, no rendering. */
  fastForward(seconds, ctl = {}) {
    const c = { pitch: 0, roll: 0, yaw: 0, brake: 0, ...ctl };
    if (ctl.throttle !== undefined) fm.throttle = ctl.throttle;
    const env = { terrain: world.terrain, wind, waterLevel: WATER_LEVEL, gameHoursPerSecond: TIME_SCALE / 3600, treeHit: (p) => world.treeHit(p) };
    for (let t = 0; t < seconds; t += PHYSICS_DT) {
      updateWind(fm.pos.y - world.terrain.heightAt(fm.pos.x, fm.pos.z));
      fm.step(PHYSICS_DT, c, env, events);
      simTime += PHYSICS_DT;
    }
    rig._initialised = false;
    return { ...fm.telemetry, y: fm.pos.y, x: fm.pos.x, z: fm.pos.z, crashed: fm.crashReason, events: events.map((e) => e.type) };
  },
};

requestAnimationFrame(frame);
