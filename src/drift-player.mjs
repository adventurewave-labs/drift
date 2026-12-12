import { DRIFT, DriftTransport, DriftScene } from "./drift-core.mjs";
import { DriftAudio } from "./drift-audio.mjs";

const byId = id => document.getElementById(id);
const stage = byId("stage");
const canvas = byId("scene");
const main = byId("main-action");
const previewButton = byId("preview");
const stopButton = byId("stop");
const fullscreenButton = byId("fullscreen");
const pattern = byId("visual-pattern");
const strength = byId("strength");
const volume = byId("volume");
const muteButton = byId("mute");
const loopOption = byId("loop");
const progress = byId("progress");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const transport = new DriftTransport();

if (pattern) {
  const requestedPattern = new URLSearchParams(location.search).get("visual");
  const validPattern = Array.from(pattern.options).some(option => option.value === requestedPattern);
  pattern.value = validPattern ? requestedPattern : "evolving";
}

let scene;
let mode = motion.matches ? "still" : "motion";
let muted = false;
let loading = false;
let useAudioClock = false;
let audioUnavailable = false;
let runId = 0;
let frameId = 0;
let lastFrame = 0;
let lastHeartbeat = 0;
let lastClock = 0;
let drawAt = 0;
let shownSecond = -1;
let wasFullscreen = false;

const audio = new DriftAudio({
  onInterrupted: reason => interrupt(reason),
  onExpired: id => {
    if (id === runId) interrupt("Playback was interrupted. Resume when ready.");
  },
});

try {
  scene = new DriftScene(canvas);
} catch {
  mode = "audio";
  byId("fallback-label").textContent = "Visuals unavailable";
  for (const option of document.querySelectorAll('[name="mode"]:not([value="audio"])')) option.disabled = true;
}

function clock(performanceMs = performance.now()) {
  if (!useAudioClock) return performanceMs / 1000;
  return audio.context ? audio.clock(performanceMs) : lastClock;
}

function format(seconds) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function notify(message) {
  if (byId("message").textContent !== message) byId("message").textContent = message;
}

function showProgress(seconds, force = false) {
  progress.max = transport.duration;
  progress.value = seconds;
  const whole = Math.floor(seconds);
  if (whole !== shownSecond || force) {
    shownSecond = whole;
    byId("elapsed").textContent = format(seconds);
    byId("duration").textContent = format(transport.duration);
  }
}

function draw() {
  if (scene && mode !== "audio") scene.render(drawAt, Number(strength.value) / 100, pattern?.value);
}

function setMode(next) {
  mode = scene ? next : "audio";
  stage.dataset.mode = mode;
  byId("scene-fallback").hidden = mode !== "audio";
  byId("enable-motion").hidden = mode !== "still";
  if (pattern) pattern.disabled = mode === "audio";
  strength.disabled = mode === "audio";
  document.querySelector(`[name="mode"][value="${mode}"]`).checked = true;
  draw();
  if (mode === "audio" && (muted || audioUnavailable)) {
    notify(audioUnavailable
      ? "Sound is unavailable in this browser. Choose a visual mode."
      : "Audio only is selected and sound is muted.");
  }
}

function syncControls() {
  const { state } = transport;
  const label = {
    ready: "Ready", preview: "Preview", playing: "Playing", paused: "Paused", stopped: "Stopped", complete: "Complete",
  }[state];
  byId("state-label").textContent = loading ? "Preparing" : label;
  byId("state").dataset.active = String(transport.active);
  main.lastElementChild.textContent = loading ? "Preparing…" : ({
    ready: "Start Drift", preview: "End preview", playing: "Pause", paused: "Resume", stopped: "Start Drift", complete: "Play again",
  })[state];
  main.firstElementChild.className = `icon ${transport.active ? "pause" : "play"}`;
  main.disabled = loading;
  previewButton.disabled = loading || transport.active || state === "paused";
  stopButton.disabled = !loading && !transport.active && state !== "paused";
  showProgress(transport.position(clock()), true);
}

