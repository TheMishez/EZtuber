#!/usr/bin/env node
// Generates the bundled premade avatars (original art, MIT like the rest of EZ Tuber).
// Run: node assets/premades/generate.js   -> writes assets/premades/<slug>/*
// Every state gets idle / talk / idle-blink / talk-blink SVGs on a 400x400 canvas.
'use strict';
const fs = require('fs');
const path = require('path');

const OUT = __dirname;
const INK = '#141414';
const svg = (...parts) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">${parts.join('')}</svg>\n`;
const shadow = (w = 120) => `<ellipse cx="200" cy="378" rx="${w}" ry="14" fill="#000" opacity=".2"/>`;

// ---------- shared face bits ----------
const eyes = (lx, rx, y, rx2 = 15, ry = 22, color = INK) =>
  `<ellipse cx="${lx}" cy="${y}" rx="${rx2}" ry="${ry}" fill="${color}"/><ellipse cx="${rx}" cy="${y}" rx="${rx2}" ry="${ry}" fill="${color}"/>` +
  `<circle cx="${lx + 5}" cy="${y - 8}" r="5" fill="#fff"/><circle cx="${rx + 5}" cy="${y - 8}" r="5" fill="#fff"/>`;
const closedEyes = (lx, rx, y, w = 18, color = INK) =>
  `<path d="M${lx - w} ${y}q${w} 12 ${w * 2} 0M${rx - w} ${y}q${w} 12 ${w * 2} 0" stroke="${color}" stroke-width="8" stroke-linecap="round" fill="none"/>`;
const smile = (cx, y, w = 26) =>
  `<path d="M${cx - w} ${y}q${w} 18 ${w * 2} 0" stroke="${INK}" stroke-width="8" stroke-linecap="round" fill="none"/>`;
const openMouth = (cx, y, w = 30, h = 42) =>
  `<path d="M${cx - w} ${y}h${w * 2}q0 ${h} -${w} ${h}t-${w} -${h}z" fill="#6e0f1d" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>` +
  `<ellipse cx="${cx}" cy="${y + h * 0.66}" rx="${w * 0.5}" ry="${h * 0.2}" fill="#ff6f7d"/>`;
const blush = (lx, rx, y, color = '#ff8a7a') =>
  `<ellipse cx="${lx}" cy="${y}" rx="20" ry="10" fill="${color}" opacity=".55"/><ellipse cx="${rx}" cy="${y}" rx="20" ry="10" fill="${color}" opacity=".55"/>`;
const angryBrows = (lx, rx, y) =>
  `<path d="M${lx - 24} ${y - 8}l42 14M${rx + 24} ${y - 8}l-42 14" stroke="${INK}" stroke-width="9" stroke-linecap="round"/>`;

// ---------- 1. Croak the frog ----------
function frog({ talk, blink, hyped }) {
  const body = '#6cc24a', belly = '#c9ec9a';
  const eye = (cx) => blink
    ? `<circle cx="${cx}" cy="118" r="40" fill="${body}" stroke="${INK}" stroke-width="9"/><path d="M${cx - 24} 120q24 16 48 0" stroke="${INK}" stroke-width="8" fill="none" stroke-linecap="round"/>`
    : `<circle cx="${cx}" cy="118" r="40" fill="#fff" stroke="${INK}" stroke-width="9"/>` +
      (hyped
        ? `<path d="M${cx} 92l8 17 19 2-14 13 4 19-17-9-17 9 4-19-14-13 19-2z" fill="#fccd12" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`
        : `<circle cx="${cx + 4}" cy="122" r="17" fill="${INK}"/><circle cx="${cx + 9}" cy="115" r="6" fill="#fff"/>`);
  const mouth = talk
    ? `<path d="M120 248q80 10 160 0q-10 70 -80 72q-70 -2 -80 -72z" fill="#6e0f1d" stroke="${INK}" stroke-width="8" stroke-linejoin="round"/><ellipse cx="200" cy="292" rx="40" ry="14" fill="#ff6f7d"/>`
    : `<path d="M118 250q82 40 164 0" stroke="${INK}" stroke-width="9" stroke-linecap="round" fill="none"/>`;
  return svg(
    shadow(130),
    `<path d="M200 120c105 0 150 70 150 150c0 70-55 105-150 105S50 340 50 270c0-80 45-150 150-150z" fill="${body}" stroke="${INK}" stroke-width="10"/>`,
    `<ellipse cx="200" cy="318" rx="95" ry="48" fill="${belly}"/>`,
    eye(130), eye(270),
    `<circle cx="178" cy="214" r="5" fill="${INK}"/><circle cx="222" cy="214" r="5" fill="${INK}"/>`,
    blush(98, 302, 252),
    mouth,
    hyped ? '<path d="M330 70l8-26M352 96l24-12M316 52l-4-24" stroke="#fccd12" stroke-width="8" stroke-linecap="round"/>' : '',
  );
}

