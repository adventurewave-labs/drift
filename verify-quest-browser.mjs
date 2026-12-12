import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const receive = await fetch("https://esm.sh/iwer@2.9.2/es2022/iwer.bundle.mjs");
assert.ok(receive.ok);
const emulator = Buffer.from(await receive.arrayBuffer());
assert.equal(createHash("sha256").update(emulator).digest("hex"), "3e434f67b1356ea7f0d5da65c549871608adbacd4c02c00bce7ef3a01e2cfd9e");
const app = await readFile(new URL("quest/index.html", import.meta.url), "utf8");
const testBrowser = `
  await import('/emulator.mjs').then(({XRDevice, metaQuest3}) => {
    const device = new XRDevice(metaQuest3);
    device.installRuntime({ forceInstall: true, polyfillLayers: false });
    device.stereoEnabled = true;
    device.position.set(0, 1.25, 0);
    device.controllers.right.connected = true;
    window.testDevice = device;
  });
  const Worklet = globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode = class extends Worklet {
    constructor(context,...args) {
      super(context,...args);
      window.testAnalyser = context.createAnalyser();
      this.connect(window.testAnalyser);
    }
  };
  let paintedEyes = new Set();
  const spyDraw = XRWebGLLayer.prototype.getViewport;
  XRWebGLLayer.prototype.getViewport = function(view) {
    paintedEyes.add(view.eye);
    return spyDraw.call(this, view);
  };
`;
const testHook = `
  window.testDrift = {
    snapshot: () => ({
      active: Boolean(session), tracking, state: playback.transport.state,
      position: playback.lastPosition, eyes: [...paintedEyes], tip,
      origin: anchor?.center, still, muted: playback.muted, looping: playback.looping, status: status.textContent,
    }),
    aim: id => new Promise((resolve, reject) => {
      const control = testDevice.controllers.right;
      const button = BUTTONS.find(button => button.id === id);
      const x = PANEL.left + PANEL.width * (button.x + button.w / 2) / PANEL_WIDTH;
      const y = PANEL.top - PANEL.height * (button.y + button.h / 2) / PANEL_HEIGHT;
      control.quaternion.set(0, 0, 0, 1);
      control.position.set(anchor.center[0] + x, anchor.center[1] + y, anchor.center[2] + 1.5);
      session.requestAnimationFrame((_,frame) => {
        const pose = frame.getPose(control.inputSource.targetRaySpace, space);
        if (!pose) return reject(Error('Controller ray not available'));
        const m = pose.transform.matrix;
        const length = (anchor.center[2] - m[14]) / -m[10];
        const missX = m[12] - length * m[8] - (anchor.center[0] + x);
        const missY = m[13] - length * m[9] - (anchor.center[1] + y);
        control.position.set(control.position.x - missX, control.position.y - missY, control.position.z);
        resolve();
      });
    }),
    signal: () => {
      if (!window.testAnalyser) return null;
      const windowSamples = new Float32Array(2048);
      testAnalyser.getFloatTimeDomainData(windowSamples);
      return Math.sqrt(windowSamples.reduce((sum,x)=>sum+x*x,0)/windowSamples.length);
    },
  };
`;
const emulated = app.replace('<script type="module">', '<script type="module">\n' + testBrowser)
  .replace("void checkSupport();", "void checkSupport();\n" + testHook);
const server = createServer((req, res) => {
  if (req.url === "/emulator.mjs") res.writeHead(200, {"Content-Type":"text/javascript"}).end(emulator);
  else if (req.url === "/test") res.writeHead(200, {"Content-Type":"text/html"}).end(emulated);
  else if (req.url === "/") res.writeHead(200, {"Content-Type":"text/html"}).end(app);
  else res.writeHead(404).end();
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;

const profile = await mkdtemp(join(tmpdir(), "drift-quest-chrome-"));
const chrome = spawn(process.argv[2], [
  "--headless=new", "--remote-debugging-pipe", "--no-first-run", "--disable-background-networking",
  "--enable-unsafe-swiftshader", "--force-device-scale-factor=1", "--user-data-dir=" + profile,
], {stdio:["ignore","ignore","ignore","pipe","pipe"]});
const exited = new Promise(resolve => { chrome.once("exit", resolve); chrome.once("error", resolve); });
let packetBuffer = "";
let id = 0, sessionId;
const waiting = new Map();
const errors = [];
chrome.stdio[4].on("data", chunk => {
  packetBuffer += chunk.toString();
  let end;
  while ((end = packetBuffer.indexOf("\0")) >= 0) {
    const message = JSON.parse(packetBuffer.slice(0, end));
    packetBuffer = packetBuffer.slice(end + 1);
    waiting.get(message.id)?.(message);
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.text);
  }
});

function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const token = ++id;
    const timer = setTimeout(() => reject(Error(method + " timed out")), 9000);
    waiting.set(token, message => {
      waiting.delete(token);
      clearTimeout(timer);
      if (message.error) reject(Error(message.error.message));
      else resolve(message.result);
    });
    chrome.stdio[3].write(JSON.stringify({ id:token, sessionId, method, params }) + "\0");
  });
}

async function evaluate(expression) {
  const { result, exceptionDetails } = await cdp("Runtime.evaluate", {
    expression, returnByValue: true, awaitPromise: true, userGesture: true,
  });
  assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
  return result.value;
}

async function until(expression, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await wait(55);
  }
  assert.fail(expression + "\n" + await evaluate("JSON.stringify(window.testDrift?.snapshot() ?? document.body.innerText)"));
}

async function press(id) {
  const name = JSON.stringify(id);
  await evaluate(`testDevice.controllers.right.updateButtonValue(${name}, 1)`);
  await wait(155);
  await evaluate(`testDevice.controllers.right.updateButtonValue(${name}, 0)`);
  await wait(155);
}

