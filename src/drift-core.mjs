const DRIFT = Object.freeze({
  id: "drift",
  version: 1,
  duration: 180,
  preview: 10,
  phrases: Object.freeze([
    Object.freeze({ at: 0, shape: 0, air: 0.18, layer: 0.06 }),
    Object.freeze({ at: 30, shape: 0.32, air: 0.4, layer: 0.35 }),
    Object.freeze({ at: 85, shape: 0.86, air: 0.62, layer: 0.72 }),
    Object.freeze({ at: 135, shape: 0.56, air: 0.43, layer: 0.45 }),
    Object.freeze({ at: 180, shape: 0.08, air: 0.18, layer: 0.08 }),
  ]),
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function ease(value) {
  const x = clamp(value, 0, 1);
  return x * x * (3 - 2 * x);
}

function mix(from, to, fraction) {
  return from + (to - from) * fraction;
}

// The audio processor and both renderers use the same authored phrase data.
function driftPhrase(seconds, phrases = DRIFT.phrases) {
  const time = clamp(seconds, 0, phrases.at(-1).at);
  const next = phrases.findIndex(phrase => phrase.at >= time);
  if (next <= 0) return phrases[0];
  const from = phrases[next - 1];
  const to = phrases[next];
  const fraction = ease((time - from.at) / (to.at - from.at));
  return {
    shape: mix(from.shape, to.shape, fraction),
    air: mix(from.air, to.air, fraction),
    layer: mix(from.layer, to.layer, fraction),
  };
}

class DriftTransport {
  state = "ready";
  elapsed = 0;
  startedAt = 0;

  get active() {
    return this.state === "playing" || this.state === "preview";
  }

  get duration() {
    return this.state === "preview" ? DRIFT.preview : DRIFT.duration;
  }

  start(clockTime, preview = false) {
    this.state = preview ? "preview" : "playing";
    this.elapsed = 0;
    this.startedAt = clockTime;
  }

  position(clockTime) {
    const current = this.active ? this.elapsed + Math.max(0, clockTime - this.startedAt) : this.elapsed;
    return clamp(current, 0, this.duration);
  }

  pause(clockTime) {
    if (this.state === "preview") {
      this.reset("ready");
      return;
    }
    if (this.state !== "playing") return;
    this.elapsed = this.position(clockTime);
    this.state = this.elapsed >= DRIFT.duration ? "complete" : "paused";
  }

  resume(clockTime) {
    if (this.state !== "paused") return;
    this.startedAt = clockTime;
    this.state = "playing";
  }

  finish(clockTime) {
    if (!this.active || this.position(clockTime) < this.duration) return false;
    const preview = this.state === "preview";
    this.reset(preview ? "ready" : "complete");
    if (!preview) this.elapsed = DRIFT.duration;
    return true;
  }

  reset(state = "stopped") {
    this.state = state;
    this.elapsed = 0;
    this.startedAt = 0;
  }
}

// All drawing is canvas-only. A future XR layer can render this exact canvas on a fixed panel.
class DriftScene {
  #canvas;
  #paint;
  #background;
  #points;
  #section = new Float32Array(101 * 3);

  constructor(canvas) {
    this.#canvas = canvas;
    this.#paint = canvas.getContext("2d", { alpha: false });
    if (!this.#paint) throw new Error("Canvas unavailable");
    this.#background = canvas.ownerDocument.createElement("canvas");
    let seed = 7491133;
    const next = () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    this.#points = Array.from({ length: 420 }, () => [next(), next(), next(), next()]);
  }

  resize(width, height, devicePixelRatio) {
    if (width < 1 || height < 1) return;
    const ratio = Math.min(devicePixelRatio, 2.5, 3840 / width, 2160 / height);
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (this.#canvas.width === pixelWidth && this.#canvas.height === pixelHeight) return;
    this.#canvas.width = this.#background.width = pixelWidth;
    this.#canvas.height = this.#background.height = pixelHeight;
    this.#paintBackground(this.#background.getContext("2d"));
  }

  #paintBackground(paint) {
    const { width, height } = this.#canvas;
    const base = paint.createLinearGradient(0, 0, width, height);
    base.addColorStop(0, "#11182b");
    base.addColorStop(0.48, "#151d35");
    base.addColorStop(1, "#101627");
    paint.fillStyle = base;
    paint.fillRect(0, 0, width, height);
    const halo = paint.createRadialGradient(width * 0.66, height * 0.37, 0, width * 0.66, height * 0.37, Math.max(width, height) * 0.62);
    halo.addColorStop(0, "rgba(92,108,167,.15)");
    halo.addColorStop(1, "rgba(15,21,38,0)");
    paint.fillStyle = halo;
    paint.fillRect(0, 0, width, height);

    for (const [x, y, size, light] of this.#points) {
      const alpha = 0.04 + light * light * 0.27;
      paint.fillStyle = `rgba(173,200,224,${alpha})`;
      const dot = height * (size < 0.96 ? 0.0011 : 0.0022);
      paint.fillRect(x * width, y * height, dot, dot);
    }

    // A fixed arc places the ribbons against a wide, silent horizon.
    paint.beginPath();
    paint.ellipse(width * 0.58, height * 0.53, width * 0.37, height * 0.33, -0.18, 0.05, Math.PI * 1.5);
    paint.strokeStyle = "rgba(143,169,215,.15)";
    paint.lineWidth = Math.max(1, height * 0.0012);
    paint.stroke();
  }

  render(seconds, strength = 0.5) {
    const paint = this.#paint;
    const { width, height } = this.#canvas;
    if (!this.#background.width) return;
    const time = clamp(seconds, 0, DRIFT.duration);
    const phrase = driftPhrase(time);
    const swing = 0.54 + 0.46 * clamp(strength, 0, 1);
    // Move the ribbons immediately. The geometry phase takes about 70 seconds per cycle.
    const phase = 0.09 * time;
    paint.drawImage(this.#background, 0, 0);
    const layers = [
      { lane: -0.17, tilt: 0.69, width: 0.10, base: [73, 111, 166], edge: [110, 156, 191], opacity: 0.21, offset: 1.4 },
      { lane: 0.12, tilt: 0.57, width: 0.16, base: [133, 92, 165], edge: [160, 131, 203], opacity: 0.31, offset: 2.7 },
      { lane: -0.01, tilt: 0.72, width: 0.17, base: [54, 151, 155], edge: [133, 196, 193], opacity: 0.49, offset: 0 },
      { lane: 0.055, tilt: 0.43, width: 0.08, base: [87, 104, 175], edge: [155, 155, 210], opacity: 0.24, offset: 0.72 },
    ];

    for (const layer of layers) this.#drawRibbon(layer, width, height, phase, phrase.shape, swing);
  }

  #drawRibbon(layer, width, height, phase, shape, swing) {
    const paint = this.#paint;
    const section = this.#section;
    const { lane, tilt, base, edge, opacity, offset } = layer;
    for (let index = 0; index <= 100; index++) {
      const u = index / 100;
      const s = Math.sin(Math.PI * u);
      const fold = u * 6.4 + offset;
      const curve = 0.61 - tilt * (u - 0.32)
        + lane * (0.58 + s * 0.42)
        + s * swing * (0.139 * Math.sin(fold + phase) + (0.035 + shape * 0.018) * Math.sin(u * 13.2 - phase * 0.67 + offset));
      section[index * 3] = width * (0.055 + u * 0.89);
      section[index * 3 + 1] = height * curve;
      section[index * 3 + 2] = height * layer.width * s ** 1.12
        * (0.54 + 0.35 * Math.sin(fold * 0.8 + phase + 0.6) ** 2);
    }

    const trace = (fraction, reverse = false, move = true) => {
      for (let step = 0; step <= 100; step++) {
        const index = (reverse ? 100 - step : step) * 3;
        const x = section[index];
        const y = section[index + 1] + section[index + 2] * fraction;
        if (step === 0 && move) paint.moveTo(x, y);
        else paint.lineTo(x, y);
      }
    };

    // Translucent overlapping layers and low-contrast edge lighting.
    const pigment = paint.createLinearGradient(width * 0.07, height, width * 0.96, 0);
    pigment.addColorStop(0, `rgba(${base.join(",")},0)`);
    pigment.addColorStop(0.32, `rgba(${base.join(",")},${opacity * 0.56})`);
    pigment.addColorStop(0.69, `rgba(${edge.join(",")},${opacity})`);
    pigment.addColorStop(1, `rgba(${edge.join(",")},0)`);
    paint.beginPath();
    trace(-1.03);
    trace(1.03, true, false);
    paint.closePath();
    paint.fillStyle = pigment;
    paint.fill();

    const sheen = paint.createLinearGradient(width * 0.055, height * 0.65, width * 0.945, height * 0.38);
    sheen.addColorStop(0, `rgba(${edge.join(",")},0)`);
    sheen.addColorStop(0.35, `rgba(${edge.join(",")},${opacity * 0.26})`);
    sheen.addColorStop(0.62, `rgba(${edge.join(",")},${opacity * 0.75})`);
    sheen.addColorStop(1, `rgba(${edge.join(",")},0)`);
    paint.strokeStyle = sheen;
    for (let strand = 0; strand < 8; strand++) {
      const level = strand / 7;
      paint.beginPath();
      trace(-1 + level ** 1.38 * 2);
      paint.lineWidth = Math.max(0.7, height * (strand === 0 ? 0.002 : 0.0010));
      paint.stroke();
    }
  }
}

export { DRIFT, DriftTransport, DriftScene, clamp, ease, mix, driftPhrase };
