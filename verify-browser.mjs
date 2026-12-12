import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const profile = await mkdtemp(join(tmpdir(), 'drift-browser-'));
const chrome = spawn(process.argv[2], ['--headless=new','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--user-data-dir='+profile], {stdio:['ignore','ignore','ignore','pipe','pipe']});
const exited = new Promise(resolve => { chrome.once('exit',resolve); chrome.once('error',resolve); });
const jobs = new Map();
let incoming = '', id = 0, sessionId;
const errors = [], requests = [];
chrome.stdio[4].on('data', data => {
  incoming += data.toString();
  let end;
  while ((end = incoming.indexOf('\0')) >= 0) {
    const message = JSON.parse(incoming.slice(0,end));
    incoming = incoming.slice(end+1);
    jobs.get(message.id)?.(message);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
    if (message.method === 'Network.requestWillBeSent') requests.push(message.params.request.url);
  }
});
function cdp(method,params={}) {
  return new Promise((resolve,reject) => {
    const token=++id;
    const timer=setTimeout(()=>reject(new Error(method+' timed out')),8000);
    jobs.set(token,message=>{
      jobs.delete(token); clearTimeout(timer);
      if (message.error) reject(Error(message.error.message)); else resolve(message.result);
    });
    chrome.stdio[3].write(JSON.stringify({id:token,sessionId,method,params})+'\0');
  });
}
async function js(expression) {
  const {result,exceptionDetails} = await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
  assert.equal(exceptionDetails,undefined,JSON.stringify(exceptionDetails));
  return result.value;
}
const q = id => 'document.getElementById('+JSON.stringify(id)+')';
const read = id => js(q(id)+'.textContent');
async function until(id,label,timeout=6000) {
  const deadline=Date.now()+timeout;
  while (Date.now()<deadline) {
    if(await read(id)===label) return;
    await wait(75);
  }
  assert.equal(await read(id),label);
}
async function fullSession(loop = false) {
  if (loop) await js('window.driftLeaseMessages.length = 0');
  const before=Date.now();
  await click('main-action');
  await until('state-label','Playing');
  console.log('Unaccelerated full-session playback started' + (loop ? ' with Loop on' : ''));
  const deadline=before+183000;
  let previous = 0;
  while (Date.now()<deadline) {
    const [state,elapsed,message,position]=await js('[document.getElementById("state-label").textContent,document.getElementById("elapsed").textContent,document.getElementById("message").textContent,document.getElementById("progress").value]');
    if (loop && previous > 175 && position < 1) {
      assert.equal(state, 'Playing');
      const actual = Date.now() - before;
      assert.ok(actual >= 179500 && actual <= 182500, 'first repeat milliseconds ' + actual);
      const leases = await js('window.driftLeaseMessages');
      assert.deepEqual(leases.map(({type}) => type), ['start', 'stop', 'start']);
      const [initial, retired, repeated] = leases;
      assert.equal(retired.id, initial.id, 'the repeat retires the first audio run');
      assert.ok(repeated.id > retired.id, 'the repeat starts with a fresh audio run ID');
      assert.equal(repeated.offset, 0);
      assert.equal(repeated.duration, 180);
      await wait(2800);
      assert.ok(await signal() > .002, 'audio starts again from the opening');
      assert.ok(await js('document.getElementById("progress").value') > 2);
      await click('stop');
      await until('state-label', 'Stopped');
      assert.deepEqual(await js('window.driftLeaseMessages.at(-1)'), {type:'stop', id:repeated.id});
      await wait(300);
      assert.ok(await signal() < .0005, 'Stop silences a repeating session');
      console.log('Loop restarted at', actual, 'ms. Audio resumed and Stop ended playback.');
      return;
    }
    if (state==='Complete') {
      assert.equal(loop, false, 'A looping run must restart instead of completing');
      const actual=Date.now()-before;
      assert.ok(actual>=179500 && actual<=182500, 'full-session milliseconds '+actual);
      assert.equal(elapsed,'3:00'); assert.ok(await signal()<.0005);
      console.log('Completed at',actual,'ms');
      return;
    }
    assert.equal(state,'Playing',elapsed+' '+message);
    previous = position;
    await wait(210);
  }
  assert.fail('The session did not complete within the expected three-minute window');
}
async function click(id) {
  const [x,y] = await js(`(()=>{const r=${q(id)}.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  await cdp('Input.dispatchMouseEvent',{x,y,type:'mousePressed',button:'left',clickCount:1});
  await cdp('Input.dispatchMouseEvent',{x,y,type:'mouseReleased',button:'left',clickCount:1});
}
async function screenshot(name) {
  const {data} = await cdp('Page.captureScreenshot',{format:'png'});
  await writeFile(new URL(name,import.meta.url),Buffer.from(data,'base64'));
}
const signal=()=>js(`(()=>{if(!window.analyser)return null;const a=new Float32Array(2048);analyser.getFloatTimeDomainData(a);return Math.sqrt(a.reduce((s,x)=>s+x*x,0)/a.length)})()`);

async function checkVisualMotion(url) {
  await cdp('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await cdp('Page.navigate', {url});
  await until('state-label', 'Ready');
  const compareFrames = save => js(`(() => {
    const sample = document.createElement('canvas');
    sample.width = 192;
    sample.height = 108;
    const ctx = sample.getContext('2d');
    ctx.drawImage(document.getElementById('scene'), 0, 0, sample.width, sample.height);
    const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
    if (${save}) { window.driftTestFrame = pixels; return 0; }
    const previous = window.driftTestFrame;
    let changed = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.max(Math.abs(pixels[i] - previous[i]), Math.abs(pixels[i + 1] - previous[i + 1]),
        Math.abs(pixels[i + 2] - previous[i + 2])) >= 3) changed++;
    }
    return changed / (pixels.length / 4);
  })()`);

  await click('main-action');
  await until('state-label', 'Playing');
  await compareFrames(true);
  await wait(3000);
  const moved = await compareFrames(false);
  console.log('Canvas pixels that changed by at least 3 channel levels in the first 3 seconds:', moved);
  assert.ok(moved >= 0.07, 'Motion should visibly reshape the canvas at the beginning of playback');
  await cdp('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  for (let i = 0; i < 20 && await js('stage.dataset.mode') !== 'still'; i++) await wait(50);
  assert.equal(await js('stage.dataset.mode'), 'still');
  assert.equal(await js(q('enable-motion')+'.hidden'), false);
  await compareFrames(true);
  await wait(1300);
  assert.equal(await compareFrames(false), 0, 'Still mode keeps identical canvas pixels');
  assert.ok(await signal() > .002, 'Still mode keeps the soundtrack playing');

  await click('enable-motion');
  assert.equal(await js('stage.dataset.mode'), 'motion');
  assert.equal(await js(q('enable-motion')+'.hidden'), true);
  await compareFrames(true);
  await wait(3000);
  assert.ok(await compareFrames(false) > 0.04, 'Explicit opt-in restores movement during the active session');
  await click('stop');
  await until('state-label', 'Stopped');
  console.log('Verified Motion, reduced-motion Still with sound, and the explicit motion override');
}

async function checkVisualChoices(url) {
  const pattern = q('visual-pattern');
  const select = value => js(`(() => {
    const input = ${pattern};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  const frame = () => js(`(() => {
    const sample = document.createElement('canvas');
    sample.width = 96;
    sample.height = 54;
    sample.getContext('2d').drawImage(document.getElementById('scene'), 0, 0, 96, 54);
    return sample.toDataURL();
  })()`);

  const linked = new URL(url);
  linked.searchParams.delete('visual');
  await cdp('Page.navigate', {url:linked.href});
  await until('state-label', 'Ready');
  assert.equal(await js(pattern + '.value'), 'evolving');
  const opening = await frame();
  const frames = new Map();
  // Record each look at the same session time, before starting the clock.
  for (const look of ['ribbons', 'bloom', 'arcs']) {
    await select(look);
    assert.equal(await js(q('progress') + '.value'), 0);
    frames.set(look, await frame());
  }
  assert.equal(new Set(frames.values()).size, 3, 'each selection draws distinct artwork at time zero');
  frames.set('evolving', opening);
  await select('ribbons');
  assert.equal(await frame(), frames.get('ribbons'), 'returning to a look restores the same idle artwork');
  await select('arcs');
  assert.equal(await signal(), null, 'selecting artwork should be silent');

  await click('main-action');
  await until('state-label', 'Playing');
  await wait(1500);
  const before = await frame();
  await wait(350);
  assert.notEqual(await frame(), before, 'the selected pattern keeps moving');
  const position = await js(q('progress') + '.value');
  await select('bloom');
  assert.equal(await read('state-label'), 'Playing');
  const after = await js(q('progress') + '.value');
  assert.ok(after >= position && after - position < .5, 'changing pattern preserves elapsed time');
  await wait(300);
  assert.ok(await js(q('progress') + '.value') > after, 'the clock keeps running after a change');
  assert.ok(await signal() > .002, 'changing pattern preserves audio');
  await click('stop');
  await until('state-label', 'Stopped');
  await js("document.querySelector('[value=audio]').click()");
  assert.equal(await js(pattern + '.disabled'), true);
  await js("document.querySelector('[value=motion]').click()");
  assert.equal(await js(pattern + '.disabled'), false);

  for (const value of ['ribbons', 'bloom', 'arcs', 'unknown']) {
    const expected = value === 'unknown' ? 'evolving' : value;
    linked.searchParams.set('visual', value);
    await cdp('Page.navigate', {url:linked.href});
    await until('state-label', 'Ready');
    assert.equal(await js(pattern + '.value'), expected);
    assert.equal(await frame(), frames.get(expected));
    assert.equal(await signal(), null, 'direct links should be silent');
  }
  console.log('Three distinct patterns, live switching, and silent direct links verified');
}

async function checkArtProgression() {
  await js(`(async () => {
    const script = document.querySelector('script[type="module"]').textContent;
    const renderer = script.slice(0, script.indexOf('const byId = id =>'));
    const { DriftScene } = await import('data:text/javascript;charset=utf-8,' +
      encodeURIComponent(renderer + '\\nexport { DriftScene };'));
    const canvas = document.createElement('canvas');
    canvas.style = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:100';
    document.body.append(canvas);
    const artwork = new DriftScene(canvas);
    artwork.resize(innerWidth, innerHeight, 1);
    const sample = document.createElement('canvas');
    sample.width = 192;
    sample.height = 108;
    const paint = sample.getContext('2d', {willReadFrequently:true});
    const pixelsAt = seconds => {
      artwork.render(seconds);
      paint.drawImage(canvas, 0, 0, sample.width, sample.height);
      return paint.getImageData(0, 0, sample.width, sample.height).data;
    };
    window.compareArtwork = (from, to) => {
      const before = pixelsAt(from);
      const after = pixelsAt(to);
      let changed = 0;
      for (let i = 0; i < before.length; i += 4) {
        if (Math.max(Math.abs(before[i] - after[i]), Math.abs(before[i + 1] - after[i + 1]),
          Math.abs(before[i + 2] - after[i + 2])) >= 3) changed++;
      }
      return changed / (before.length / 4);
    };
  })()`);
  for (const [from, to] of [[15, 86], [86, 155], [15, 155]]) {
    const changed = await js(`compareArtwork(${from}, ${to})`);
    console.log(`Artwork changed between ${from}s and ${to}s`, changed);
    assert.ok(changed >= 0.18, 'The major looks should be visually distinct');
  }
  for (const boundary of [35, 47, 73, 87, 104, 120, 140, 153]) {
    const changed = await js(`compareArtwork(${boundary - 0.08}, ${boundary + 0.08})`);
    assert.ok(changed <= 0.08, `The transition at ${boundary}s should remain gradual (${changed})`);
  }
  for (const time of [15, 54, 86, 122, 155, 180]) {
    await js(`compareArtwork(${time}, ${time})`);
    await screenshot(`qa-art-${time}.png`);
  }
}

try {
  const {targetId}=await cdp('Target.createTarget',{url:'about:blank'});
  ({sessionId}=await cdp('Target.attachToTarget',{targetId,flatten:true}));
  await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('Network.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`
    const addModule = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = async function (...args) {
      try { return await addModule.apply(this,args); }
      catch(error) { window.prepareError = String(error); throw error; }
    };
    const Original = window.AudioWorkletNode;
    window.driftLeaseMessages = [];
    window.AudioWorkletNode = class extends Original {
      constructor(context,...args) {
        super(context,...args);
        const post = this.port.postMessage.bind(this.port);
        this.port.postMessage = (message,...transfer) => {
          if (message.type === 'start' || message.type === 'stop') window.driftLeaseMessages.push(message);
          return post(message,...transfer);
        };
        window.analyser=context.createAnalyser();
        this.connect(window.analyser);
      }
    };
  `});
  await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:2,mobile:false});
  const url = new URL(process.env.DRIFT_TEST_URL ?? new URL('Drift.html',import.meta.url).href);
  await cdp('Page.navigate',{url:url.href}); await wait(500);
  const bitmap=await js('[scene.width,scene.height,innerWidth,document.documentElement.scrollWidth]');
  assert.ok(bitmap[0]>=1600 && bitmap[1]>=850); assert.equal(bitmap[2],bitmap[3]);
  assert.equal(await signal(),null);
  if (process.argv.includes('--motion')) {
    await checkVisualMotion(url.href);
  } else if (process.argv.includes('--looks')) {
    await checkVisualChoices(url.href);
  } else if (process.argv.includes('--art')) {
    await checkArtProgression();
  } else if (process.argv.includes('--loop')) {
    await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false});
    assert.equal(await js(q('loop') + '.checked'), false);
    await click('loop-choice');
    assert.equal(await js(q('loop') + '.checked'), true);
    await click('preview');
    await until('state-label', 'Preview');
    await until('state-label', 'Ready', 11500);
    assert.equal(await read('elapsed'), '0:00', 'Preview ends even with Loop on');
    await fullSession(true);
  } else if (process.argv.includes('--full-only')) {
    await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false});
    await fullSession();
  } else {
  await screenshot('Drift-preview.png');
  console.log('Static silent launch. Canvas:',bitmap.slice(0,2));
  await click('preview'); await until('state-label','Preview'); await wait(3050);
  const audible=await signal();
  if (!audible) console.log(await js('[isSecureContext,typeof AudioWorklet,typeof AudioContext,window.prepareError,document.getElementById("message").textContent]'));
  assert.ok(audible>.005 && audible<.2, 'ambient RMS '+audible);
  await until('state-label','Ready',11500); await wait(250);
  assert.ok(await signal()<.0005); assert.equal(await read('elapsed'),'0:00');
  console.log('10-second preview and quiet stereo synthesis verified. RMS',audible);
  await click('main-action'); await until('state-label','Playing'); await wait(1600);
  await js("dispatchEvent(new Event('blur'))"); await until('state-label','Paused');
  const position=await read('elapsed'); await wait(330); assert.equal(await read('elapsed'),position);
  assert.ok(await signal()<.0005);
  await click('main-action'); await until('state-label','Playing');
  await wait(1000);
  assert.ok(await signal()>.002, 'resuming an existing AudioContext must restore audio');
  await click('mute'); await wait(330); assert.ok(await signal()<.0005);
  await click('mute'); await wait(950); assert.ok(await signal()>.002);
  await click('stop'); await until('state-label','Stopped'); await wait(300); assert.ok(await signal()<.0005);
  console.log('Blur, pause, resume, mute, stop and audio fade verified');
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await cdp('Page.reload'); await wait(500);
  assert.equal(await js("document.querySelector('[name=mode]:checked').value"),'still');
  assert.equal(await js('document.documentElement.scrollWidth'),390);
  await screenshot('qa-mobile.png');
  await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false});
  await cdp('Emulation.setEmulatedMedia',{features:[]}); await cdp('Page.reload'); await wait(500);
  await js("document.querySelector('[value=audio]').click()");
  assert.equal(await js('stage.dataset.mode'),'audio'); assert.equal(await js('strength.disabled'),true);
  await js("document.querySelector('[value=motion]').click()");
  if (process.argv.includes('--controls')) {
    const press = async (key, code, windowsVirtualKeyCode) => {
      const input = {key, code, windowsVirtualKeyCode};
      await cdp('Input.dispatchKeyEvent', {type:'keyDown', ...input});
      await cdp('Input.dispatchKeyEvent', {type:'keyUp', ...input});
    };
    await click('main-action');
    await until('state-label','Playing');
    await click('fullscreen');
    for (let i=0; i<25 && !await js("document.activeElement.id === 'stage'"); i++) await wait(40);
    assert.equal(await js("document.fullscreenElement?.id"),'stage');
    assert.equal(await js("document.activeElement.id"),'stage');
    assert.equal(await js("[...document.querySelectorAll('.masthead, .transport, .settings, .foot, .stage-status, .scene-fallback')].every(element => element.getClientRects().length === 0)"),true);
    assert.equal(await js("document.elementFromPoint(1, 1)?.id"),'scene');
    assert.equal(await js("document.elementFromPoint(innerWidth - 2, innerHeight - 2)?.id"),'scene');
    assert.equal(await read('state-label'),'Playing');
    await press(' ', 'Space', 32);
    await until('state-label','Paused');
    await press(' ', 'Space', 32);
    await until('state-label','Playing');
    await press('Escape', 'Escape', 27);
    await until('state-label','Paused');
    assert.equal(await js("document.fullscreenElement===null"),true);
    assert.equal(await js("document.activeElement.id"),'fullscreen');
    assert.equal(await js("document.getElementById('stop').getClientRects().length"),1);
    await click('main-action');
    await until('state-label','Playing');
    await press('Escape', 'Escape', 27);
    await until('state-label','Stopped');
    assert.deepEqual(errors,[]);
    console.log('Artwork-only full screen, keyboard playback, Escape exit, and controls restored');
  } else await fullSession();
  await checkVisualChoices(url.href);
  }
  assert.deepEqual(errors,[]);
  assert.ok(requests.every(request=>request === 'about:blank' || /^(blob|data):/.test(request) || new URL(request).origin === url.origin),JSON.stringify(requests));
  console.log('No uncaught exceptions or requests to other origins');
} finally {
  chrome.kill(); await exited;
  await rm(profile,{recursive:true,force:true,maxRetries:3});
}