// ---------- 2. Mochi, cat in a hoodie ----------
function cat({ talk, blink, tilted }) {
  const fur = '#f6e7cf', hood = '#2b2b2f';
  const face = tilted ? '#ffd9c7' : fur;
  const eyesSvg = blink
    ? closedEyes(150, 250, 214, 20)
    : tilted
      ? `${angryBrows(150, 250, 186)}${eyes(150, 250, 216, 13, 17)}`
      : `<path d="M128 214q22-14 44 0" stroke="${INK}" stroke-width="8" fill="none" stroke-linecap="round"/><path d="M228 214q22-14 44 0" stroke="${INK}" stroke-width="8" fill="none" stroke-linecap="round"/><ellipse cx="150" cy="222" rx="12" ry="9" fill="${INK}"/><ellipse cx="250" cy="222" rx="12" ry="9" fill="${INK}"/>`;
  const mouth = talk
    ? openMouth(200, 262, 22, 34)
    : `<path d="M178 262q11 12 22 0q11 12 22 0" stroke="${INK}" stroke-width="7" fill="none" stroke-linecap="round"/>`;
  return svg(
    shadow(140),
    // hoodie body + hood
    `<path d="M70 380c0-80 50-120 130-120s130 40 130 120z" fill="${hood}" stroke="${INK}" stroke-width="10"/>`,
    `<path d="M178 300v52M222 300v52" stroke="#fccd12" stroke-width="7" stroke-linecap="round"/><circle cx="178" cy="356" r="7" fill="#fccd12"/><circle cx="222" cy="356" r="7" fill="#fccd12"/>`,
    `<path d="M200 70c110 0 160 70 160 150 0 55-30 90-60 100H100c-30-10-60-45-60-100 0-80 50-150 160-150z" fill="${hood}" stroke="${INK}" stroke-width="10"/>`,
    // ears poking through the hood
    `<path d="M108 118l-8-70 62 40z" fill="${fur}" stroke="${INK}" stroke-width="9" stroke-linejoin="round"/><path d="M292 118l8-70-62 40z" fill="${fur}" stroke="${INK}" stroke-width="9" stroke-linejoin="round"/>`,
    `<path d="M114 104l-3-36 30 22z" fill="#ffb3b3"/><path d="M286 104l3-36-30 22z" fill="#ffb3b3"/>`,
    `<ellipse cx="200" cy="225" rx="118" ry="95" fill="${face}" stroke="${INK}" stroke-width="9"/>`,
    eyesSvg,
    `<path d="M192 244h16l-8 9z" fill="#ff8fa0" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`,
    `<path d="M92 240h-40M94 256l-38 10M308 240h40M306 256l38 10" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`,
    blush(118, 282, 262, tilted ? '#ff5a4f' : '#ff8a7a'),
    mouth,
    tilted ? '<path d="M310 120q14-10 12-28M332 140q22-4 30-22" stroke="#ff5a4f" stroke-width="8" fill="none" stroke-linecap="round"/>' : '',
  );
}

