import { DRIFT, DriftTransport } from "./drift-core.mjs";

const QUEST_HANDSETS = new Set([
  "meta-quest-touch-plus", "meta-quest-touch-plus-v2", "oculus-touch-v3", "oculus-touch-v2", "oculus-touch", "meta-quest-touch-pro",
]);

class QuestShortcuts {
  #previous = new WeakMap();

  read(sources) {
    let action;
    for (const source of sources) {
      if (source.gamepad?.mapping !== "xr-standard" || !source.profiles.some(profile => QUEST_HANDSETS.has(profile))) continue;
      const pause = Boolean(source.gamepad.buttons[4]?.pressed);
      const stop = Boolean(source.gamepad.buttons[5]?.pressed);
      const previous = this.#previous.get(source);
      this.#previous.set(source, { pause, stop });
      // A held button at session entry or after a visibility change is not a new press.
      if (!previous) continue;
      if (stop && !previous.stop) action = "stop";
      else if (pause && !previous.pause && action !== "stop") action = "toggle";
    }
    return action;
  }

  reset() {
    this.#previous = new WeakMap();
  }
}

class QuestPlayback {
  transport = new DriftTransport();
  muted = false;
  looping = false;
  lastPosition = 0;
  #audio;
  #changed;
  #allowed;
  #generation = 0;
  #lastClock = 0;
  #lastFrame = 0;
  #lastHeartbeat = 0;

  constructor(audio, allowed, changed) {
    this.#audio = audio;
    this.#allowed = allowed;
    this.#changed = changed;
  }

  async start() {
    if (!this.#allowed() || this.transport.active) return;
    const generation = ++this.#generation;
    let timeout;
    try {
      await Promise.race([
        this.#audio.enable(),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(Error("Audio startup timed out")), 3000);
        }),
      ]);
    } catch {
      if (generation === this.#generation) this.#changed("Sound is unavailable. Select Start or Resume to retry.");
      return;
    } finally {
      clearTimeout(timeout);
    }
    if (this.#generation !== generation || !this.#allowed()) return;
    const resume = this.transport.state === "paused";
    const base = this.#audio.context.currentTime + 0.05;
    if (resume) this.transport.resume(base);
    else this.transport.start(base);
    this.#schedule(base, performance.now());
    this.#changed("Drift is playing.");
  }

  #schedule(base, now) {
    this.lastPosition = this.transport.elapsed;
    this.#lastClock = base;
    this.#lastFrame = this.#lastHeartbeat = now;
    this.#audio.send("start", this.#generation, {
      start: base,
      offset: this.transport.elapsed,
      duration: DRIFT.duration,
      level: this.muted ? 0 : 0.3,
    });
  }

  toggle(allowStart = true) {
    if (this.transport.active) this.pause("Paused. Select Resume when ready.");
    else if (this.transport.state === "paused" || allowStart) void this.start();
  }

  #silence() {
    this.#audio.send("stop", this.#generation);
    this.#generation++;
  }

  pause(message = "Paused. Select Resume when ready.") {
    this.#silence();
    if (this.transport.active) {
      this.transport.pause(this.#lastClock);
      this.lastPosition = this.transport.elapsed;
      this.#changed(message);
    }
  }

  stop(message = "Drift stopped.") {
    this.#silence();
    this.transport.reset();
    this.lastPosition = 0;
    this.#changed(message);
  }

  ready() {
    this.#silence();
    this.transport.reset("ready");
    this.lastPosition = 0;
  }

  expired(id) {
    if (id === this.#generation) this.pause("Playback was interrupted. Select Resume when ready.");
  }

  setMuted(value) {
    this.muted = value;
    this.#audio.send("level", this.#generation, { level: value ? 0 : 0.3 });
  }

  frame(now) {
    if (!this.transport.active) return;
    if (!this.#allowed() || now - this.#lastFrame > 255 || this.#audio.context?.state !== "running") {
      this.pause("Playback was interrupted. Select Resume when ready.");
      return;
    }
    this.#lastFrame = now;
    const clock = Math.max(this.#lastClock, this.#audio.clock(now));
    this.#lastClock = clock;
    this.lastPosition = this.transport.position(clock);
    if (this.transport.finish(clock)) {
      if (this.looping) {
        const base = this.#audio.context.currentTime + 0.05;
        this.transport.start(base);
        this.#generation++;
        this.#schedule(base, now);
      } else {
        this.#silence();
        this.#changed("Session complete.");
      }
    } else if (now - this.#lastHeartbeat >= 65) {
      this.#audio.send("heartbeat", this.#generation);
      this.#lastHeartbeat = now;
    }
  }
}

export { QuestPlayback, QuestShortcuts };
