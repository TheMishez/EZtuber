// EZ Tuber avatar renderer. Used as the OBS browser source and the overlay window.
// URL params: ?bg=00ff00 (solid background instead of transparent), ?window=1 (desktop window mode)
(() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  const img = document.getElementById('avatar');
  const mover = document.getElementById('mover');
  const floater = document.getElementById('floater');
  const empty = document.getElementById('empty');

  const bg = (params.get('bg') || '').replace(/[^0-9a-f]/gi, '');
  if (bg.length === 3 || bg.length === 6) document.body.style.background = '#' + bg;

  let avatar = null;
  let stateId = null;
  let talking = false;
  let blinking = false;
  const cache = new Map(); // url -> Image, so swaps never flicker

  function preload(a) {
    if (!a) return;
    for (const s of a.states) {
      for (const url of Object.values(s.images)) {
        if (url && !cache.has(url)) {
          const im = new Image();
          im.src = url;
          cache.set(url, im);
        }
      }
    }
  }

  const current = () => (avatar && avatar.states.find((s) => s.id === stateId)) || null;

  function pick(s) {
    const i = s.images;
    if (talking) return (blinking && i.talkBlink) || i.talk || (blinking && i.idleBlink) || i.idle;
    return (blinking && i.idleBlink) || i.idle || i.talk;
  }

  function render() {
    const s = current();
    const url = s && pick(s);
    if (!url) {
      img.hidden = true;
      empty.hidden = false;
      floater.classList.remove('float');
      empty.textContent = avatar ? `No image set for "${s ? s.name : '?'}" yet` : 'Waiting for EZ Tuber…';
      return;
    }
    empty.hidden = true;
    img.hidden = false;
    if (img.getAttribute('src') !== url) img.src = url;
    for (const loop of ['shake', 'wobble', 'pulse']) mover.classList.toggle(loop, talking && s.animation === loop);
    const fx = s.effects || {};
    floater.classList.toggle('float', !!fx.float);
    img.classList.toggle('dim', !!fx.dimQuiet && !talking);
    img.classList.toggle('flip', !!fx.flip);
  }

  // One-shot animations when you start talking: hop (bounce) or squash-and-stretch.
  function hop() {
    const s = current();
    const cls = s && { bounce: 'hop', squash: 'squash' }[s.animation];
    if (!cls) return;
    mover.classList.remove('hop', 'squash');
    void mover.offsetWidth; // restart the animation
    mover.classList.add(cls);
  }
  mover.addEventListener('animationend', (e) => {
    if (e.animationName === 'hop' || e.animationName === 'squash') mover.classList.remove('hop', 'squash');
  });

  // Natural-looking blinks at random intervals, only if the state has blink art.
  function scheduleBlink() {
    setTimeout(() => {
      const s = current();
      if (s && (s.images.idleBlink || s.images.talkBlink)) {
        blinking = true;
        render();
        setTimeout(() => { blinking = false; render(); }, 130);
      }
      scheduleBlink();
    }, 2500 + Math.random() * 3500);
  }
  scheduleBlink();

  function onEvent(m) {
    switch (m.event) {
      case 'snapshot':
        avatar = m.avatar;
        stateId = m.stateId;
        talking = !!m.talking;
        preload(avatar);
        break;
      case 'state':
        stateId = m.stateId;
        if (talking) hop();
        break;
      case 'talking':
        talking = !!m.talking;
        if (talking) hop();
        break;
      default:
        return;
    }
    render();
  }

  let retry = 500;
  function connect() {
    const ws = new WebSocket(`ws://${location.host}/ws`);
    ws.onopen = () => { retry = 500; };
    ws.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch { /* ignore */ } };
    ws.onclose = () => {
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 5000);
    };
  }
  connect();
  render();

  // Desktop window mode: drag anywhere to move, double-click to close.
  if (params.get('window') === '1') {
    document.body.classList.add('window');
    const tauriWin = window.__TAURI__ && window.__TAURI__.window && window.__TAURI__.window.getCurrentWindow();
    if (tauriWin) {
      document.getElementById('hint').hidden = false;
      document.addEventListener('mousedown', (e) => { if (e.button === 0 && e.detail === 1) tauriWin.startDragging(); });
      document.addEventListener('dblclick', () => tauriWin.close());
    }
  }
})();
