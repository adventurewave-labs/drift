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

function driftForm(time) {
  return {
    bloom: ease((time - 35) / 38),
    arcs: ease((time - 104) / 36),
  };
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

const driftPalettes = [
  // Time, shadow, body, rim, reflection.
  [0, [32, 81, 112], [66, 181, 181], [161, 222, 210], [103, 139, 214]],
  [47, [39, 63, 129], [80, 128, 212], [150, 193, 238], [117, 194, 201]],
  [87, [64, 47, 124], [145, 101, 203], [207, 168, 231], [104, 145, 228]],
  [120, [78, 47, 107], [188, 107, 158], [239, 172, 201], [126, 134, 216]],
  [153, [99, 54, 71], [211, 126, 92], [240, 181, 132], [106, 163, 202]],
  [180, [56, 57, 105], [169, 116, 153], [224, 163, 145], [99, 158, 196]],
];

const driftLooks = new Map([
  ["ribbons", { bloom: 0, arcs: 0, from: 0, to: 47 }],
  ["bloom", { bloom: 1, arcs: 0, from: 87, to: 120 }],
  ["arcs", { bloom: 1, arcs: 1, from: 153, to: 180 }],
]);

function driftPalette(time) {
  const next = driftPalettes.findIndex(([at]) => at >= time);
  if (next === 0) return driftPalettes[0].slice(1);
  if (next === -1) return driftPalettes.at(-1).slice(1);
  const [start, ...from] = driftPalettes[next - 1];
  const [end, ...to] = driftPalettes[next];
  const progress = ease((time - start) / (end - start));
  return from.map((color, i) => color.map((channel, j) => Math.round(mix(channel, to[i][j], progress))));
}

function driftInk(color, opacity) {
  return `rgba(${color.join(",")},${opacity})`;
}

// Both the monitor and the fixed XR panel render the same artwork on a canvas.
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

    // The stationary arc gives the moving shapes a fixed reference.
    paint.beginPath();
    paint.ellipse(width * 0.58, height * 0.53, width * 0.37, height * 0.33, -0.18, 0.05, Math.PI * 1.5);
    paint.strokeStyle = "rgba(143,169,215,.15)";
    paint.lineWidth = Math.max(1, height * 0.0012);
    paint.stroke();
  }

  render(seconds, strength = 0.5, look = "evolving") {
    const paint = this.#paint;
    const { width, height } = this.#canvas;
    if (!this.#background.width) return;
    const time = clamp(seconds, 0, DRIFT.duration);
    const phrase = driftPhrase(time);
    const swing = 0.54 + 0.46 * clamp(strength, 0, 1);
    const selected = driftLooks.get(look);
    const colorAt = selected ? mix(selected.from, selected.to, time / DRIFT.duration) : time;
    const palette = driftPalette(colorAt);
    const { bloom, arcs } = selected ?? driftForm(time);
    paint.drawImage(this.#background, 0, 0);
    const haze = paint.createRadialGradient(width * 0.54, height * 0.5, 0, width * 0.54, height * 0.5, Math.max(width, height) * 0.55);
    haze.addColorStop(0, driftInk(palette[0], 0.32));
    haze.addColorStop(0.58, driftInk(palette[0], 0.12));
    haze.addColorStop(1, driftInk(palette[0], 0));
    paint.fillStyle = haze;
    paint.fillRect(0, 0, width, height);

    if (bloom < 1) {
      paint.globalAlpha = 1 - bloom;
      this.#drawCurrents(width, height, time, phrase.shape, swing, palette);
    }
    if (bloom > arcs) {
      paint.globalAlpha = bloom - arcs;
      this.#drawBloom(width, height, time, phrase.shape, swing, palette);
    }
    if (arcs > 0) {
      paint.globalAlpha = arcs;
      this.#drawArcs(width, height, time, phrase.shape, swing, palette);
    }
    if (bloom > arcs) {
      paint.globalAlpha = bloom - arcs;
      this.#drawFractal(width, height, time, swing, palette);
    }
    paint.globalAlpha = 1;
  }

  #drawCurrents(width, height, time, shape, swing, [shadow, body, rim, reflection]) {
    // Move from the first frame. A full geometry cycle takes about 70 seconds.
    const phase = 0.09 * time;
    const layers = [
      { lane: -0.18, tilt: 0.69, width: 0.13, base: shadow, edge: reflection, opacity: 0.37, offset: 1.4 },
      { lane: 0.12, tilt: 0.55, width: 0.15, base: shadow, edge: reflection, opacity: 0.44, offset: 2.7 },
      { lane: -0.025, tilt: 0.72, width: 0.19, base: body, edge: rim, opacity: 0.61, offset: 0 },
      { lane: 0.065, tilt: 0.43, width: 0.09, base: reflection, edge: body, opacity: 0.46, offset: 0.72 },
    ];
    for (const layer of layers) this.#drawRibbon(layer, width, height, phase, shape, swing);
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

  #drawBloom(width, height, time, shape, swing, [shadow, body, rim, reflection]) {
    const paint = this.#paint;
    const radius = Math.min(width * 0.42, height * 0.49);
    const cx = width * 0.51;
    const cy = height * 0.51;
    const turn = time * 0.018;
    const morph = ease((time - 65) / 48);

    for (let i = 5; i >= 0; i--) {
      const scale = 0.28 + i * 0.134;
      const twist = turn + i * 0.27;
      const tone = i % 2 === 0 ? body : reflection;
      const band = paint.createLinearGradient(cx - radius * scale, cy - radius, cx + radius * scale, cy + radius);
      band.addColorStop(0, driftInk(tone, 0.48));
      band.addColorStop(0.38, driftInk(rim, 0.44));
      band.addColorStop(0.72, driftInk(shadow, 0.28));
      band.addColorStop(1, driftInk(tone, 0.54));

      const ring = (inset, reverse) => {
        for (let step = 0; step <= 120; step++) {
          const theta = (reverse ? 120 - step : step) * Math.PI / 60;
          const petals = mix(Math.cos(4 * theta + twist), Math.cos(5 * theta + twist), morph);
          const ripple = (0.14 + shape * 0.07) * swing * petals + 0.052 * Math.sin(3 * theta - twist);
          const magnitude = radius * scale * (0.83 + ripple - inset);
          const x = cx + Math.cos(theta) * magnitude * 1.18;
          const y = cy + Math.sin(theta) * magnitude * 0.88;
          if (step === 0) paint.moveTo(x, y);
          else paint.lineTo(x, y);
        }
        paint.closePath();
      };
      paint.beginPath();
      ring(0, false);
      ring(0.16 + i * 0.008, true);
      paint.fillStyle = band;
      paint.fill("evenodd");
      paint.beginPath();
      ring(0.025, false);
      paint.strokeStyle = driftInk(rim, 0.24);
      paint.lineWidth = Math.max(1, radius * 0.004);
      paint.stroke();
    }
  }

  #drawFractal(width, height, time, swing, [, , rim, reflection]) {
    const paint = this.#paint;
    const radius = Math.min(width * 0.31, height * 0.43);
    const cx = width * 0.51;
    const cy = height * 0.51;
    const spread = 0.62 + Math.sin(time * 0.045) * 0.18 * swing;
    const glow = paint.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    glow.addColorStop(0, driftInk(reflection, 0.48));
    glow.addColorStop(0.48, driftInk(rim, 0.21));
    glow.addColorStop(1, driftInk(reflection, 0.45));

    // Each curved branch grows two smaller copies of itself from the same tip.
    function branch(x, y, direction, length, depth) {
      const dx = Math.cos(direction) * length;
      const dy = Math.sin(direction) * length;
      const bend = length * 0.24;
      paint.moveTo(x, y);
      paint.quadraticCurveTo(x + dx * 0.44 - Math.sin(direction) * bend,
        y + dy * 0.44 + Math.cos(direction) * bend, x + dx, y + dy);
      if (depth <= 1) return;
      branch(x + dx, y + dy, direction - spread, length * 0.58, depth - 1);
      branch(x + dx, y + dy, direction + spread, length * 0.58, depth - 1);
    }

    paint.beginPath();
    for (let i = 0; i < 8; i++) {
      const direction = i * Math.PI / 4 + time * 0.012;
      const distance = radius * (0.33 + 0.045 * Math.sin(time * 0.062));
      branch(cx + Math.cos(direction) * distance, cy + Math.sin(direction) * distance,
        direction + 0.28, radius * 0.37, 5);
    }
    paint.strokeStyle = glow;
    paint.lineWidth = Math.max(1, radius * 0.0038);
    paint.stroke();
  }

  #drawArcs(width, height, time, shape, swing, [shadow, body, rim, reflection]) {
    const paint = this.#paint;
    const turn = time * 0.04;

    for (let i = 5; i >= 0; i--) {
      const radiusX = width * (0.19 + i * 0.048);
      const radiusY = height * (0.23 + i * 0.039);
      const cx = width * (0.47 + i * 0.012);
      const cy = height * (0.70 - i * 0.012);
      const tone = i % 2 ? reflection : body;
      const pigment = paint.createLinearGradient(cx - radiusX, cy + radiusY * 0.2, cx + radiusX, cy - radiusY * 0.8);
      pigment.addColorStop(0, driftInk(shadow, 0));
      pigment.addColorStop(0.24, driftInk(tone, 0.53));
      pigment.addColorStop(0.56, driftInk(rim, 0.64));
      pigment.addColorStop(0.83, driftInk(tone, 0.32));
      pigment.addColorStop(1, driftInk(tone, 0));

      const trace = (fraction, reverse) => {
        for (let step = 0; step <= 100; step++) {
          const u = (reverse ? 100 - step : step) / 100;
          const a = Math.PI * (1.10 + u * 1.02);
          const taper = Math.sin(Math.PI * u);
          const undulation = (0.095 + shape * 0.035) * swing * Math.sin(a * 2.5 + turn + i * 0.43);
          const outline = 1 + taper * (undulation - fraction * 0.16);
          const x = cx + Math.cos(a) * radiusX * outline;
          const y = cy + Math.sin(a) * radiusY * outline + height * 0.17 * (u - 0.5);
          if (step === 0 && !reverse) paint.moveTo(x, y);
          else paint.lineTo(x, y);
        }
      };
      paint.beginPath();
      trace(0, false);
      trace(1, true);
      paint.closePath();
      paint.fillStyle = pigment;
      paint.fill();
      paint.beginPath();
      trace(0.08, false);
      paint.strokeStyle = pigment;
      paint.lineWidth = Math.max(1, height * 0.0016);
      paint.stroke();
    }
  }
}

export { DRIFT, DriftTransport, DriftScene, clamp, ease, mix, driftPhrase, driftForm };