function currentLevel() {
  return muted ? 0 : Number(volume.value) / 100;
}

function scheduleSound(id, startAt) {
  if (!useAudioClock) return;
  audio.send("start", id, {
    start: startAt,
    offset: transport.elapsed,
    duration: transport.duration,
    level: currentLevel(),
  });
}

async function prepareSound() {
  let timeout;
  try {
    await Promise.race([
      audio.enable(),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Audio startup timed out")), 3200); }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function begin({ preview = false, resume = false } = {}) {
  if (loading || (resume && transport.state !== "paused") || document.visibilityState !== "visible") return;
  loading = true;
  const expected = ++runId;
  syncControls();

  const soundReady = await prepareSound();
  if (expected !== runId) return;
  loading = false;
  audioUnavailable = !soundReady;
  if (document.visibilityState !== "visible") {
    syncControls();
    return;
  }
  if (mode === "audio" && !soundReady) {
    syncControls();
    notify(scene ? "Sound is unavailable. Choose Motion or Still to play silently." : "Sound and visuals are unavailable in this browser.");
    main.focus();
    return;
  }

  useAudioClock = soundReady;
  const startAt = soundReady ? audio.context.currentTime + 0.045 : clock();
  if (resume) transport.resume(startAt);
  else {
    transport.start(startAt, preview);
    drawAt = 0;
    draw();
  }
  scheduleSound(expected, startAt);
  lastClock = startAt;
  lastFrame = performance.now();
  lastHeartbeat = lastFrame;
  syncControls();
  notify(!soundReady
    ? "Playing with visuals only. Sound is unavailable in this browser."
    : preview ? "Preview ends automatically after 10 seconds." : "Drift is playing.");
  if (document.activeElement === document.body) main.focus();
  frameId = requestAnimationFrame(tick);
}

function endOutput() {
  cancelAnimationFrame(frameId);
  audio.send("stop", runId);
  runId++;
  loading = false;
}

function tick(timestamp) {
  if (!transport.active) return;
  if (document.visibilityState !== "visible" || timestamp - lastFrame > 260) {
    interrupt("Playback was interrupted. Resume when ready.");
    return;
  }
  const now = Math.max(lastClock, clock(timestamp));
  lastClock = now;
  lastFrame = timestamp;
  if (transport.finish(now)) {
    const previewEnded = transport.state === "ready";
    endOutput();
    if (previewEnded || !loopOption.checked) {
      syncControls();
      notify(previewEnded ? "Preview ended. Start Drift when ready." : "Session complete.");
      return;
    }
    // Reuse the running audio context and start under a fresh worklet lease.
    const startAt = useAudioClock ? audio.context.currentTime + 0.045 : now;
    transport.start(startAt);
    lastClock = startAt;
    lastHeartbeat = timestamp;
    scheduleSound(runId, startAt);
    syncControls();
  }
  const position = transport.position(lastClock);
  showProgress(position);
  if (timestamp - lastHeartbeat >= 65) {
    audio.send("heartbeat", runId);
    lastHeartbeat = timestamp;
  }
  if (mode === "motion") {
    drawAt = position;
    draw();
  }
  frameId = requestAnimationFrame(tick);
}

function pause(reason = "Paused. Resume when ready.", interrupted = false) {
  if (!transport.active) return;
  const previewEnded = transport.state === "preview";
  transport.pause(interrupted ? lastClock : clock());
  endOutput();
  syncControls();
  notify(previewEnded ? "Preview ended. Start Drift when ready." : reason);
  if (stopButton === document.activeElement && stopButton.disabled) main.focus();
}

function interrupt(reason) {
  if (transport.active) pause(reason, true);
  else if (loading) {
    endOutput();
    syncControls();
    notify("Playback was interrupted. Start when ready.");
  }
}

function stop() {
  if (!loading && !transport.active && transport.state !== "paused") return;
  const previewEnded = transport.state === "preview";
  endOutput();
  transport.reset(previewEnded ? "ready" : "stopped");
  syncControls();
  notify(previewEnded ? "Preview ended. Start Drift when ready." : "Session stopped.");
  main.focus();
}

function toggle() {
  if (loading) return;
  if (transport.active) pause();
  else void begin({ resume: transport.state === "paused" });
}

function updateSlider(input) {
  input.style.setProperty("--level", `${input.value}%`);
  byId(`${input.id}-value`).value = `${input.value}%`;
}

main.addEventListener("click", toggle);
previewButton.addEventListener("click", () => {
  main.focus();
  void begin({ preview: true });
});
stopButton.addEventListener("click", stop);
byId("enable-motion").addEventListener("click", () => {
  setMode("motion");
  main.focus({ preventScroll: true });
});
document.querySelectorAll('[name="mode"]').forEach(option => option.addEventListener("change", () => setMode(option.value)));
pattern?.addEventListener("change", draw);
strength.addEventListener("input", () => { updateSlider(strength); draw(); });
volume.addEventListener("input", () => {
  updateSlider(volume);
  audio.send("level", runId, { level: currentLevel() });
});
muteButton.addEventListener("click", () => {
  muted = !muted;
  muteButton.setAttribute("aria-pressed", String(muted));
  muteButton.textContent = muted ? "Unmute sound" : "Mute sound";
  audio.send("level", runId, { level: currentLevel() });
  if (mode === "audio") notify(muted ? "Audio only is selected and sound is muted." : "Sound unmuted.");
});
motion.addEventListener("change", event => {
  if (event.matches && mode === "motion") setMode("still");
});

function resize() {
  if (!scene) return;
  const bounds = stage.getBoundingClientRect();
  scene.resize(bounds.width, bounds.height, devicePixelRatio);
  draw();
}

new ResizeObserver(resize).observe(stage);
window.addEventListener("resize", resize);
canvas.addEventListener("contextlost", () => {
  interrupt("The display was interrupted. Resume when ready.");
  canvas.hidden = true;
  byId("scene-fallback").hidden = false;
  byId("fallback-label").textContent = "Visuals interrupted";
});
canvas.addEventListener("contextrestored", () => {
  canvas.hidden = false;
  setMode(mode);
  resize();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") interrupt("Paused while away. Resume when ready.");
});
document.addEventListener("freeze", () => interrupt("Playback was interrupted. Resume when ready."));
window.addEventListener("blur", () => interrupt("Paused while away. Resume when ready."));
window.addEventListener("pagehide", () => interrupt("Playback was interrupted. Resume when ready."));
navigator.mediaDevices?.addEventListener?.("devicechange", () => interrupt("Audio devices changed. Resume when ready."));

fullscreenButton.hidden = !document.fullscreenEnabled;
fullscreenButton.addEventListener("click", async () => {
  try {
    await stage.requestFullscreen();
  } catch {
    notify("Full screen is unavailable. Drift still works in this window.");
  }
});
document.addEventListener("fullscreenchange", () => {
  const isFullscreen = document.fullscreenElement === stage;
  if (isFullscreen) stage.focus({ preventScroll: true });
  else if (wasFullscreen) {
    interrupt("Paused after leaving full screen. Resume when ready.");
    fullscreenButton.focus({ preventScroll: true });
  }
  wasFullscreen = isFullscreen;
  resize();
});

document.addEventListener("keydown", event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === "Escape") {
    if (document.fullscreenElement === stage) void document.exitFullscreen().catch(() => {});
    else if (!wasFullscreen) stop();
    return;
  }
  if (event.code === "Space" && !event.target.closest("button, input, select, a, [contenteditable]")) {
    event.preventDefault();
    toggle();
  }
});

setMode(mode);
syncControls();
resize();
