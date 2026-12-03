// The business side of bush flying: money, jobs, passengers, fuel, repairs,
// camping and the logbook. No Three.js in here, just bookkeeping.

import { makeRng } from './noise.js';
import { SPEC } from './flight.js';

const SAVE_KEY = 'thepilot.save.v1';

const CARGO = [
  { title: 'Groceries', w: [80, 180] },
  { title: 'Mail sacks', w: [30, 70] },
  { title: 'Chainsaw parts', w: [40, 90] },
  { title: 'Diesel generator', w: [150, 240] },
  { title: 'Medical supplies', w: [20, 50], urgent: true },
  { title: 'Fishing nets', w: [60, 120] },
  { title: 'Sled dog food', w: [100, 200] },
  { title: 'Coffee (critical)', w: [30, 60], urgent: true },
  { title: 'Solar panels', w: [90, 160] },
  { title: 'Survey equipment', w: [70, 130] },
  { title: 'Dynamite (land gently!)', w: [40, 80], fragile: true },
  { title: 'Fresh fish', w: [80, 150], from: ['elk'], urgent: true },
  { title: 'Rock samples', w: [120, 220], from: ['mine', 'ridge'] },
  { title: "The hermit's sourdough starter", w: [5, 10], from: ['bar'], fragile: true },
  { title: 'A very large moose antler', w: [25, 40] },
  { title: 'Spare propeller (not yours)', w: [30, 45] },
];

const PASSENGERS = [
  { name: 'Dr. Aino Kettunen', quirk: 'Geologist. Will explain every rock you fly over.' },
  { name: 'Bjørn & his dog Pancake', quirk: 'Trapper. Pancake gets airsick.' },
  { name: 'Mrs. Pemberton', quirk: 'Nervous flyer. Every bump costs you.', nervous: true },
  { name: 'The Lindqvist twins', quirk: 'Honeymooners. Very loud. Very happy.' },
  { name: 'A surveyor named Kev', quirk: 'Late for work. Again.', hurry: true },
  { name: 'Inspector Moss', quirk: 'Postal inspector. Takes notes about you.', nervous: true },
  { name: 'Old Man Ruuska', quirk: 'Has flown with your plane before. Hates what you did to it.' },
  { name: 'A film crew of one', quirk: 'Wants "a dramatic low pass". Do not.', hurry: true },
];

/** Grade a touchdown by vertical speed (m/s). */
export function gradeLanding(vs) {
  if (vs < 0.7) return { label: 'Butter', stars: 3, mood: 1 };
  if (vs < 1.5) return { label: 'Smooth', stars: 2, mood: 0.75 };
  if (vs < 2.5) return { label: 'Firm', stars: 1, mood: 0.4 };
  if (vs < 3.5) return { label: 'Hard', stars: 0, mood: 0.1 };
  return { label: 'Did we just crash?', stars: 0, mood: 0 };
}

export class Career {
  constructor(strips) {
    this.strips = strips;
    this.byId = Object.fromEntries(strips.map((s) => [s.id, s]));
    this.reset();
  }

  reset() {
    this.money = 600;
    this.kits = 1;
    this.day = 1;
    this.hour = 7.5;
    this.lastStrip = 'home';
    this.jobs = []; // accepted, on board
    this.boards = {}; // stripId -> { jobs, madeAt }
    this.stats = { deliveries: 0, flights: 0, earned: 0, crashes: 0, butter: 0 };
    this.log = [];
    this.nextId = 1;
    this.dogName = 'Rivet';
    this.addLog('Bought a battered taildragger with all my savings. It mostly flies.');
    this.addLog('The plane came with a dog. Nobody can explain this.');
  }

  get totalHours() {
    return (this.day - 1) * 24 + this.hour;
  }

  get clock() {
    const h = Math.floor(this.hour);
    const m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  advance(hours) {
    this.hour += hours;
    while (this.hour >= 24) {
      this.hour -= 24;
      this.day += 1;
      this.addLog(`${this.dogName} named Employee of the Month. Again.`);
    }
  }

  addLog(text) {
    this.log.unshift({ day: this.day, time: this.clock, text });
    if (this.log.length > 60) this.log.pop();
  }

  get payload() {
    return this.jobs.reduce((sum, j) => sum + j.weight, 0);
  }

  // --- Jobs ---------------------------------------------------------------

  distanceKm(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z) / 1000;
  }

