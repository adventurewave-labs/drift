import { DRIFT, clamp, ease, mix, driftPhrase, driftForm } from "./drift-core.mjs";

function makeProcessorSource() {
  return `
    ${clamp.toString()}
    ${ease.toString()}
    ${mix.toString()}
    ${driftPhrase.toString()}
    ${driftForm.toString()}
    const phrases = ${JSON.stringify(DRIFT.phrases)};
    const leaseFrames = Math.round(sampleRate * 0.25);
    const levelLimit = 0.20;
    const tau = Math.PI * 2;
    const tuning = [55, 82.4069, 110, 130.8128, 164.8138, 220];
    const phaseStep = tuning.map(hz => hz * tau / sampleRate);
    const smooth = 1 - Math.exp(-1 / (sampleRate * 0.023));
    const chimePitches = [440, 523.251, 329.628, 587.33, 392, 659.255, 523.251, 329.628];
    const chimeStart = 2.2;
    const chimeSpacing = 10.4;

    // These short decaying signals are keyed to session time so their echoes
    // resume at the right position and pass through the same master fade.
    function chime(age, hz) {
      if (age <= 0 || age >= 7) return 0;
      const phase = tau * hz * age + 1.8 * (1 - Math.exp(-age * 0.7));
      const shimmer = Math.sin(phase + Math.sin(phase * 1.5) * 0.44);
      return (shimmer * 0.77 + Math.sin(phase * 2.01) * 0.23) *
        ease(age / 0.82) * ease((7 - age) / 6.18);
    }

    function soften(sample) {
      const magnitude = Math.abs(sample);
      return magnitude <= 0.75 ? sample : Math.sign(sample) * (0.75 + 0.25 * Math.tanh((magnitude - 0.75) * 4));
    }

    class DriftProcessor extends AudioWorkletProcessor {
      id = -1;
      level = 0;
      wantedLevel = 0;
      current = null;
      seed = 15983;
      wind = 0;
      haze = 0;
      phase = [0, 0.2, 1.6, 0.8, 2.2, 0.5];
      chord = 0;
      air = 0;

      constructor() {
        super();
        this.port.onmessage = ({ data }) => {
          if (data.type === "start") {
            this.id = data.id;
            this.level = 0;
            this.wantedLevel = clamp(data.level, 0, 1);
            // currentTime and currentFrame refer to the same AudioContext quantum.
            // Translate the scheduled context time relative to that quantum.
            const delayFrames = Math.round((data.start - currentTime) * sampleRate);
            this.current = {
              frame: currentFrame + delayFrames,
              offset: data.offset,
              duration: data.duration,
              deadline: currentFrame + leaseFrames,
              stopped: false,
            };
            this.phase = phaseStep.map((step, i) => (data.offset * sampleRate * step + i * 0.77) % tau);
          } else if (data.id === this.id && this.current) {
            if (data.type === "stop") {
              this.current.stopped = true;
            } else if (data.type === "level") {
              this.wantedLevel = clamp(data.level, 0, 1);
            } else if (data.type === "heartbeat" && !this.current.stopped && currentFrame < this.current.deadline) {
              this.current.deadline = currentFrame + leaseFrames;
            }
          }
        };
      }

      process(inputs, outputs) {
        const run = this.current;
        if (!run) return true;
        const [left, right] = outputs[0];
        const time = run.offset + (Math.max(0, currentFrame - run.frame) / sampleRate);
        if (!run.stopped && currentFrame >= run.deadline) {
          run.stopped = true;
          this.port.postMessage({ type: "expired", id: this.id });
        }
        if (time >= run.duration) run.stopped = true;
        const preview = run.duration === ${DRIFT.preview};
        const cueTime = preview ? time * 5 : time;
        const phrase = driftPhrase(cueTime, phrases);
        const { bloom, arcs } = driftForm(cueTime);
        const chimeIndex = Math.floor((time - chimeStart) / chimeSpacing);
        const note = chimePitches[Math.max(0, chimeIndex) % chimePitches.length];
        const noteStart = chimeStart + Math.max(0, chimeIndex) * chimeSpacing;
        const chimePan = chimeIndex % 2 === 0 ? 0.22 : 0.78;
        for (let i = 0; i < left.length; i++) {
          const frame = currentFrame + i;
          if (frame < run.frame) continue;
          const delta = (frame - run.frame) / sampleRate;
          const elapsed = run.offset + delta;
          const fadeIn = ease(delta / (preview ? 1.55 : 2.6));
          const fadeOut = ease((run.duration - elapsed) / (preview ? 2.4 : 12));
          const target = run.stopped ? 0 : levelLimit * this.wantedLevel * fadeIn * fadeOut;
          this.level += (target - this.level) * smooth;
          this.chord += (phrase.layer - this.chord) * smooth;
          this.air += (phrase.air - this.air) * smooth;
          this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
          const noise = this.seed / 2147483648 - 1;
          this.wind += (noise - this.wind) * 0.025;
          this.haze += (this.wind - this.haze) * 0.075;
          const root = 0.54 * Math.sin(this.phase[0]) + 0.19 * Math.sin(this.phase[1]) + 0.08 * Math.sin(this.phase[2]);
          const upper = Math.sin(this.phase[3]) * (0.035 + this.chord * 0.065);
          const color = Math.sin(this.phase[4]) * 0.065 + Math.sin(this.phase[5]) * 0.022;
          const wash = this.haze * (0.36 + this.air * 0.25);
          const glass = tau * 329.628 * elapsed + 7.2 * Math.sin(elapsed * 0.61);
          const violet = Math.sin(glass + 0.54 * Math.sin(glass * 2));
          const warm = Math.sin(tau * 164.814 * elapsed + 4.6 * Math.sin(elapsed * 0.41));
          const sweep = (0.10 + 0.19 * bloom) * mix(violet, warm, arcs) *
            (0.68 + 0.32 * Math.sin(elapsed * 0.38));
          const pan = 0.5 + 0.39 * Math.sin(elapsed * 0.28);

          const age = elapsed - noteStart;
          const hit = chime(age, note) * (0.22 + 0.10 * (bloom - arcs));
          const echo = chime(age - 0.81, note) * 0.12;
          const tail = chime(age - 1.57, note) * 0.059;
          const near = hit + tail * 0.24;
          const far = echo + tail * 0.76;
          const bed = root * 0.78;
          const soundLeft = bed + upper * 0.55 + color + wash + sweep * (1 - pan) +
            near * (1 - chimePan) + far * chimePan;
          left[i] = soften(soundLeft) * this.level;
          if (right) {
            const soundRight = bed + upper + color * 0.56 + wash * 0.86 + sweep * pan +
              near * chimePan + far * (1 - chimePan);
            right[i] = soften(soundRight) * this.level;
          }
          for (let pitch = 0; pitch < this.phase.length; pitch++) {
            this.phase[pitch] += phaseStep[pitch];
            if (this.phase[pitch] > tau) this.phase[pitch] -= tau;
          }
        }
        if (run.stopped && this.level < 0.00004) this.current = null;
        return true;
      }
    }
    registerProcessor("drift-ambient", DriftProcessor);
  `;
}

