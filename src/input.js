// Keyboard (and a little mouse) input. Keys become smooth -1..1 axes so a
// quick tap gives a small nudge and holding gives full deflection.

export const KEYS_HELP = [
  ['W / S', 'Nose down / nose up'],
  ['A / D', 'Roll left / right'],
  ['Q / E', 'Rudder (and tailwheel steering)'],
  ['R / F', 'Throttle up / down'],
  ['Space', 'Wheel brakes'],
  ['X', 'Flaps (0 → 1 → 2)'],
  ['J', 'Strip services: jobs, fuel, repairs, camping'],
  ['C', 'Camera: chase / cockpit / orbit'],
  ['H', 'Flight assist on / off'],
  ['I', 'Invert pitch keys'],
  ['M', 'Big map'],
  ['Esc / P', 'Pause'],
];

export class Input {
  constructor(target = window) {
    this.down = new Set();
    this.pressed = new Set(); // keys pressed since last frame (edge-triggered)
    this.axes = { pitch: 0, roll: 0, yaw: 0 };
    this.invertPitch = false;
    this.mouse = { dragging: false, dx: 0, dy: 0, wheel: 0 };

    target.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      const k = e.code;
      if (!this.down.has(k)) this.pressed.add(k);
      this.down.add(k);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(k)) e.preventDefault();
    });
    target.addEventListener('keyup', (e) => this.down.delete(e.code));
    target.addEventListener('blur', () => this.down.clear());

    const canvasEvents = (el) => {
      el.addEventListener('pointerdown', (e) => {
        this.mouse.dragging = true;
        el.setPointerCapture(e.pointerId);
      });
      el.addEventListener('pointerup', () => (this.mouse.dragging = false));
      el.addEventListener('pointermove', (e) => {
        if (!this.mouse.dragging) return;
        this.mouse.dx += e.movementX;
        this.mouse.dy += e.movementY;
      });
      el.addEventListener('wheel', (e) => {
        this.mouse.wheel += Math.sign(e.deltaY);
      }, { passive: true });
    };
    this.attachCanvas = canvasEvents;
  }

  isDown(...codes) {
    return codes.some((c) => this.down.has(c));
  }

  /** Was this key pressed this frame? Consumes the press. */
  tap(code) {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }

  endFrame() {
    this.pressed.clear();
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    this.mouse.wheel = 0;
  }

  /** Update smoothed axes. Call once per frame. */
  update(dt) {
    const axis = (neg, pos) => (this.isDown(...pos) ? 1 : 0) - (this.isDown(...neg) ? 1 : 0);
    let pitch = axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']); // S = pull = nose up
    if (this.invertPitch) pitch = -pitch;
    const targets = {
      pitch,
      roll: axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']),
      yaw: axis(['KeyQ'], ['KeyE']),
    };
    for (const k of Object.keys(targets)) {
      const t = targets[k];
      const speed = t === 0 ? 5 : 2.5; // ramp in gently, centre quickly
      const cur = this.axes[k];
      const step = speed * dt;
      this.axes[k] = cur + Math.max(-step, Math.min(step, t - cur));
    }
  }
}