// ---------- 3. B-0T the robot ----------
function bot({ talk, blink, error }) {
  const glow = error ? '#ff4d4d' : '#38e1ff';
  const screen = error ? '#2a0a0a' : '#0b1d26';
  let eyesSvg;
  if (blink) eyesSvg = `<rect x="120" y="182" width="50" height="9" rx="4" fill="${glow}"/><rect x="230" y="182" width="50" height="9" rx="4" fill="${glow}"/>`;
  else if (error) eyesSvg = `<path d="M125 160l40 40M165 160l-40 40M235 160l40 40M275 160l-40 40" stroke="${glow}" stroke-width="12" stroke-linecap="round"/>`;
  else eyesSvg = `<rect x="122" y="155" width="46" height="52" rx="14" fill="${glow}"/><rect x="232" y="155" width="46" height="52" rx="14" fill="${glow}"/><rect x="130" y="162" width="12" height="12" rx="4" fill="#fff" opacity=".8"/><rect x="240" y="162" width="12" height="12" rx="4" fill="#fff" opacity=".8"/>`;
  const bars = [14, 30, 44, 30, 14];
  const mouth = talk
    ? bars.map((h, i) => `<rect x="${152 + i * 20}" y="${262 - h / 2}" width="12" height="${h}" rx="5" fill="${glow}"/>`).join('')
    : `<rect x="150" y="256" width="100" height="10" rx="5" fill="${glow}"/>`;
  return svg(
    shadow(130),
    `<path d="M200 70v-34" stroke="${INK}" stroke-width="9" stroke-linecap="round"/><circle cx="200" cy="30" r="15" fill="${error ? '#ff4d4d' : '#fccd12'}" stroke="${INK}" stroke-width="7"/>`,
    `<rect x="40" y="170" width="28" height="80" rx="12" fill="#9aa3ad" stroke="${INK}" stroke-width="8"/><rect x="332" y="170" width="28" height="80" rx="12" fill="#9aa3ad" stroke="${INK}" stroke-width="8"/>`,
    `<rect x="60" y="70" width="280" height="280" rx="60" fill="#c3cad2" stroke="${INK}" stroke-width="10"/>`,
    `<rect x="90" y="110" width="220" height="200" rx="36" fill="${screen}" stroke="${INK}" stroke-width="8"/>`,
    `<path d="M106 130q40-14 84-10" stroke="#fff" stroke-width="7" opacity=".18" fill="none" stroke-linecap="round"/>`,
    eyesSvg,
    mouth,
    error ? `<text x="200" y="300" font-family="Consolas,monospace" font-size="18" font-weight="700" fill="${glow}" text-anchor="middle">ERR 0x7EA</text>` : '',
    `<circle cx="96" cy="330" r="6" fill="${INK}"/><circle cx="304" cy="330" r="6" fill="${INK}"/>`,
  );
}

