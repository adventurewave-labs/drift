import { DriftScene } from "./drift-core.mjs";
import { DriftAudio } from "./drift-audio.mjs";
import { QuestPlayback, QuestShortcuts } from "./quest-playback.mjs";
import { panelPoint, panelAction, seatedAnchor } from "./quest-space.mjs";
import { QuestScene } from "./quest-scene.mjs";

const launch = document.getElementById("enter");
const status = document.getElementById("status");
const preview = document.getElementById("preview");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const shortcuts = new QuestShortcuts();
let supported = false;
let entering = false;
let session;
let space;
let scene;
let anchor;
let tracking = false;
let xrFrameId;
let still = reduceMotion.matches;
let artTime = 0;
let tip = "";
let canvas;

function canPlay() {
  return Boolean(session?.visibilityState === "visible" && tracking && scene);
}

const audio = new DriftAudio({
  onInterrupted: () => playback.pause("Sound changed. Select Resume."),
  onExpired: id => playback.expired(id),
});
const playback = new QuestPlayback(audio, canPlay, message => {
  tip = { playing: "Drift", stopped: "Stopped", complete: "Session complete" }[playback.transport.state] ?? message;
});

function drawPreview() {
  try {
    const art = new DriftScene(preview);
    art.resize(1280, 720, 1);
    art.render(0);
  } catch {
    preview.hidden = true;
  }
}
drawPreview();

function finishSession(ended, message) {
  if (session !== ended) return;
  playback.ready();
  if (xrFrameId !== undefined) ended.cancelAnimationFrame(xrFrameId);
  xrFrameId = undefined;
  scene?.dispose();
  scene = space = anchor = canvas = session = undefined;
  tracking = false;
  entering = false;
  shortcuts.reset();
  launch.disabled = !supported;
  status.textContent = message;
}

function end(message) {
  if (!session) return;
  const ending = session;
  playback.stop();
  finishSession(ending, message);
  return ending.end().catch(() => {});
}

function showFrame(when, frame) {
  if (frame.session !== session || !space || !scene) return;
  xrFrameId = session.requestAnimationFrame(showFrame);
  try {
    const pose = session.visibilityState === "visible" && frame.getViewerPose(space);
    if (pose && !pose.emulatedPosition && !anchor) anchor = seatedAnchor(pose.transform.matrix);
    const wasTracking = tracking;
    tracking = Boolean(pose && !pose.emulatedPosition && anchor);
    if (!tracking && wasTracking) {
      shortcuts.reset();
      playback.pause("Tracking changed. Select Resume.");
    }
    const sources = session.inputSources;
    let hover;
    let pointer;
    if (tracking) {
      const action = shortcuts.read(sources);
      if (action === "stop") playback.stop();
      else if (action === "toggle") playback.toggle(false);
      for (const source of sources) {
        const controller = frame.getPose(source.targetRaySpace, space);
        const point = controller && panelPoint(controller.transform.matrix, anchor);
        const target = panelAction(point);
        if (point && (!pointer || target && !hover)) {
          pointer = point;
          hover = target;
        }
      }
      playback.frame(performance.now());
    }

    if (!still || playback.transport.state === "stopped" || playback.transport.state === "ready") {
      artTime = playback.lastPosition;
    }
    scene.render(tracking ? pose : null, anchor, artTime, {
      position: playback.lastPosition,
      state: playback.transport.state,
      muted: playback.muted,
      looping: playback.looping,
      still,
      hover,
      pointer,
      tip,
    });
  } catch {
    void end("The immersive view was interrupted. Enter VR to try again.");
  }
}

function select(event) {
  if (!canPlay() || event.frame.session !== session) return;
  const controller = event.frame.getPose(event.inputSource.targetRaySpace, space);
  if (!controller) return;
  switch (panelAction(panelPoint(controller.transform.matrix, anchor))) {
    case "toggle": playback.toggle(); break;
    case "stop": playback.stop(); break;
    case "still": still = !still; break;
    case "mute": playback.setMuted(!playback.muted); break;
    case "loop": playback.looping = !playback.looping; break;
    case "exit": void end("You left VR. Enter again when ready."); break;
  }
}

async function enter() {
  if (entering || session || !supported) return;
  entering = true;
  launch.disabled = true;
  status.textContent = "Opening the seated view…";
  playback.ready();
  tip = "";
  artTime = 0;
  still = reduceMotion.matches;
  shortcuts.reset();

  // Unlock sound on the same trusted browser gesture, before surrendering to the XR compositor.
  void audio.enable().catch(() => {});
  let opened;
  try {
    opened = await navigator.xr.requestSession("immersive-vr");
    session = opened;
    opened.addEventListener("end", () => finishSession(opened, "You left VR. Enter again when ready."), { once: true });
    opened.addEventListener("visibilitychange", () => {
      if (opened !== session || opened.visibilityState === "visible") return;
      tracking = false;
      shortcuts.reset();
      playback.pause("Paused while away. Select Resume.");
    });
    opened.addEventListener("inputsourceschange", () => shortcuts.reset());
    opened.addEventListener("select", select);

    canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, xrCompatible: true });
    if (!gl) throw Error("WebGL 2 unavailable");
    canvas.addEventListener("webglcontextlost", () => {
      if (opened === session) void end("Graphics were interrupted. Enter VR to try again.");
    });
    const [local] = await Promise.all([opened.requestReferenceSpace("local"), gl.makeXRCompatible()]);
    if (opened !== session) return;
    space = local;
    local.addEventListener("reset", () => {
      if (opened !== session) return;
      tracking = false;
      anchor = undefined;
      shortcuts.reset();
      playback.pause("View recentered. Select Resume.");
    });

    const layer = new XRWebGLLayer(opened, gl, { alpha: false, antialias: false });
    opened.updateRenderState({ baseLayer: layer, depthNear: 0.15, depthFar: 20 });
    scene = new QuestScene(gl, layer);
    status.textContent = "VR is open. Point at Start Drift and press the trigger.";
    xrFrameId = opened.requestAnimationFrame(showFrame);
  } catch {
    const message = "Unable to enter VR. Check headset permissions and try again.";
    if (session && opened === session) void end(message);
    else if (!session && !opened) {
      entering = false;
      launch.disabled = !supported;
      status.textContent = message;
    }
  }
}

async function checkSupport() {
  if (!globalThis.isSecureContext || location.protocol === "file:") {
    status.textContent = "Open this page from an HTTPS address in Quest Browser.";
    return;
  }
  try {
    supported = Boolean(await navigator.xr?.isSessionSupported("immersive-vr"));
  } catch {
    supported = false;
  }
  launch.disabled = !supported;
  status.textContent = supported
    ? "Sit comfortably, face forward, and start with your headset volume low."
    : "Immersive VR is unavailable here. Open this HTTPS page in Quest Browser.";
}

launch.addEventListener("click", enter);
window.addEventListener("pagehide", () => { if (session) void end("You left VR."); });
reduceMotion.addEventListener("change", event => { if (event.matches) still = true; });
void checkSupport();