  /** Jobs on offer at a strip; regenerated every few game hours. */
  board(stripId) {
    const b = this.boards[stripId];
    if (b && this.totalHours - b.madeAt < 5) return b.jobs;
    const rng = makeRng(Math.floor(this.totalHours * 10) + stripId.length * 977);
    const here = this.byId[stripId];
    const jobs = [];
    const count = 3 + Math.floor(rng() * 2);
    for (let i = 0; i < count; i++) {
      const others = this.strips.filter((s) => s.id !== stripId);
      const dest = others[Math.floor(rng() * others.length)];
      const dist = this.distanceKm(here, dest);
      const difficulty = 1 + 0.35 * (dest.difficulty ?? 0);
      if (rng() < 0.3) {
        const p = PASSENGERS[Math.floor(rng() * PASSENGERS.length)];
        const weight = 75 + Math.round(rng() * 40);
        const hoursAllowed = 2 + dist * 0.4 + (p.hurry ? 0 : 2);
        jobs.push({
          id: this.nextId++, kind: 'passenger', from: stripId, to: dest.id,
          title: p.name, quirk: p.quirk, nervous: !!p.nervous, weight,
          pay: Math.round((120 + dist * 45) * difficulty),
          deadline: this.totalHours + hoursAllowed,
        });
      } else {
        const pool = CARGO.filter((c) => !c.from || c.from.includes(stripId));
        const c = pool[Math.floor(rng() * pool.length)];
        const weight = Math.round(c.w[0] + rng() * (c.w[1] - c.w[0]));
        jobs.push({
          id: this.nextId++, kind: 'cargo', from: stripId, to: dest.id, title: c.title, weight,
          fragile: !!c.fragile,
          pay: Math.round((60 + dist * 28 + weight * 0.4) * difficulty * (c.urgent ? 1.3 : 1) * (c.fragile ? 1.4 : 1)),
          deadline: c.urgent ? this.totalHours + 2.5 + dist * 0.4 : null,
        });
      }
    }
    this.boards[stripId] = { jobs, madeAt: this.totalHours };
    return jobs;
  }

  accept(stripId, jobId) {
    const board = this.board(stripId);
    const i = board.findIndex((j) => j.id === jobId);
    if (i < 0) return null;
    const [job] = board.splice(i, 1);
    job.worstLanding = 0;
    this.jobs.push(job);
    return job;
  }

  /** Drop a job (cargo stays behind at this strip, no pay). */
  abandon(jobId) {
    this.jobs = this.jobs.filter((j) => j.id !== jobId);
  }

  /** Called on every touchdown so passengers and fragile cargo can judge you. */
  noteLanding(vs) {
    for (const j of this.jobs) j.worstLanding = Math.max(j.worstLanding, vs);
  }

  /** Hand over everything destined for this strip. Returns receipts. */
  deliverAt(stripId) {
    const receipts = [];
    const keep = [];
    for (const j of this.jobs) {
      if (j.to !== stripId) {
        keep.push(j);
        continue;
      }
      let pay = j.pay;
      const notes = [];
      const late = j.deadline && this.totalHours > j.deadline;
      if (late) {
        pay *= 0.5;
        notes.push('late (half pay)');
      }
      if (j.kind === 'passenger') {
        const g = gradeLanding(j.worstLanding);
        const tip = Math.round(j.pay * 0.4 * g.mood * (j.nervous ? 1.4 : 1) * (j.campedOut ? 0 : 1));
        if (tip > 0) notes.push(`tip $${tip}`);
        if (j.campedOut) notes.push('made them sleep in a tent: no tip');
        pay += tip;
      }
      if (j.fragile && j.worstLanding > 2.5) {
        pay *= 0.3;
        notes.push('arrived in "pieces"');
      }
      pay = Math.round(pay);
      this.money += pay;
      this.stats.deliveries += 1;
      this.stats.earned += pay;
      receipts.push({ job: j, pay, notes });
      this.addLog(`Delivered ${j.kind === 'passenger' ? j.title : j.title.toLowerCase()} to ${this.byId[stripId].name}. +$${pay}${notes.length ? ' (' + notes.join(', ') + ')' : ''}`);
    }
    this.jobs = keep;
    return receipts;
  }

