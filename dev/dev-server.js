#!/usr/bin/env node
// Browser-only dev mode: `npm run dev:web`, then open http://127.0.0.1:7856/ui/
// Runs the JS stand-ins of the Rust backend and fakes window.__TAURI__ so the
// control panel works in Chrome. Handy for UI work without recompiling Rust.
'use strict';
const fs = require('fs');
const path = require('path');
const { createServer } = require('./server');
const { Engine } = require('./engine');
const { AvatarStore } = require('./avatar-store');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.EZ_DEV_DATA || path.join(__dirname, '.data');
const PORT = Number(process.env.PORT || 7856);
const UI_DIR = path.join(ROOT, 'src', 'ui');

const store = new AvatarStore(path.join(DATA, 'avatars'));
const settingsPath = path.join(DATA, 'settings.json');
let settings = {
  port: PORT, micDeviceId: '', threshold: 30, holdMs: 250, noiseSuppression: false, lowCut: false, closeToTray: true, autostart: false, startMinimized: false,
  twitchEnabled: false, twitchChannel: '', twitchWho: 'everyone', twitchCooldown: 10, activeAvatarId: null,
  muteHotkey: 'CommandOrControl+Alt+M', pttHotkey: '', pttOnly: false, overlayBg: 'transparent',
};
try { settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsPath, 'utf8')) }; } catch { /* first run */ }
const saveSettings = () => fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));

const PREMADES = path.join(ROOT, 'assets', 'premades');
const premadeIndex = JSON.parse(fs.readFileSync(path.join(PREMADES, 'index.json'), 'utf8'));
if (!store.list().length) store.create('', path.join(PREMADES, 'ez-blob'));
const engine = new Engine();
function activate(id) {
  const a = store.load(id);
  settings.activeAvatarId = a.id;
  saveSettings();
  engine.setAvatar(a);
}
activate(store.list().some((a) => a.id === settings.activeAvatarId) ? settings.activeAvatarId : store.list()[0].id);

let srv;
const importQueue = (process.env.EZ_DEV_IMPORT || '').split(',').filter(Boolean);
const init = () => ({
  version: 'dev',
  settings,
  avatars: store.list(),
  avatar: engine.avatar,
  snapshot: engine.snapshot(),
  port: srv.port,
  overlayUrl: `http://127.0.0.1:${srv.port}/overlay/`,
  wsUrl: `ws://127.0.0.1:${srv.port}/ws`,
  hotkeyErrors: [],
  premades: premadeIndex,
  twitch: { status: settings.twitchEnabled ? 'error' : 'off', detail: settings.twitchEnabled ? 'Twitch is not available in browser dev mode' : '' },
});

const commands = {
  get_init: () => init(),
  save_settings: ({ settings: s }) => { settings = { ...s, activeAvatarId: settings.activeAvatarId }; saveSettings(); return init(); },
  select_avatar: ({ id }) => { activate(id); return init(); },
  create_avatar: ({ name, premade }) => {
    if (premade && !premadeIndex.some((p) => p.slug === premade)) throw new Error('unknown premade ' + premade);
    activate(store.create(name, premade ? path.join(PREMADES, premade) : null).id);
    return init();
  },
  delete_avatar: ({ id }) => {
    const list = store.list();
    if (list.length <= 1) throw new Error('You need at least one avatar.');
    store.remove(id);
    activate(list.find((a) => a.id !== id).id);
    return init();
  },
  save_avatar: ({ avatar }) => {
    if (!engine.avatar || avatar.id !== engine.avatar.id) throw new Error("That avatar isn't the active one.");
    engine.setAvatar(store.save(avatar));
    return init();
  },
  import_image: () => null, // no native file dialog in browser dev mode
  start_mouse_listener: () => false,
  export_avatar: () => null,
  open_link: () => null,
  // Dev mode "file picker": returns the next file from EZ_DEV_IMPORT (comma-separated queue).
  pick_text_file: () => {
    const f = importQueue.shift();
    return f ? { name: path.basename(f), text: fs.readFileSync(f, 'utf8') } : null;
  },
  import_avatar: ({ avatar, files }) => { activate(store.createWithFiles(avatar, files).id); return init(); },
  set_mic_talking: ({ on }) => engine.setMicTalking(on),
  set_state: ({ id }) => engine.setState(id),
  set_muted: ({ on }) => engine.setMuted(on),
  toggle_overlay_window: () => false,
  open_avatar_folder: () => null,
};

const SHIM = `<script>
(() => {
  const listeners = [];
  const ws = new WebSocket('ws://' + location.host + '/ws');
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.event !== 'ok' && m.event !== 'error') listeners.forEach((f) => f({ payload: m })); };
  window.__TAURI__ = {
    core: { invoke: async (cmd, args) => {
      const r = await fetch('/dev/invoke/' + cmd, { method: 'POST', body: JSON.stringify(args || {}) });
      const j = await r.json();
      if (!r.ok) throw j.error;
      return j.result;
    } },
    event: { listen: async (_name, f) => { listeners.push(f); return () => {}; } },
  };
})();
</script>`;

function extraRoute(req, res, url) {
  if (url.pathname.startsWith('/dev/invoke/') && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const cmd = url.pathname.slice('/dev/invoke/'.length);
      try {
        if (!commands[cmd]) throw new Error('unknown command ' + cmd);
        const result = commands[cmd](JSON.parse(body || '{}'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ result: result === undefined ? null : result }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return true;
  }
  if (url.pathname.startsWith('/premade/')) {
    const [, , slug, file] = url.pathname.split('/');
    const f = path.join(PREMADES, path.basename(slug || ''), path.basename(file || ''));
    if (!premadeIndex.some((p) => p.slug === slug) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return true; }
    res.writeHead(200, { 'Content-Type': f.endsWith('.svg') ? 'image/svg+xml' : 'application/json' });
    res.end(fs.readFileSync(f));
    return true;
  }
  if (url.pathname === '/ui' || url.pathname.startsWith('/ui/')) {
    const rel = url.pathname.slice('/ui/'.length) || 'index.html';
    const file = path.resolve(UI_DIR, rel);
    if (!file.startsWith(UI_DIR + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return true; }
    let data = fs.readFileSync(file);
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream';
    if (rel === 'index.html') data = Buffer.from(data.toString().replace('<script src="app.js">', SHIM + '\n  <script src="app.js">'));
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(data);
    return true;
  }
  return false;
}

createServer({
  port: PORT,
  getAvatarDir: (id) => store.dir(id),
  getSnapshot: () => engine.snapshot(),
  onCommand: (cmd, reply) => engine.handleCommand(cmd, reply),
  extraRoute,
}).then((s) => {
  srv = s;
  engine.on('change', (ev) => s.broadcast(ev));
  console.log(`EZ Tuber dev server: http://127.0.0.1:${s.port}/ui/  (overlay: /overlay/)`);
});
