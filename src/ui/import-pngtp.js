// Imports a PNGTuber Plus avatar (.save) by flattening its layered sprites into
// EZ Tuber states. PNGTuber Plus is public domain (Unlicense); the format below
// follows its open source code (main.gd / spriteObject.gd).
//
//   .save = JSON object of sprites: { imageData (base64 PNG), identification, parentId,
//           pos "Vector2(x, y)", offset "Vector2(x, y)", zindex, showTalk, showBlink,
//           costumeLayers "[1, 0, ...]", frames, clipped, xAmp, yAmp, ... }
//
// Each of the 10 costumes becomes a state (duplicates and empty ones skipped), and each
// state gets 4 images (idle / talking / idle+blink / talking+blink) rendered at the same
// size so switching never jumps. Physics (drag, wobble, bounce) can't be flattened;
// sprites that wobbled turn on the "float" effect instead. Sprite sheets use frame 1.
(() => {
  'use strict';
  const MAX_SIZE = 2048;

  const vec = (s) => {
    const m = String(s || '').match(/-?\d+(\.\d+)?(e-?\d+)?/gi) || [];
    return { x: +m[0] || 0, y: +m[1] || 0 };
  };
  const layers = (s) => {
    const m = String(s || '').match(/\d+/g) || [];
    const out = m.map(Number);
    while (out.length < 10) out.push(1);
    return out;
  };

  // PNGTuber Plus' own visibility table (spriteObject.gd talkBlink()).
  const VISIBLE = new Set([0, 10, 20, 30, 1, 21, 12, 32, 3, 13, 4, 15, 26, 36, 27, 38]);
  const shows = (sp, talking, blinking) =>
    VISIBLE.has(sp.showTalk + sp.showBlink * 3 + (talking ? 10 : 0) + (blinking ? 20 : 0));

  function loadImage(b64) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('a sprite image could not be decoded'));
      img.src = 'data:image/png;base64,' + b64;
    });
  }

  async function pngtuberPlus(data, fileName) {
    if (!data || typeof data !== 'object') throw new Error('not a PNGTuber Plus file');
    const raw = Object.values(data).filter((d) => d && typeof d === 'object' && d.imageData);
    if (!raw.length) throw new Error('no sprites with image data found (save the avatar in PNGTuber Plus first)');

    const sprites = await Promise.all(raw.map(async (d, order) => {
      const img = await loadImage(d.imageData);
      const frames = Math.max(1, Math.floor(+d.frames || 1));
      return {
        order,
        id: String(d.identification),
        parentId: d.parentId == null ? null : String(d.parentId),
        pos: vec(d.pos),
        offset: vec(d.offset),
        z: +d.zindex || 0,
        showTalk: +d.showTalk || 0,
        showBlink: +d.showBlink || 0,
        layers: layers(d.costumeLayers),
        clipped: !!d.clipped,
        wobbles: !!(+d.xAmp || +d.yAmp),
        img,
        fw: Math.floor(img.width / frames),
        h: img.height,
      };
    }));
    const byId = new Map(sprites.map((s) => [s.id, s]));
    const parentOf = (s) => (s.parentId != null ? byId.get(s.parentId) || null : null);

    // World position = own position + every parent's (children hang off the parent sprite).
    const world = new Map();
    const worldPos = (s) => {
      if (!world.has(s)) {
        let x = 0, y = 0;
        for (let n = s, i = 0; n && i < 64; n = parentOf(n), i++) { x += n.pos.x; y += n.pos.y; }
        world.set(s, { x, y });
      }
      return world.get(s);
    };
    // Sprite2D is centred on its node, shifted by `offset`.
    const rect = (s) => {
      const w = worldPos(s);
      return { x: w.x + s.offset.x - s.fw / 2, y: w.y + s.offset.y - s.h / 2, w: s.fw, h: s.h };
    };
    // A hidden costume layer hides the whole subtree (Godot visibility inherits).
    const inCostume = (s, c) => {
      for (let n = s, i = 0; n && i < 64; n = parentOf(n), i++) if (!n.layers[c]) return false;
      return true;
    };
    // Depth-first tree order, then z (z_as_relative is off, so z is absolute).
    const treeOrder = [];
    const kids = new Map();
    for (const s of sprites) {
      const p = parentOf(s);
      const key = p ? p.id : '__root';
      if (!kids.has(key)) kids.set(key, []);
      kids.get(key).push(s);
    }
    const walk = (key, depth) => {
      for (const s of kids.get(key) || []) {
        if (depth > 64 || treeOrder.includes(s)) continue;
        treeOrder.push(s);
        walk(s.id, depth + 1);
      }
    };
    walk('__root', 0);
    for (const s of sprites) if (!treeOrder.includes(s)) treeOrder.push(s); // broken parents
    const drawOrder = treeOrder.map((s, i) => ({ s, i })).sort((a, b) => a.s.z - b.s.z || a.i - b.i).map((x) => x.s);
    // Nearest ancestor with "clip children" on masks this sprite.
    const clipper = (s) => { for (let p = parentOf(s), i = 0; p && i < 64; p = parentOf(p), i++) if (p.clipped) return p; return null; };

    // Which costumes are distinct and non-empty.
    const costumes = [];
    const seenSets = new Set();
    for (let c = 0; c < 10; c++) {
      const members = sprites.filter((s) => inCostume(s, c));
      const key = members.map((s) => s.id).sort().join(',');
      if (!members.length || seenSets.has(key)) continue;
      seenSets.add(key);
      costumes.push({ c, members: new Set(members) });
    }
    if (!costumes.length) throw new Error('every costume is empty');

    // One shared canvas size for every image.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { members } of costumes) {
      for (const s of members) {
        const r = rect(s);
        x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
        x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
      }
    }
    const pad = 4;
    const W = Math.ceil(x1 - x0) + pad * 2;
    const H = Math.ceil(y1 - y0) + pad * 2;
    const scale = Math.min(1, MAX_SIZE / Math.max(W, H));
    const cw = Math.max(1, Math.round(W * scale));
    const ch = Math.max(1, Math.round(H * scale));
    const place = (r) => ({ x: (r.x - x0 + pad) * scale, y: (r.y - y0 + pad) * scale, w: r.w * scale, h: r.h * scale });

    const anyBlink = sprites.some((s) => s.showBlink !== 0);

    function render(members, talking, blinking) {
      const canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      for (const s of drawOrder) {
        if (!members.has(s) || !shows(s, talking, blinking)) continue;
        const p = place(rect(s));
        const clip = clipper(s);
        if (clip && members.has(clip)) {
          const tmp = document.createElement('canvas');
          tmp.width = cw; tmp.height = ch;
          const t = tmp.getContext('2d');
          t.drawImage(s.img, 0, 0, s.fw, s.h, p.x, p.y, p.w, p.h);
          t.globalCompositeOperation = 'destination-in';
          const cp = place(rect(clip));
          t.drawImage(clip.img, 0, 0, clip.fw, clip.h, cp.x, cp.y, cp.w, cp.h);
          ctx.drawImage(tmp, 0, 0);
        } else {
          ctx.drawImage(s.img, 0, 0, s.fw, s.h, p.x, p.y, p.w, p.h);
        }
      }
      return canvas.toDataURL('image/png').split(',')[1];
    }

    const files = [];
    const states = costumes.map(({ c, members }) => {
      const n = c + 1;
      const save = (slot, talking, blinking) => {
        const name = `costume${n}-${slot}.png`;
        files.push({ name, data: render(members, talking, blinking) });
        return name;
      };
      return {
        id: `s_c${n}`,
        name: costumes.length === 1 ? 'Default' : `Costume ${n}`,
        animation: 'bounce',
        hotkey: '',
        midi: '',
        gamepad: '',
        mouse: '',
        effects: { float: [...members].some((s) => s.wobbles), dimQuiet: false },
        images: {
          idle: save('idle', false, false),
          talk: save('talk', true, false),
          idleBlink: anyBlink ? save('idle-blink', false, true) : null,
          talkBlink: anyBlink ? save('talk-blink', true, true) : null,
        },
      };
    });

    const base = String(fileName || 'Imported avatar').replace(/\.[^.]+$/, '').slice(0, 60) || 'Imported avatar';
    return { avatar: { name: base, defaultState: states[0].id, states }, files };
  }

  window.EZImport = { pngtuberPlus };
})();