// ---------- 4. Boo the ghost ----------
function ghost({ talk, blink, spooky }) {
  const fill = spooky ? '#e9e4ff' : '#ffffff';
  const eyesSvg = blink
    ? closedEyes(158, 242, 190, 18)
    : spooky
      ? `<ellipse cx="158" cy="188" rx="20" ry="30" fill="#2a1f4d"/><ellipse cx="242" cy="188" rx="20" ry="30" fill="#2a1f4d"/><circle cx="158" cy="196" r="6" fill="#b7a6ff"/><circle cx="242" cy="196" r="6" fill="#b7a6ff"/>`
      : eyes(158, 242, 190, 15, 21);
  let mouth;
  if (talk) mouth = spooky
    ? `<path d="M160 240q40-14 80 0q-4 64-40 66q-36-2-40-66z" fill="#2a1f4d" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/><path d="M172 246l8 14 8-14 8 14 8-14 8 14 8-14" stroke="#fff" stroke-width="4" fill="none"/>`
    : `<ellipse cx="200" cy="256" rx="20" ry="24" fill="#6e0f1d" stroke="${INK}" stroke-width="7"/>`;
  else mouth = spooky
    ? `<path d="M168 250q8-8 16 0t16 0 16 0 16 0" stroke="${INK}" stroke-width="7" fill="none" stroke-linecap="round"/>`
    : smile(200, 244, 18);
  return svg(
    shadow(100),
    `<path d="M200 50c90 0 140 70 140 160v130q-23 22-46 0t-47 0-47 0-47 0-47 0V210c0-90 50-160 140-160z" fill="${fill}" stroke="${INK}" stroke-width="10" stroke-linejoin="round"/>`,
    `<path d="M110 120q20-40 70-50" stroke="#fff" stroke-width="10" fill="none" stroke-linecap="round" opacity=".8"/>`,
    `<path d="M62 230q-36 10-40 44M338 230q36 10 40 44" stroke="${INK}" stroke-width="10" fill="none" stroke-linecap="round"/>`,
    eyesSvg,
    blush(126, 274, 228, spooky ? '#b7a6ff' : '#ff9fb0'),
    mouth,
    spooky ? '<path d="M80 80q-14-20 4-36M330 70q16-18 2-36" stroke="#b7a6ff" stroke-width="7" fill="none" stroke-linecap="round"/>' : '',
  );
}

// ---------- 5. Toastie ----------
function toast({ talk, blink, burnt }) {
  const crust = burnt ? '#4a2c18' : '#c98436';
  const crumb = burnt ? '#7a4a28' : '#f4cd8c';
  const eyesSvg = blink
    ? closedEyes(158, 242, 206, 16)
    : burnt ? `${angryBrows(158, 242, 180)}${eyes(158, 242, 210, 13, 18)}` : eyes(158, 242, 206, 14, 20);
  const mouth = talk ? openMouth(200, 252, 26, 38) : burnt
    ? `<path d="M176 266q24-16 48 0" stroke="${INK}" stroke-width="8" fill="none" stroke-linecap="round"/>`
    : smile(200, 254, 22);
  return svg(
    shadow(125),
    `<path d="M90 360V200q-40-20-40-70 0-70 150-70s150 0 150 70q0 50-40 70v160z" fill="${crust}" stroke="${INK}" stroke-width="10" stroke-linejoin="round"/>`,
    `<path d="M112 340V190q-36-18-36-58 0-50 124-50s124 0 124 50q0 40-36 58v150z" fill="${crumb}"/>`,
    burnt
      ? '<path d="M150 46q-18-24 0-42M200 50q-18-24 0-46M250 46q-18-24 0-42" stroke="#9a9a9a" stroke-width="8" fill="none" stroke-linecap="round" opacity=".8"/>'
      : `<rect x="168" y="112" width="64" height="40" rx="8" fill="#fff3a6" stroke="${INK}" stroke-width="6" transform="rotate(-8 200 132)"/><path d="M178 124h30" stroke="#fff" stroke-width="5" stroke-linecap="round" transform="rotate(-8 200 132)"/>`,
    burnt ? '<circle cx="140" cy="300" r="10" fill="#2e1a0e"/><circle cx="262" cy="160" r="8" fill="#2e1a0e"/><circle cx="250" cy="310" r="6" fill="#2e1a0e"/>' : '',
    eyesSvg,
    blush(124, 276, 240, burnt ? '#c0392b' : '#ff8a7a'),
    mouth,
    `<path d="M80 270q-30 0-34 30M320 270q30 0 34 30" stroke="${INK}" stroke-width="9" fill="none" stroke-linecap="round"/>`,
  );
}

