// DEV STAND-IN for the Rust server (src-tauri/src/server.rs). Same routes and protocol,
// so the overlay and control panel can be developed/tested in a normal browser.
//   GET /overlay/            -> the avatar page (OBS browser source / overlay window)
//   GET /avatar/<id>/<file>  -> avatar images
//   GET /api/state           -> current snapshot as JSON
//   WS  /ws                  -> live events + control commands (see docs/WEBSOCKET_API.md)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { acceptUpgrade } = require('./ws');

const OVERLAY_DIR = path.join(__dirname, '..', 'src', 'overlay');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.apng': 'image/apng',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

// Only local pages (OBS browser source, our own windows) and non-browser clients
// (Stream Deck plugins, scripts: no Origin header) may control the avatar.
// This blocks random websites you visit from poking your localhost socket.
function originAllowed(origin) {
  if (!origin || origin === 'null' || origin === 'file://') return true;
  try {
    const u = new URL(origin);
    return ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

// Resolve `rel` inside `root`, refusing anything that escapes it.
function safeJoin(root, rel) {
  const decoded = decodeURIComponent(rel);
  const full = path.resolve(root, '.' + path.sep + decoded);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}

function sendFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

/**
 * @param {object} opts
 * @param {number} opts.port
 * @param {(id:string)=>string|null} opts.getAvatarDir  folder for an avatar id
 * @param {()=>object} opts.getSnapshot                 full state sent to new clients
 * @param {(cmd:object, reply:(obj:object)=>void)=>void} opts.onCommand
 */
function createServer(opts) {
  const clients = new Set();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    if (opts.extraRoute && opts.extraRoute(req, res, url)) return;

    if (p === '/' || p === '/overlay') {
      res.writeHead(302, { Location: '/overlay/' + url.search });
      res.end();
      return;
    }
    if (p.startsWith('/overlay/')) {
      const rel = p.slice('/overlay/'.length) || 'index.html';
      const file = safeJoin(OVERLAY_DIR, rel);
      if (!file) { res.writeHead(403); res.end(); return; }
      sendFile(res, file);
      return;
    }
    if (p.startsWith('/avatar/')) {
      const [, , id, ...rest] = p.split('/');
      const dir = opts.getAvatarDir(decodeURIComponent(id || ''));
      const file = dir && safeJoin(dir, rest.join('/'));
      if (!file) { res.writeHead(404); res.end(); return; }
      sendFile(res, file);
      return;
    }
    if (p === '/api/state') {
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify(opts.getSnapshot()));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/ws' || !originAllowed(req.headers.origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const client = acceptUpgrade(req, socket);
    if (!client) return;
    clients.add(client);
    client.on('close', () => clients.delete(client));
    client.send(JSON.stringify({ event: 'snapshot', ...opts.getSnapshot() }));
    client.on('message', (text) => {
      let cmd;
      try { cmd = JSON.parse(text); } catch {
        client.send(JSON.stringify({ event: 'error', error: 'invalid JSON' }));
        return;
      }
      opts.onCommand(cmd, (obj) => client.send(JSON.stringify(obj)));
    });
  });

  function broadcast(obj) {
    const text = JSON.stringify(obj);
    for (const c of clients) c.send(text);
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    // Bound to loopback only: nothing on your network can reach it.
    server.listen(opts.port, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        broadcast,
        clientCount: () => clients.size,
        close: () => new Promise((r) => {
          for (const c of clients) c.close();
          server.close(() => r());
        }),
      });
    });
  });
}

module.exports = { createServer, originAllowed, safeJoin };