class DriftAudio {
  context;
  #node;
  #loading;
  #onInterrupted;
  #onExpired;

  constructor({ onInterrupted, onExpired }) {
    this.#onInterrupted = onInterrupted;
    this.#onExpired = onExpired;
  }

  async enable() {
    const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioContext || !globalThis.isSecureContext) throw new Error("Audio requires a supported local browser");
    this.context ??= new AudioContext({ latencyHint: "interactive" });
    if (this.context.state !== "running") await this.context.resume();
    if (!this.#node) {
      this.#loading ??= this.#createNode().finally(() => { this.#loading = undefined; });
      await this.#loading;
    }
    if (this.context.state !== "running") throw new Error("Audio output unavailable");
  }

  async #createNode() {
    // A data module can be loaded by the offline player as well as by an HTTPS host.
    const url = "data:text/javascript;charset=utf-8," + encodeURIComponent(makeProcessorSource());
    await this.context.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(this.context, "drift-ambient", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    node.port.onmessage = ({ data }) => {
      if (data.type === "expired") this.#onExpired(data.id);
    };
    node.onprocessorerror = () => {
      node.disconnect();
      this.#node = undefined;
      // A processor name cannot be registered twice in the same context.
      const failedContext = this.context;
      this.context = undefined;
      failedContext.close().catch(() => {});
      this.#onInterrupted("Sound stopped. Resume to reconnect.");
    };
    this.context.addEventListener("statechange", () => {
      if (this.context && this.context.state !== "running") this.#onInterrupted("Sound output changed.");
    });
    this.context.addEventListener("sinkchange", () => this.#onInterrupted("Sound output changed."));
    node.connect(this.context.destination);
    this.#node = node;
  }

  clock(performanceMs = performance.now()) {
    const stamp = this.context.getOutputTimestamp?.();
    if (stamp?.performanceTime > 0) {
      const estimate = stamp.contextTime + clamp((performanceMs - stamp.performanceTime) / 1000, -0.15, 0.15);
      return clamp(estimate, 0, this.context.currentTime);
    }
    return this.context.currentTime;
  }

  send(type, id, values = {}) {
    this.#node?.port.postMessage({ type, id, ...values });
  }
}

export { DriftAudio, makeProcessorSource };