// ---------- EZ Blob (the original starter) ----------
function blob({ talk, blink, tilted }) {
  return svg(
    shadow(120),
    '<path d="M200 60c95 0 150 70 150 165s-40 135-150 135S50 320 50 225 105 60 200 60z" fill="#FCCD12" stroke="#111" stroke-width="10"/>',
    '<path d="M120 110c20-25 50-38 80-38" stroke="#fff" stroke-width="12" stroke-linecap="round" fill="none" opacity=".55"/>',
    tilted ? '<path d="M128 160l44 16M272 160l-44 16" stroke="#111" stroke-width="10" stroke-linecap="round"/>' : blush(118, 282, 245, '#ff8a5c'),
    blink ? closedEyes(150, 250, 204, 18, '#111') : eyes(150, 250, 200, 16, 24, '#111'),
    talk ? openMouth(200, 258, 32, 50) : smile(200, 268, 25),
  );
}

const AVATARS = [
  { slug: 'ez-blob', name: 'EZ Blob', blurb: 'The original. Squishy and always hyped.', draw: blob,
    states: [{ id: 's_happy', name: 'Happy', flags: {}, animation: 'bounce' }, { id: 's_tilted', name: 'Tilted', flags: { tilted: true }, animation: 'shake' }] },
  { slug: 'croak', name: 'Croak', blurb: 'A chill frog who gets star-struck on clutches.', draw: frog,
    states: [{ id: 's_chill', name: 'Chill', flags: {}, animation: 'bounce' }, { id: 's_hyped', name: 'Hyped', flags: { hyped: true }, animation: 'bounce' }] },
  { slug: 'mochi', name: 'Mochi', blurb: 'Hoodie cat. Sleepy until someone whiffs.', draw: cat,
    states: [{ id: 's_chill', name: 'Chill', flags: {}, animation: 'bounce' }, { id: 's_tilted', name: 'Tilted', flags: { tilted: true }, animation: 'shake' }] },
  { slug: 'b0t', name: 'B-0T', blurb: 'Robot streamer with an equalizer mouth.', draw: bot,
    states: [{ id: 's_online', name: 'Online', flags: {}, animation: 'bounce' }, { id: 's_error', name: 'Error', flags: { error: true }, animation: 'shake' }] },
  { slug: 'boo', name: 'Boo', blurb: 'A friendly ghost that floats. Mostly friendly.', draw: ghost, float: true,
    states: [{ id: 's_friendly', name: 'Friendly', flags: {}, animation: 'bounce' }, { id: 's_spooky', name: 'Spooky', flags: { spooky: true }, animation: 'shake' }] },
  { slug: 'toastie', name: 'Toastie', blurb: 'Golden-brown and positive. Burns under pressure.', draw: toast,
    states: [{ id: 's_golden', name: 'Golden', flags: {}, animation: 'bounce' }, { id: 's_burnt', name: 'Burnt', flags: { burnt: true }, animation: 'shake' }] },
];

const index = [];
for (const a of AVATARS) {
  const dir = path.join(OUT, a.slug);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const states = a.states.map((st) => {
    const base = st.name.toLowerCase();
    const images = {};
    for (const [slot, talk, blink, suffix] of [['idle', 0, 0, 'idle'], ['talk', 1, 0, 'talk'], ['idleBlink', 0, 1, 'idle-blink'], ['talkBlink', 1, 1, 'talk-blink']]) {
      const file = `${base}-${suffix}.svg`;
      fs.writeFileSync(path.join(dir, file), a.draw({ talk: !!talk, blink: !!blink, ...st.flags }));
      images[slot] = file;
    }
    return { id: st.id, name: st.name, animation: st.animation, hotkey: '', midi: '', gamepad: '', mouse: '',
      effects: { float: !!a.float, dimQuiet: false }, images };
  });
  fs.writeFileSync(path.join(dir, 'avatar.json'), JSON.stringify({
    format: 'eztuber-avatar', version: 1, name: a.name, defaultState: states[0].id, states,
  }, null, 2) + '\n');
  index.push({ slug: a.slug, name: a.name, blurb: a.blurb, thumb: `${a.states[0].name.toLowerCase()}-idle.svg` });
}
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 2) + '\n');
console.log('wrote', index.map((i) => i.slug).join(', '));
