// Avatars on disk: <root>/<avatarId>/avatar.json + image files.
// Format documented in docs/AVATAR_FORMAT.md.  Dev stand-in mirroring src-tauri/src/store.rs.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FORMAT = 'eztuber-avatar';
const IMAGE_EXT = ['.png', '.apng', '.gif', '.webp', '.jpg', '.jpeg', '.svg'];
const SLOTS = ['idle', 'talk', 'idleBlink', 'talkBlink'];

const newId = (prefix) => `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
const validId = (id) => typeof id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(id);

function normalize(raw, id) {
  const states = Array.isArray(raw.states) ? raw.states : [];
  const out = {
    format: FORMAT,
    version: 1,
    id,
    name: String(raw.name || 'Avatar').slice(0, 80),
    rev: Number(raw.rev) || 0,
    defaultState: raw.defaultState || null,
    states: states.map((s) => ({
      id: validId(s.id) ? s.id : newId('s'),
      name: String(s.name || 'State').slice(0, 60),
      animation: ['bounce', 'shake', 'wobble', 'pulse', 'squash', 'none'].includes(s.animation) ? s.animation : 'bounce',
      hotkey: typeof s.hotkey === 'string' ? s.hotkey.slice(0, 64) : '',
      midi: typeof s.midi === 'string' ? s.midi.slice(0, 16) : '',
      gamepad: typeof s.gamepad === 'string' ? s.gamepad.slice(0, 32) : '',
      mouse: ['Middle', 'Mouse4', 'Mouse5'].includes(s.mouse) ? s.mouse : '',
      chatCommand: typeof s.chatCommand === 'string' ? s.chatCommand.replace(/\s+/g, '').toLowerCase().slice(0, 32) : '',
      returnAfter: Math.min(3600, Math.max(0, Math.round(+s.returnAfter || 0))),
      effects: { float: !!(s.effects && s.effects.float), dimQuiet: !!(s.effects && s.effects.dimQuiet), flip: !!(s.effects && s.effects.flip) },
      images: Object.fromEntries(SLOTS.map((k) => {
        const f = s.images && s.images[k];
        // Only bare file names inside the avatar folder.
        return [k, typeof f === 'string' && f && path.basename(f) === f ? f : null];
      })),
    })),
  };
  if (!out.states.length) out.states.push(blankState('Default'));
  if (!out.states.some((s) => s.id === out.defaultState)) out.defaultState = out.states[0].id;
  out.afkState = out.states.some((s) => s.id === raw.afkState) ? raw.afkState : null;
  out.afkSeconds = Math.min(3600, Math.max(5, Math.round(+raw.afkSeconds || 60)));
  return out;
}

function blankState(name) {
  return { id: newId('s'), name, animation: 'bounce', hotkey: '', midi: '', gamepad: '', mouse: '', effects: { float: false, dimQuiet: false }, images: { idle: null, talk: null, idleBlink: null, talkBlink: null } };
}

class AvatarStore {
  constructor(root) {
    this.root = root;
    fs.mkdirSync(root, { recursive: true });
  }

  dir(id) {
    return validId(id) ? path.join(this.root, id) : null;
  }

  list() {
    return fs.readdirSync(this.root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && validId(d.name))
      .map((d) => {
        try { const a = this.load(d.name); return { id: a.id, name: a.name }; } catch { return null; }
      })
      .filter(Boolean);
  }

  load(id) {
    const dir = this.dir(id);
    if (!dir) throw new Error('bad avatar id');
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'avatar.json'), 'utf8'));
    return normalize(raw, id);
  }

  save(avatar) {
    const dir = this.dir(avatar.id);
    if (!dir) throw new Error('bad avatar id');
    const clean = normalize(avatar, avatar.id);
    clean.rev = (Number(avatar.rev) || 0) + 1;
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, 'avatar.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(clean, null, 2));
    fs.renameSync(tmp, path.join(dir, 'avatar.json'));
    return clean;
  }

  // Creates a new avatar, optionally copying a template folder (e.g. the bundled default).
  create(name, templateDir) {
    const id = newId('a');
    const dir = this.dir(id);
    fs.mkdirSync(dir, { recursive: true });
    let base = { name, states: [blankState('Default')] };
    if (templateDir && fs.existsSync(path.join(templateDir, 'avatar.json'))) {
      for (const f of fs.readdirSync(templateDir)) {
        fs.copyFileSync(path.join(templateDir, f), path.join(dir, f));
      }
      base = JSON.parse(fs.readFileSync(path.join(templateDir, 'avatar.json'), 'utf8'));
      base.name = (name && name.trim()) || base.name;
    }
    return this.save({ ...base, id, rev: 0 });
  }

  remove(id) {
    const dir = this.dir(id);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }

  // New avatar from in-memory files (importers). files: [{ name, data: base64 }]
  createWithFiles(avatar, files) {
    const id = newId('a');
    const dir = this.dir(id);
    for (const f of files) {
      if (path.basename(f.name) !== f.name || !IMAGE_EXT.includes(path.extname(f.name).toLowerCase())) throw new Error('bad file name ' + f.name);
    }
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files) fs.writeFileSync(path.join(dir, f.name), Buffer.from(f.data, 'base64'));
    return this.save({ ...avatar, id, rev: 0 });
  }

  // Copies an image into the avatar folder and returns its new file name.
  importImage(id, srcPath) {
    const dir = this.dir(id);
    const ext = path.extname(srcPath).toLowerCase();
    if (!dir || !IMAGE_EXT.includes(ext)) throw new Error('unsupported image type');
    const stem = path.basename(srcPath, ext).replace(/[^a-z0-9_-]+/gi, '-').slice(0, 40) || 'image';
    const name = `${stem}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.copyFileSync(srcPath, path.join(dir, name));
    return name;
  }
}

module.exports = { AvatarStore, blankState, normalize, IMAGE_EXT, SLOTS };