async function aim(id) {
  await evaluate(`testDrift.aim(${JSON.stringify(id)})`);
  await wait(90);
}

try {
  const { targetId } = await cdp("Target.createTarget", { url:"about:blank" });
  ({ sessionId } = await cdp("Target.attachToTarget", { targetId, flatten:true }));
  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Emulation.setDeviceMetricsOverride",{width:1280,height:820,deviceScaleFactor:1,mobile:false});
  await cdp("Page.navigate",{url:origin});
  await until("document.getElementById('status')?.textContent.includes('Immersive VR is unavailable')");
  const { data } = await cdp("Page.captureScreenshot",{format:"png"});
  await writeFile(new URL("quest-launcher.png", import.meta.url), Buffer.from(data,"base64"));
  await cdp("Page.navigate",{url:origin + "/test"});
  await until("document.getElementById('enter')?.disabled === false");
  await evaluate("document.getElementById('enter').click()");
  await until("window.testDrift?.snapshot().tracking");
  await until("testDrift.snapshot().eyes.length === 2");
  assert.equal(await evaluate("testDrift.snapshot().state"),"ready");
  await wait(280);
  assert.ok(await evaluate("testDrift.signal()") < .0001);
  const { data: seated } = await cdp("Page.captureScreenshot",{format:"png"});
  await writeFile(new URL("quest-seated.png", import.meta.url), Buffer.from(seated,"base64"));

  const anchor = await evaluate("testDrift.snapshot().origin");
  await evaluate("testDevice.position.set(.22,1.25,0)");
  await wait(120);
  assert.deepEqual(await evaluate("testDrift.snapshot().origin"), anchor);
  await aim("toggle");
  const started = Date.now();
  await press("trigger");
  await until("testDrift.snapshot().state === 'playing'");
  if (process.argv.includes("--full")) {
    console.log("IWER Quest 3: unaccelerated Drift session started.");
    for (;;) {
      const sample = await evaluate("testDrift.snapshot()");
      if (sample.state === "complete") {
        const elapsed = Date.now() - started;
        assert.ok(elapsed >= 179500 && elapsed < 182500);
        assert.equal(sample.position, 180);
        assert.ok(await evaluate("testDrift.signal()") < .001);
        assert.deepEqual(errors, []);
        console.log("IWER Quest 3: completed silently at", elapsed, "ms");
        break;
      }
      assert.equal(sample.state, "playing", JSON.stringify(sample));
      assert.ok(Date.now() - started < 183000, "The three-minute run did not complete.");
      await wait(390);
    }
  } else {
  await wait(1600);
  assert.ok(await evaluate("testDrift.signal()") > .002);
  await press("a-button");
  await until("testDrift.snapshot().state === 'paused'");
  assert.ok(await evaluate("testDrift.signal()") < .001);
  const position = await evaluate("testDrift.snapshot().position");
  await press("a-button");
  await until("testDrift.snapshot().state === 'playing'");
  await wait(1000);
  assert.ok(await evaluate("testDrift.snapshot().position") > position + 0.2);
  assert.ok(await evaluate("testDrift.signal()") > .002, "resuming an existing AudioContext must restore Quest audio");
  await evaluate("testDevice.updateVisibilityState('visible-blurred')");
  await until("testDrift.snapshot().state === 'paused'");
  await evaluate("testDevice.updateVisibilityState('visible')");
  await wait(300);
  assert.equal(await evaluate("testDrift.snapshot().state"), "paused");
  assert.ok(await evaluate("testDrift.signal()") < .001);
  await aim("toggle");
  await press("trigger");
  await until("testDrift.snapshot().state === 'playing'");
  await press("b-button");
  await until("testDrift.snapshot().state === 'stopped'");
  assert.equal(await evaluate("testDrift.snapshot().position"),0);
  assert.ok(await evaluate("testDrift.signal()") < .001);
  await aim("still");
  await press("trigger");
  assert.equal(await evaluate("testDrift.snapshot().still"),true);
  await aim("mute");
  await press("trigger");
  assert.equal(await evaluate("testDrift.snapshot().muted"),true);
  assert.equal(await evaluate("testDrift.snapshot().looping"),false);
  await aim("loop");
  await press("trigger");
  assert.equal(await evaluate("testDrift.snapshot().looping"),true);
  await aim("toggle");
  await press("trigger");
  await until("testDrift.snapshot().state === 'playing'");
  await aim("stop");
  await press("trigger");
  await until("testDrift.snapshot().state === 'stopped'");
  await aim("exit");
  await press("trigger");
  await until("!testDrift.snapshot().active && !document.getElementById('enter').disabled");
  assert.ok(await evaluate("testDrift.signal()") < .001);

  await evaluate("document.getElementById('enter').click()");
  await until("testDrift.snapshot().tracking");
  await aim("toggle");
  await press("trigger");
  await until("testDrift.snapshot().state === 'playing'");
  await aim("mute");
  await press("trigger");
  await wait(900);
  assert.ok(await evaluate("testDrift.signal()") > .002);
  await evaluate("window.dispatchEvent(new Event('pagehide'))");
  await until("!testDrift.snapshot().active");
  await wait(300);
  assert.ok(await evaluate("testDrift.signal()") < .001);
  assert.deepEqual(errors, []);
  console.log("IWER Quest 3: rendered both eyes, fixed seated panel, silent entry, trigger selection, A pause/resume, B stop, blur pause, Still/Mute/Loop, exit, and page-hide silence.");
  }
} finally {
  chrome.kill();
  await exited;
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive:true, force:true, maxRetries:3 });
}
