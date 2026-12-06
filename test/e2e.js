// Browser test against the dev server: control panel, overlay, WebSocket API, fake mic.
// Needs Playwright: npm i -D playwright && npx playwright install chromium
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:7856';
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m); };

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (process.env.TRACE) page.on('request', (r) => { if (r.url().includes('invoke') && !r.url().includes('mic')) console.log('->', r.url().split('/').pop(), (r.postData() || '').slice(0, 300)); });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  // WebSocket API from Node (no Origin header, like a Stream Deck plugin).
  const ws = new WebSocket(BASE.replace('http', 'ws') + '/ws');
  const msgs = [];
  ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
  await new Promise((r) => (ws.onopen = r));
  await new Promise((r) => setTimeout(r, 200));
  assert(msgs[0] && msgs[0].event === 'snapshot' && msgs[0].avatar.states.length === 2, 'WS sends snapshot first');

  await page.goto(BASE + '/ui/');
  await page.waitForSelector('#stateList li');
  assert((await page.locator('#stateList li').count()) === 2, 'control panel lists 2 states');
  const frame = page.frameLocator('#preview');
  await frame.locator('#avatar').waitFor();
  assert(/happy-/.test(await frame.locator('#avatar').getAttribute('src')), 'preview shows Happy');

  // Fake mic (a tone) should exceed a low threshold and make the avatar talk.
  await page.click('.tab[data-tab="settingsTab"]');
  await page.fill('#threshold', '5'); await page.locator('#threshold').dispatchEvent('change');
  await page.waitForFunction(() => document.getElementById('talkBadge').textContent === 'talking', null, { timeout: 5000 });
  assert(true, 'fake mic triggers talking');
  await page.waitForFunction(() => /talk/.test(document.querySelector('#preview').contentDocument.getElementById('avatar').getAttribute('src')), null, { timeout: 3000 });
  assert(true, 'overlay swaps to talking image');
  await new Promise((r) => setTimeout(r, 300)); console.log(JSON.stringify(msgs.map((m) => m.event)));
  assert(msgs.some((m) => m.event === 'talking' && m.talking), 'WS clients get talking event');
  await page.screenshot({ path: '/tmp/ui-talking.png' });

  // Raise threshold to 100: should go quiet.
  await page.fill('#threshold', '100'); await page.locator('#threshold').dispatchEvent('change');
  await page.waitForFunction(() => document.getElementById('talkBadge').textContent === 'quiet', null, { timeout: 3000 });
  assert(true, 'threshold 100 stops talking');

  // WS command switches state; UI + overlay follow.
  ws.send(JSON.stringify({ cmd: 'setState', name: 'tilted' }));
  await page.waitForFunction(() => document.querySelector('#stateList li.live .nm').textContent.startsWith('Tilted'), null, { timeout: 3000 });
  assert(true, 'WS setState by name updates control panel');
  await page.waitForFunction(() => /tilted-/.test(document.querySelector('#preview').contentDocument.getElementById('avatar').getAttribute('src')));
  assert(true, 'overlay shows Tilted');

  // Push-to-talk via WS.
  ws.send(JSON.stringify({ cmd: 'talk', on: true }));
  await page.waitForFunction(() => document.getElementById('talkBadge').textContent === 'talking');
  ws.send(JSON.stringify({ cmd: 'talk', on: null }));
  await page.waitForFunction(() => document.getElementById('talkBadge').textContent === 'quiet');
  assert(true, 'WS push-to-talk on/off');

  // Mute button.
  await page.click('#muteBtn');
  await page.waitForFunction(() => document.getElementById('talkBadge').textContent === 'muted');
  assert(msgs.some((m) => m.event === 'muted' && m.muted), 'mute broadcasts');
  await page.click('#muteBtn');

  // Edit: rename state, add state, persists after reload.
  await page.click('.tab[data-tab="avatarTab"]');
  await page.click('#stateList li >> nth=0');
  await page.fill('#stName', 'Happy Renamed');
  await page.waitForTimeout(800);
  await page.click('#addState');
  await page.waitForTimeout(600);
  await page.reload();
  await page.waitForSelector('#stateList li');
  const names = await page.locator('#stateList .nm').allTextContents();
  assert(names.length === 3 && names[0].startsWith('Happy Renamed'), 'edits persist: ' + names.join(' | '));
  await frame.locator('#empty').waitFor({ state: 'attached' });

  // Effects: darken when quiet + float.
  await page.click('#stateList li >> nth=0');
  await page.check('#fxDim'); await page.check('#fxFloat');
  await page.waitForFunction(() => {
    const d = document.querySelector('#preview').contentDocument;
    return d.getElementById('avatar').classList.contains('dim') && d.getElementById('floater').classList.contains('float');
  }, null, { timeout: 3000 });
  assert(true, 'dim-when-quiet and float effects apply in overlay');

  // Noise filters restart the mic without errors.
  await page.click('.tab[data-tab="settingsTab"]');
  await page.check('#lowCut'); await page.check('#noiseSuppression');
  await page.selectOption('#overlayBg', 'custom');
  assert(await page.isVisible('#bgColor'), 'custom background colour picker shows');
  await page.waitForTimeout(800);
  assert(await page.isHidden('#micError'), 'mic restarts cleanly with filters on');
  await page.click('.tab[data-tab="avatarTab"]');
  await page.screenshot({ path: '/tmp/ui-editor.png' });

  // PNGTuber Plus import (fixture = PNGTuber Plus' own public-domain default avatar).
  const fixture = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'fixtures-default.save'), 'utf8'));
  const conv = await page.evaluate(async (data) => {
    const one = await window.EZImport.pngtuberPlus(data, 'Default.save');
    const two = JSON.parse(JSON.stringify(data));
    two['8'].costumeLayers = '[0, 1, 1, 1, 1, 1, 1, 1, 1, 1]';
    const res2 = await window.EZImport.pngtuberPlus(two, 'x.save');
    return { states: one.avatar.states.length, files: one.files.length, imgs: one.avatar.states[0].images, states2: res2.avatar.states.map((s) => s.name) };
  }, fixture);
  assert(conv.states === 1 && conv.files === 4 && conv.imgs.idleBlink, 'PNGTuber Plus default avatar -> 1 state, 4 images (with blink)');
  assert(conv.states2.join() === 'Costume 1,Costume 2', 'distinct costumes become separate states');
  if (process.env.EZ_DEV_IMPORT) {
    await page.click('#importPngtp');
    await page.waitForFunction(() => [...document.querySelectorAll('#avatarSelect option')].some((o) => o.selected && o.text === 'fixtures-default'), null, { timeout: 10000 });
    await frame.locator('#avatar[src*="costume1-idle"]').waitFor({ timeout: 5000 });
    assert(true, 'Import button creates and activates the avatar');
    await page.screenshot({ path: '/tmp/ui-imported.png' });
    ws.send(JSON.stringify({ cmd: 'talk', on: true }));
    await frame.locator('#avatar[src*="costume1-talk"]').waitFor({ timeout: 5000 });
    await page.screenshot({ path: '/tmp/ui-imported-talk.png' });
    ws.send(JSON.stringify({ cmd: 'talk', on: null }));
  }

  // Premade gallery.
  await page.click('#newAvatar');
  await page.waitForSelector('#premadeGrid .premade');
  assert((await page.locator('#premadeGrid .premade').count()) === 7, 'gallery shows 6 premades + blank');
  await page.waitForFunction(() => [...document.querySelectorAll('#premadeGrid img')].every((i) => i.complete && i.naturalWidth > 0));
  assert(true, 'premade thumbnails load');
  await page.screenshot({ path: '/tmp/ui-gallery.png' });
  await page.click('#premadeGrid .premade:has-text("Croak")');
  await page.waitForFunction(() => [...document.querySelectorAll('#avatarSelect option')].some((o) => o.selected && o.text === 'Croak'));
  await frame.locator('#avatar[src*="chill-idle"]').waitFor({ timeout: 5000 });
  assert((await page.locator('#stateList li').count()) === 2, 'Croak added with Chill + Hyped states');
  ws.send(JSON.stringify({ cmd: 'setState', name: 'hyped' }));
  await frame.locator('#avatar[src*="hyped-"]').waitFor({ timeout: 5000 });
  assert(true, 'premade state switching works');

  // New state options: animations, mirror, chat command, return timer, AFK.
  await page.click('#stateList li >> nth=0');
  await page.selectOption('#stAnim', 'wobble');
  await page.check('#fxFlip');
  await page.fill('#stChat', 'Chill Vibes');
  await page.locator('#stChat').dispatchEvent('change');
  assert((await page.inputValue('#stChat')) === '!chillvibes', 'chat command is cleaned up to !chillvibes');
  await page.fill('#stReturn', '8'); await page.locator('#stReturn').dispatchEvent('change');
  await page.selectOption('#afkState', { index: 2 });
  await page.fill('#afkSeconds', '120'); await page.locator('#afkSeconds').dispatchEvent('change');
  ws.send(JSON.stringify({ cmd: 'setState', name: (await page.locator('#stateList .nm >> nth=0').innerText()).split('\n')[0] }));
  ws.send(JSON.stringify({ cmd: 'talk', on: true }));
  await page.waitForFunction(() => {
    const d = document.querySelector('#preview').contentDocument;
    return d.getElementById('mover').classList.contains('wobble') && d.getElementById('avatar').classList.contains('flip');
  }, null, { timeout: 5000 });
  assert(true, 'wobble animation and mirror apply in overlay');
  ws.send(JSON.stringify({ cmd: 'talk', on: null }));
  await page.waitForTimeout(700);
  await page.reload();
  await page.waitForSelector('#stateList li');
  await page.click('#stateList li >> nth=0');
  assert((await page.inputValue('#stChat')) === '!chillvibes' && (await page.inputValue('#stReturn')) === '8', 'chat command + return timer persist');
  assert((await page.inputValue('#afkSeconds')) === '120' && (await page.inputValue('#afkState')) !== '', 'AFK settings persist');

  // Startup + Twitch settings persist.
  await page.click('.tab[data-tab="settingsTab"]');
  await page.check('#startMinimized');
  await page.fill('#twitchChannel', 'ezggco'); await page.locator('#twitchChannel').dispatchEvent('change');
  await page.selectOption('#twitchWho', 'mods');
  await page.waitForTimeout(700);
  await page.reload();
  await page.waitForSelector('#stateList li');
  assert((await page.inputValue('#twitchChannel')) === 'ezggco' && (await page.inputValue('#twitchWho')) === 'mods' && await page.isChecked('#startMinimized'), 'startup + Twitch settings persist');
  await page.click('.tab[data-tab="settingsTab"]');
  await page.screenshot({ path: '/tmp/ui-settings2.png', fullPage: true });
  await page.click('.tab[data-tab="avatarTab"]');

  // .ezavatar import (second file in the dev import queue).
  if (process.env.EZ_DEV_IMPORT) {
    await page.click('#importPngtp');
    await page.waitForFunction(() => [...document.querySelectorAll('#avatarSelect option')].some((o) => o.selected && o.text === 'Croak (shared)'), null, { timeout: 10000 });
    await frame.locator('#avatar[src*="chill-idle"]').waitFor({ timeout: 5000 });
    assert(true, '.ezavatar pack imports and activates');
    await page.screenshot({ path: '/tmp/ui-editor2.png' });
  }

  // Bad commands.
  msgs.length = 0;
  ws.send('not json'); ws.send(JSON.stringify({ cmd: 'setState', name: 'nope' })); ws.send(JSON.stringify({ cmd: 'listStates' }));
  await new Promise((r) => setTimeout(r, 300));
  assert(msgs.filter((m) => m.event === 'error').length === 2, 'errors reported for bad input');
  assert(msgs.some((m) => m.event === 'states'), 'listStates works');

  // Transparent overlay page on its own.
  const ov = await browser.newPage({ viewport: { width: 400, height: 400 } });
  await ov.goto(BASE + '/overlay/?bg=00ff00');
  await ov.waitForSelector('#avatar[src]');
  await ov.screenshot({ path: '/tmp/overlay-green.png' });
  await page.click('.tab[data-tab="obsTab"]');
  await page.screenshot({ path: '/tmp/ui-obs.png' });
  await page.click('.tab[data-tab="settingsTab"]');
  await page.screenshot({ path: '/tmp/ui-settings.png' });

  assert(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join('; ') : ''));
  ws.close();
  await browser.close();
  console.log('ALL PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
