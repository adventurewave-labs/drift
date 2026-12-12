import assert from "node:assert/strict";
import { test } from "node:test";
import { QuestPlayback, QuestShortcuts } from "./src/quest-playback.mjs";
import { PANEL, PANEL_WIDTH, PANEL_HEIGHT, BUTTONS, seatedAnchor, panelPoint, panelAction } from "./src/quest-space.mjs";

const identity = (x = 0, y = 0, z = 0) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1];

test("an upright panel is placed in front of the seated pose and each button is ray-targetable", () => {
  const origin = seatedAnchor(identity(3.1, 1.2, -0.8), 2);
  assert.deepEqual(origin.center, [3.1, 1.2, -2.8]);
  for (const button of BUTTONS) {
    const x = PANEL.left + PANEL.width * (button.x + button.w / 2) / PANEL_WIDTH;
    const y = PANEL.top - PANEL.height * (button.y + button.h / 2) / PANEL_HEIGHT;
    assert.equal(panelAction(panelPoint(identity(3.1 + x, 1.2 + y, -0.8), origin)), button.id);
  }
  assert.equal(panelPoint(identity(3.1, 1.2, -3.5), origin), null);
  assert.equal(panelPoint(identity(3.1, 1.2, -0.8), origin), null);
});

test("first valid yaw rotates the panel and its controller hit plane together", () => {
  const yawRight = [0,0,-1,0, 0,1,0,0, 1,0,0,0, 0,1.25,0,1];
  const origin = seatedAnchor(yawRight, 2);
  assert.deepEqual(origin.center, [-2, 1.25, 0]);
  const button = BUTTONS.find(button => button.id === "stop");
  const x = PANEL.left + PANEL.width * (button.x + button.w / 2) / PANEL_WIDTH;
  const y = PANEL.top - PANEL.height * (button.y + button.h / 2) / PANEL_HEIGHT;
  const controller = [...yawRight];
  controller[13] += y;
  controller[14] -= x;
  assert.equal(panelAction(panelPoint(controller, origin)), "stop");
});

test("supported controller shortcuts are edge-triggered and simultaneous Stop takes precedence", () => {
  const controller = profile => ({ profiles: [profile], gamepad: { mapping: "xr-standard",
    buttons: Array.from({length: 6}, () => ({ pressed: false })) } });
  const left = controller("meta-quest-touch-plus-v2");
  const right = controller("oculus-touch-v3");
  const other = controller("unknown");
  const controls = new QuestShortcuts();
  assert.equal(controls.read([left, right, other]), undefined);
  left.gamepad.buttons[4].pressed = true;
  right.gamepad.buttons[5].pressed = true;
  assert.equal(controls.read([left, right, other]), "stop");
  assert.equal(controls.read([left, right, other]), undefined);
  controls.reset();
  assert.equal(controls.read([left, right, other]), undefined);
  left.gamepad.buttons[4].pressed = false;
  controls.read([left, right, other]);
  left.gamepad.buttons[4].pressed = true;
  assert.equal(controls.read([left, right, other]), "toggle");
  other.gamepad.buttons[5].pressed = true;
  assert.equal(controls.read([left, right, other]), undefined);
});

test("Quest can pause, resume at the prior time, and stop on a lost frame lease", async () => {
  const messages = [];
  const context = { state: "running", currentTime: 50 };
  const audio = {
    context,
    enable: async () => {},
    clock: () => context.currentTime,
    send: (type, id, value) => messages.push({ type, id, ...value }),
  };
  let allowed = true;
  const player = new QuestPlayback(audio, () => allowed, () => {});
  player.toggle(false);
  assert.equal(player.transport.state, "ready");
  await player.start();
  assert.equal(player.transport.state, "playing");
  context.currentTime = 57;
  player.frame(performance.now());
  allowed = false;
  player.frame(performance.now());
  assert.equal(player.transport.state, "paused");
  const position = player.lastPosition;
  assert.ok(position > 6.9 && position < 7);
  allowed = true;
  await player.start();
  assert.equal(messages.at(-1).offset, position);
  assert.equal(messages.at(-1).duration, 180);
  player.frame(performance.now() + 300);
  assert.equal(player.transport.state, "paused");
  assert.equal(messages.at(-1).type, "stop");
  player.stop();
  assert.equal(player.lastPosition, 0);
});

test("Stop cancels a gesture still waiting for sound permission", async () => {
  const sent = [];
  let resolve;
  const audio = {
    enable: () => new Promise(ready => { resolve = ready; }),
    send: type => sent.push(type),
  };
  const player = new QuestPlayback(audio, () => true, () => {});
  const starting = player.start();
  player.stop();
  resolve();
  await starting;
  assert.equal(player.transport.state, "stopped");
  assert.deepEqual(sent, ["stop"]);
});

test("Loop resets the Quest timeline and audio lease, and switching it off lets playback finish", async () => {
  const messages = [];
  const context = { state: "running", currentTime: 50 };
  const audio = {
    context,
    enable: async () => {},
    clock: () => context.currentTime,
    send: (type, id, value) => messages.push({ type, id, ...value }),
  };
  const player = new QuestPlayback(audio, () => true, () => {});
  player.looping = true;
  player.setMuted(true);
  await player.start();
  const first = messages.at(-1);
  context.currentTime = first.start + 180.01;
  player.frame(performance.now());
  const second = messages.at(-1);
  assert.deepEqual(messages.at(-2), { type: "stop", id: first.id });
  assert.equal(second.type, "start");
  assert.notEqual(second.id, first.id);
  assert.equal(second.offset, 0);
  assert.equal(second.level, 0);
  assert.equal(player.lastPosition, 0);
  player.expired(first.id);
  assert.equal(player.transport.state, "playing", "a retired lease cannot pause the new run");

  player.looping = false;
  context.currentTime = second.start + 180.01;
  player.frame(performance.now());
  assert.equal(player.transport.state, "complete");
  assert.equal(player.lastPosition, 180);
  assert.deepEqual(messages.at(-1), { type: "stop", id: second.id });
});