  // --- Services -------------------------------------------------------------

  buyFuel(strip, fm, litres) {
    if (!strip.fuelPrice) return 'No fuel here.';
    const room = SPEC.maxFuel - fm.fuel;
    const affordable = this.money / strip.fuelPrice;
    const l = Math.max(0, Math.min(litres, room, affordable));
    if (l < 0.5) return room < 0.5 ? 'Tank is full.' : 'Not enough money.';
    fm.fuel += l;
    this.money -= l * strip.fuelPrice;
    return null;
  }

  static REPAIR_PRICES = { engine: 9, gear: 6, airframe: 7 };

  repairCost(fm, part) {
    return Math.ceil((100 - fm.health[part]) * Career.REPAIR_PRICES[part]);
  }

  repair(fm, part) {
    const cost = this.repairCost(fm, part);
    if (cost <= 0) return 'Already in top shape.';
    if (this.money < cost) return 'Not enough money.';
    this.money -= cost;
    fm.health[part] = 100;
    this.addLog(`Hangar fixed the ${part} for $${cost}.`);
    return null;
  }

  buyKit() {
    if (this.kits >= 3) return 'You can only carry 3 kits.';
    if (this.money < 120) return 'Not enough money.';
    this.money -= 120;
    this.kits += 1;
    return null;
  }

  /** Field repair while camping: +20% to the worst part, max 75%. */
  fieldRepair(fm) {
    if (this.kits <= 0) return 'No repair kits left.';
    const parts = Object.keys(fm.health).sort((a, b) => fm.health[a] - fm.health[b]);
    const worst = parts[0];
    if (fm.health[worst] >= 75) return 'Nothing a field repair can improve.';
    fm.health[worst] = Math.min(75, fm.health[worst] + 20);
    this.kits -= 1;
    this.addLog(`Field-repaired the ${worst} with duct tape and optimism.`);
    return null;
  }

  /** Hours until 06:00 tomorrow (or today, if it's the small hours). */
  sleepHours() {
    return this.hour < 4 ? 6 - this.hour : 30 - this.hour;
  }

  /** Bookkeeping for a night under the wing. The clock is advanced by the caller. */
  camp(where) {
    for (const j of this.jobs) if (j.kind === 'passenger') j.campedOut = true;
    this.addLog(`Camped overnight ${where}. ${this.jobs.some((j) => j.kind === 'passenger') ? 'The passengers were thrilled. (They were not.)' : `${this.dogName} hogged the sleeping bag.`}`);
  }

  // --- Saving -------------------------------------------------------------

  save(fm) {
    const data = {
      money: this.money, kits: this.kits, day: this.day, hour: this.hour,
      lastStrip: this.lastStrip, jobs: this.jobs, stats: this.stats, log: this.log,
      nextId: this.nextId, dogName: this.dogName, plane: { fuel: fm.fuel, health: fm.health },
    };
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch {
      /* private mode etc: fine, just no saving */
    }
  }

  load(fm) {
    let data = null;
    try {
      data = JSON.parse(localStorage.getItem(SAVE_KEY));
    } catch {
      data = null;
    }
    if (!data) return false;
    Object.assign(this, {
      money: data.money, kits: data.kits, day: data.day, hour: data.hour, lastStrip: data.lastStrip,
      jobs: data.jobs ?? [], stats: data.stats ?? this.stats, log: data.log ?? [], nextId: data.nextId ?? 1,
      dogName: data.dogName ?? 'Rivet',
    });
    if (!this.byId[this.lastStrip]) this.lastStrip = 'home';
    fm.fuel = data.plane.fuel;
    Object.assign(fm.health, data.plane.health);
    return true;
  }

  static wipeSave() {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {
      /* ignore */
    }
  }
}
