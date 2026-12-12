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

test("the audio lease expires, fades out, and cannot be restored by a delayed heartbeat", () => {
  let Processor;
  const sent = [];
  const env = {
    sampleRate: 48000,
    currentFrame: 0,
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
    return Math.max(...audio.flatMap(channel => Array.from(channel, Math.abs)));
  };

  message({ type: "start", id: 1, start: 0, offset: 0, duration: 180, level: 1 });
  let peak = 0;
  for (let frame = 0; frame < 144000; frame += 128) {
    if (frame < 120000 && frame % 3072 === 0) {
      env.currentFrame = frame;
      message({ type: "heartbeat", id: 1 });
    }
    peak = Math.max(peak, block(frame));
  }
  assert.ok(peak > 0.06 && peak <= 0.200001);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "expired");
  message({ type: "heartbeat", id: 1 });
  assert.equal(block(150000), 0);
});
