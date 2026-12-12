import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { DRIFT, DriftTransport, driftPhrase } from "./src/drift-core.mjs";
import { makeProcessorSource } from "./src/drift-audio.mjs";

test("monitor and XR frame clocks can sample the same bounded three-minute score", () => {
  for (const { at, shape, air, layer } of DRIFT.phrases) {
    const phrase = driftPhrase(at);
    assert.ok(Math.abs(phrase.shape - shape) < 1e-12);
    assert.ok(Math.abs(phrase.air - air) < 1e-12);
    assert.ok(Math.abs(phrase.layer - layer) < 1e-12);
  }
  assert.deepEqual(driftPhrase(-1), DRIFT.phrases[0]);
  assert.ok(Math.abs(driftPhrase(1000).shape - DRIFT.phrases.at(-1).shape) < 1e-12);
});

test("pausing and resuming preserve played time without inheriting a previous clock", () => {
  const player = new DriftTransport();
  player.start(500);
  player.pause(545);
  assert.equal(player.state, "paused");
  assert.equal(player.position(999), 45);
  player.resume(10);
  assert.equal(player.finish(144.999), false);
  assert.equal(player.finish(145), true);
  assert.equal(player.state, "complete");
  assert.equal(player.position(145), DRIFT.duration);
  player.reset();
  assert.equal(player.position(146), 0);
});

test("preview returns to silent setup instead of starting a full session", () => {
  const player = new DriftTransport();
  player.start(100, true);
  assert.equal(player.duration, 10);
  assert.equal(player.finish(109.99), false);
  assert.equal(player.finish(110), true);
  assert.equal(player.state, "ready");
  assert.equal(player.position(300), 0);
});

function workletHarness() {
  let Processor;
  const sent = [];
  const env = {
    sampleRate: 48000,
    currentFrame: 0,
    get currentTime() { return env.currentFrame / env.sampleRate; },
    AudioWorkletProcessor: class {
      port = { postMessage: message => sent.push(message) };
    },
    registerProcessor: (_, definition) => { Processor = definition; },
  };
  runInNewContext(makeProcessorSource(), env);
  const processor = new Processor();
  const message = data => processor.port.onmessage({ data });
  const block = frame => {
    env.currentFrame = frame;
    const audio = [new Float32Array(128), new Float32Array(128)];
    processor.process([], [audio]);
    return audio;
  };
  return { env, sent, message, block };
}

const blockPeak = audio => Math.max(...audio.flatMap(channel => Array.from(channel, Math.abs)));

test("an expired audio run stays silent until a new run is scheduled on the existing context", () => {
  const { env, sent, message, block } = workletHarness();
  message({ type: "start", id: 1, start: 0, offset: 0, duration: 180, level: 1 });
  let peak = 0;
  for (let frame = 0; frame < 144000; frame += 128) {
    if (frame < 120000 && frame % 3072 === 0) {
      env.currentFrame = frame;
      message({ type: "heartbeat", id: 1 });
    }
    peak = Math.max(peak, blockPeak(block(frame)));
  }
  assert.ok(peak > 0.06 && peak <= 0.200001);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "expired");
  message({ type: "heartbeat", id: 1 });
  assert.equal(blockPeak(block(150000)), 0);

  const restartFrame = 220 * env.sampleRate;
  env.currentFrame = restartFrame;
  message({ type: "start", id: 2, start: env.currentTime + 0.05, offset: 86, duration: 180, level: 0.3 });
  assert.equal(blockPeak(block(restartFrame)), 0, "no sound before the scheduled context time");
  let resumedPeak = 0;
  for (let delta = 128; delta < 120000; delta += 128) {
    env.currentFrame = restartFrame + delta;
    if (delta % 3072 === 0) message({ type: "heartbeat", id: 2 });
    resumedPeak = Math.max(resumedPeak, blockPeak(block(env.currentFrame)));
  }
  assert.ok(resumedPeak > 0.02 && resumedPeak <= 0.200001, "the resumed run produces audio");
  assert.equal(sent.length, 1, "the previous run's expiration did not carry over");
});

test("the middle soundscape has audible stereo detail and fades to silence at the boundary", () => {
  const { env, message, block } = workletHarness();
  message({ type: "start", id: 1, start: 0, offset: 84, duration: 180, level: 1 });
  let sidePower = 0;
  let count = 0;
  let peak = 0;
  for (let frame = 0; frame < env.sampleRate * 3.5; frame += 128) {
    env.currentFrame = frame;
    if (frame % 3072 === 0) message({ type: "heartbeat", id: 1 });
    const audio = block(frame);
    if (frame < env.sampleRate * 2.65) continue;
    for (let i = 0; i < audio[0].length; i++) sidePower += (audio[0][i] - audio[1][i]) ** 2;
    count += audio[0].length;
    peak = Math.max(peak, blockPeak(audio));
  }
  assert.ok(Math.sqrt(sidePower / count) > 0.02, "the sweep and chimes create stereo separation");
  assert.ok(peak > 0.09 && peak < 0.2, "the combined mix leaves headroom");

  const restart = env.sampleRate * 4;
  env.currentFrame = restart;
  message({ type: "start", id: 2, start: 4, offset: 176, duration: 180, level: 1 });
  let fadingPeak = 0;
  let tailPeak = 0;
  let closingPeak = 0;
  for (let delta = 0; delta < env.sampleRate * 4.2; delta += 128) {
    env.currentFrame = restart + delta;
    if (delta % 3072 === 0) message({ type: "heartbeat", id: 2 });
    closingPeak = blockPeak(block(env.currentFrame));
    if (delta >= env.sampleRate * 2 && delta < env.sampleRate * 2.5) {
      fadingPeak = Math.max(fadingPeak, closingPeak);
    }
    if (delta >= env.sampleRate * 3.2 && delta < env.sampleRate * 3.4) {
      tailPeak = Math.max(tailPeak, closingPeak);
    }
  }
  assert.ok(fadingPeak > 0.001, "the final phrase still produces audio at 2:58");
  assert.ok(tailPeak > 0.0004 && tailPeak < fadingPeak, "the ending grows quieter before it reaches silence");
  assert.ok(closingPeak < 0.00004, "the final notes and echoes fall below the worklet's silence threshold");
});
