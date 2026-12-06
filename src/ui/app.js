// EZ Tuber control panel.
(() => {
  'use strict';
  const T = window.__TAURI__;
  const invoke = (cmd, args) => T.core.invoke(cmd, args);
  const $ = (id) => document.getElementById(id);

  let port = 0;
  let settings = {};
  let avatar = null;   // full avatar (file names, hotkeys) for editing
  let live = { stateId: null, talking: false, muted: false };
  let selectedId = null; // state open in the editor

  // ---------- helpers ----------
  function toast(msg, isErr = false) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (isErr ? ' err' : '');
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  const debounce = (fn, ms) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; };
  const fileUrl = (file) => (file && avatar
    ? `http://127.0.0.1:${port}/avatar/${encodeURIComponent(avatar.id)}/${encodeURIComponent(file)}?v=${avatar.rev}`
    : null);
  const selected = () => (avatar ? avatar.states.find((s) => s.id === selectedId) : null);
  const prettyKey = (k) => (k || '').replace('CommandOrControl', 'Ctrl');
  const newId = () => 's_' + Math.random().toString(16).slice(2, 10);

  let edits = 0;      // bumps on every local avatar edit
  let savedEdits = 0; // value of `edits` the backend has confirmed

  function applyInit(init) {
    port = init.port;
    settings = init.settings;
    premades = init.premades || [];
    if (avatar && init.avatar.id === avatar.id && edits !== savedEdits) {
      avatar.rev = init.avatar.rev; // unsaved local edits win; a save is already queued
    } else {
      avatar = init.avatar;
    }
    live = { stateId: init.snapshot.stateId, talking: init.snapshot.talking, muted: init.snapshot.muted };
    if (!avatar.states.some((s) => s.id === selectedId)) selectedId = live.stateId || avatar.states[0].id;
    $('version').textContent = 'v' + init.version;
    $('obsUrl').value = init.overlayUrl;
    $('wsUrl').value = init.wsUrl;
    if (!$('preview').src) $('preview').src = init.overlayUrl;

    const sel = $('avatarSelect');
    sel.innerHTML = '';
    for (const a of init.avatars) sel.add(new Option(a.name, a.id, false, a.id === avatar.id));

    const errs = init.hotkeyErrors || [];
    $('hotkeyErrors').hidden = !errs.length;
    $('hotkeyErrors').textContent = errs.length ? 'These hotkeys could not be registered (in use by another app, or invalid):\n' + errs.join('\n') : '';
    if (errs.length) toast(`${errs.length} hotkey(s) failed to register. See Settings.`, true);

    renderSettings();
    if (init.twitch) setTwitchStatus(init.twitch.status, init.twitch.detail);
    renderStates();
    renderEditor();
    renderLive();
  }

  // ---------- live state ----------
  function renderLive() {
    const b = $('talkBadge');
    b.textContent = live.muted ? 'muted' : live.talking ? 'talking' : 'quiet';
    b.className = 'badge' + (live.muted ? ' muted' : live.talking ? ' on' : '');
    const m = $('muteBtn');
    m.textContent = live.muted ? 'Muted' : 'Mic on';
    m.classList.toggle('off', live.muted);
    for (const li of $('stateList').children) li.classList.toggle('live', li.dataset.id === live.stateId);
  }

  T.event.listen('ez', ({ payload: m }) => {
    if (m.event === 'snapshot') Object.assign(live, { stateId: m.stateId, talking: m.talking, muted: m.muted });
    else if (m.event === 'state') live.stateId = m.stateId;
    else if (m.event === 'talking') live.talking = m.talking;
    else if (m.event === 'muted') live.muted = m.muted;
    renderLive();
  });

  $('muteBtn').onclick = () => invoke('set_muted', { on: !live.muted });

  // ---------- states list ----------
  function renderStates() {
    const ul = $('stateList');
    ul.innerHTML = '';
    for (const s of avatar.states) {
      const li = document.createElement('li');
      li.dataset.id = s.id;
      li.classList.toggle('selected', s.id === selectedId);
      li.classList.toggle('live', s.id === live.stateId);
      const dot = document.createElement('span'); dot.className = 'dot';
      const img = document.createElement('img'); img.className = 'mini'; img.alt = '';
      const src = fileUrl(s.images.idle || s.images.talk);
      if (src) img.src = src; else img.style.visibility = 'hidden';
      const text = document.createElement('div'); text.className = 'nm';
      text.textContent = s.name;
      if (s.hotkey) {
        const hk = document.createElement('div'); hk.className = 'hk'; hk.textContent = prettyKey(s.hotkey);
        text.appendChild(hk);
      }
      li.append(dot, img, text);
      li.onclick = () => {
        selectedId = s.id;
        invoke('set_state', { id: s.id });
        renderStates();
        renderEditor();
      };
      ul.appendChild(li);
    }
  }

  $('addState').onclick = () => {
    const s = { id: newId(), name: `State ${avatar.states.length + 1}`, animation: 'bounce', hotkey: '', midi: '', gamepad: '', mouse: '', chatCommand: '', returnAfter: 0, effects: { float: false, dimQuiet: false, flip: false }, images: { idle: null, talk: null, idleBlink: null, talkBlink: null } };
    edits++;
    avatar.states.push(s);
    selectedId = s.id;
    renderStates();
    renderEditor();
    saveAvatarNow();
  };

  // ---------- editor ----------
  function renderEditor() {
    const s = selected();
    if (!s) return;
    const set = (el, v) => { if (document.activeElement !== el) el.value = v; };
    set($('avName'), avatar.name);
    set($('stName'), s.name);
    $('stAnim').value = s.animation;
    $('stHotkey').value = prettyKey(s.hotkey);
    $('stMidi').value = s.midi || '';
    $('stPad').value = s.gamepad || '';
    $('stMouse').value = s.mouse || '';
    $('fxFloat').checked = !!(s.effects && s.effects.float);
    $('fxDim').checked = !!(s.effects && s.effects.dimQuiet);
    $('fxFlip').checked = !!(s.effects && s.effects.flip);
    set($('stChat'), s.chatCommand || '');
    set($('stReturn'), s.returnAfter || 0);
    // AFK (avatar-level)
    const afk = $('afkState');
    afk.innerHTML = '';
    afk.add(new Option('Off', ''));
    for (const st of avatar.states) afk.add(new Option(st.name, st.id));
    afk.value = avatar.afkState || '';
    set($('afkSeconds'), avatar.afkSeconds || 60);
    $('afkSeconds').disabled = !avatar.afkState;
    $('stDefault').checked = avatar.defaultState === s.id;
    $('deleteState').disabled = avatar.states.length <= 1;
    for (const slot of document.querySelectorAll('.slot')) {
      const file = s.images[slot.dataset.slot];
      const thumb = slot.querySelector('.thumb');
      const url = fileUrl(file);
      thumb.style.backgroundImage = url ? `url("${url}")` : '';
      thumb.textContent = url ? '' : 'none';
      slot.querySelector('.clear').disabled = !file;
    }
  }

  const saveAvatar = debounce(saveAvatarNow, 350);
  async function saveAvatarNow() {
    const sentAt = edits;
    try {
      const init = await invoke('save_avatar', { avatar });
      savedEdits = Math.max(savedEdits, sentAt);
      applyInit(init);
    } catch (e) {
      toast(String(e), true);
    }
  }
  function editSelected(fn) {
    const s = selected();
    if (!s) return;
    edits++;
    fn(s);
    renderStates();
    saveAvatar();
  }

  $('stName').oninput = (e) => editSelected((s) => { s.name = e.target.value; });
  $('stAnim').onchange = (e) => editSelected((s) => { s.animation = e.target.value; });
  const fx = (s) => (s.effects = s.effects || { float: false, dimQuiet: false });
  $('fxFloat').onchange = (e) => editSelected((s) => { fx(s).float = e.target.checked; });
  $('fxDim').onchange = (e) => editSelected((s) => { fx(s).dimQuiet = e.target.checked; });
  $('fxFlip').onchange = (e) => editSelected((s) => { fx(s).flip = e.target.checked; });
  $('stChat').oninput = (e) => editSelected((s) => { s.chatCommand = e.target.value; });
  $('stChat').onchange = (e) => {
    // Show the cleaned-up form ("Tilted" -> "!tilted") once you're done typing.
    let v = e.target.value.replace(/\s+/g, '').toLowerCase();
    if (v && !v.startsWith('!')) v = '!' + v;
    if (v === '!') v = '';
    e.target.value = v;
    editSelected((s) => { s.chatCommand = v; });
  };
  $('stReturn').onchange = (e) => editSelected((s) => { s.returnAfter = clamp(Math.round(+e.target.value || 0), 0, 3600); e.target.value = s.returnAfter; });
  $('afkState').onchange = (e) => { edits++; avatar.afkState = e.target.value || null; if (!avatar.afkSeconds) avatar.afkSeconds = 60; renderEditor(); saveAvatar(); };
  $('afkSeconds').onchange = (e) => { edits++; avatar.afkSeconds = clamp(Math.round(+e.target.value || 60), 5, 3600); e.target.value = avatar.afkSeconds; saveAvatar(); };

  // ---------- MIDI + gamepad "Learn" ----------
  let learning = null; // 'midi' | 'gamepad' | 'mouse' | null
  const LEARN_BTN = { midi: 'learnMidi', gamepad: 'learnPad', mouse: 'learnMouse' };
  function setLearning(kind) {
    learning = kind;
    for (const [k, id] of Object.entries(LEARN_BTN)) {
      $(id).classList.toggle('listening', kind === k);
      $(id).textContent = kind === k ? 'Press…' : 'Learn';
    }
  }
  function learned(kind, key) {
    if (learning !== kind) return false;
    setLearning(null);
    editSelected((s) => { s[kind] = key; });
    renderEditor();
    return true;
  }
  $('learnMouse').onclick = async () => {
    if (learning === 'mouse') { setLearning(null); return; }
    const ok = await invoke('start_mouse_listener').catch(() => false);
    if (!ok) { toast('Mouse buttons are only supported on Windows.', true); return; }
    setLearning('mouse');
    toast('Press middle click, Mouse4 or Mouse5');
  };
  $('clearMouse').onclick = () => { editSelected((s) => { s.mouse = ''; }); renderEditor(); };
  $('learnMidi').onclick = () => {
    if (!midiReady) { toast('No MIDI access. Is a MIDI device plugged in?', true); return; }
    setLearning(learning === 'midi' ? null : 'midi');
  };
  $('learnPad').onclick = () => setLearning(learning === 'gamepad' ? null : 'gamepad');
  $('clearMidi').onclick = () => { editSelected((s) => { s.midi = ''; }); renderEditor(); };
  $('clearPad').onclick = () => { editSelected((s) => { s.gamepad = ''; }); renderEditor(); };

  // Gamepads are read by the backend (works while minimized); presses arrive as events.
  T.event.listen('ez', ({ payload: m }) => {
    if (m.event === 'input' && (m.source === 'gamepad' || m.source === 'mouse')) learned(m.source, m.key);
    if (m.event === 'twitch') setTwitchStatus(m.status, m.detail);
    if (m.event === 'chat') toast(`${m.user} used ${m.command}`);
  });

  // MIDI: notes and knobs/buttons (CC >= 64) switch states.
  let midiReady = false;
  async function startMidi() {
    if (!navigator.requestMIDIAccess) return;
    try {
      const access = await navigator.requestMIDIAccess();
      midiReady = true;
      const hook = () => { for (const input of access.inputs.values()) input.onmidimessage = onMidi; };
      access.onstatechange = hook;
      hook();
    } catch { /* no permission or no MIDI support */ }
  }
  function onMidi(e) {
    const [status, a, b] = e.data;
    const type = status & 0xf0;
    let key = null;
    if (type === 0x90 && b > 0) key = `note:${a}`;
    else if (type === 0xb0 && b >= 64) key = `cc:${a}`;
    if (!key || learned('midi', key) || !avatar) return;
    const s = avatar.states.find((x) => x.midi === key);
    if (s) invoke('set_state', { id: s.id });
  }
  $('stDefault').onchange = (e) => { if (e.target.checked) { edits++; avatar.defaultState = selectedId; saveAvatar(); } else renderEditor(); };
  $('deleteState').onclick = () => {
    if (avatar.states.length <= 1) return;
    edits++;
    avatar.states = avatar.states.filter((s) => s.id !== selectedId);
    selectedId = avatar.states[0].id;
    renderStates();
    renderEditor();
    saveAvatarNow();
  };

  for (const slot of document.querySelectorAll('.slot')) {
    const key = slot.dataset.slot;
    slot.querySelector('.pick').onclick = async () => {
      try {
        const file = await invoke('import_image');
        if (file) editSelected((s) => { s.images[key] = file; });
      } catch (e) { toast(String(e), true); }
    };
    slot.querySelector('.clear').onclick = () => editSelected((s) => { s.images[key] = null; });
  }

  // ---------- hotkey capture ----------
  // Builds Tauri accelerator strings like "CommandOrControl+Alt+1".
  function keyName(code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
    if (/^Numpad[0-9]$/.test(code)) return code;
    const ok = ['Space', 'Tab', 'Enter', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Backquote', 'Comma', 'Period', 'Slash',
      'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal', 'NumpadEnter', 'Pause', 'ScrollLock', 'PrintScreen'];
    return ok.includes(code) ? code : null;
  }
  function hotkeyInput(el, onSet) {
    el.addEventListener('focus', () => el.classList.add('listening'));
    el.addEventListener('blur', () => el.classList.remove('listening'));
    el.addEventListener('keydown', (e) => {
      e.preventDefault();
      if (e.code === 'Escape') { el.blur(); return; }
      if ((e.code === 'Backspace' || e.code === 'Delete') && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        el.value = ''; onSet(''); return;
      }
      const key = keyName(e.code);
      if (!key) return; // modifier alone or unsupported key
      const parts = [];
      if (e.ctrlKey) parts.push('CommandOrControl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      if (e.metaKey) parts.push('Super');
      parts.push(key);
      onSet(parts.join('+'));
      el.value = prettyKey(parts.join('+'));
      el.blur();
    });
  }
  hotkeyInput($('stHotkey'), (v) => editSelected((s) => { s.hotkey = v; }));
  hotkeyInput($('muteHotkey'), (v) => { settings.muteHotkey = v; saveSettings(); });
  hotkeyInput($('pttHotkey'), (v) => { settings.pttHotkey = v; saveSettings(); });

  // ---------- avatars ----------
  $('avatarSelect').onchange = async (e) => {
    try {
      await flushAvatar();
      applyInit(await invoke('select_avatar', { id: e.target.value }));
    } catch (err) { toast(String(err), true); }
  };
  // Save pending edits before switching to another avatar.
  async function flushAvatar() {
    if (edits !== savedEdits) await saveAvatarNow();
    edits = savedEdits = 0;
  }
  // New avatar: premade gallery + blank.
  let premades = [];
  function openNewDialog() {
    const grid = $('premadeGrid');
    grid.innerHTML = '';
    const tile = (title, blurb, thumb, onPick) => {
      const b = document.createElement('button');
      b.className = 'premade';
      if (thumb) { const img = document.createElement('img'); img.src = thumb; img.alt = ''; b.appendChild(img); }
      else { const d = document.createElement('div'); d.className = 'blank'; d.textContent = '+'; b.appendChild(d); }
      const t = document.createElement('b'); t.textContent = title;
      const p = document.createElement('span'); p.textContent = blurb;
      b.append(t, p);
      b.onclick = async () => {
        $('newDialog').hidden = true;
        try { await flushAvatar(); applyInit(await onPick()); } catch (e) { toast(String(e), true); }
      };
      grid.appendChild(b);
    };
    for (const p of premades) {
      tile(p.name, p.blurb, `http://127.0.0.1:${port}/premade/${encodeURIComponent(p.slug)}/${encodeURIComponent(p.thumb)}`,
        () => invoke('create_avatar', { name: '', premade: p.slug }).then((r) => { toast(`Added ${p.name}. Every state is ready to go.`); return r; }));
    }
    tile('Blank', 'Your own art: add images to each state in the editor.', null,
      () => invoke('create_avatar', { name: 'New avatar', premade: null }).then((r) => { toast('Blank avatar created. Add your images in the editor.'); return r; }));
    $('newDialog').hidden = false;
  }
  $('newAvatar').onclick = openNewDialog;
  $('newClose').onclick = () => { $('newDialog').hidden = true; };
  $('newDialog').onclick = (e) => { if (e.target.id === 'newDialog') $('newDialog').hidden = true; };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('newDialog').hidden = true; });
  $('deleteAvatar').onclick = async (e) => {
    const btn = e.currentTarget;
    if (!btn.dataset.armed) {
      btn.dataset.armed = '1';
      btn.textContent = 'Sure?';
      setTimeout(() => { delete btn.dataset.armed; btn.textContent = 'Delete'; }, 3000);
      return;
    }
    delete btn.dataset.armed;
    btn.textContent = 'Delete';
    try { applyInit(await invoke('delete_avatar', { id: avatar.id })); } catch (err) { toast(String(err), true); }
  };
  $('importPngtp').onclick = async () => {
    try {
      const picked = await invoke('pick_text_file', { title: 'Import an avatar', filterName: 'EZ Tuber or PNGTuber Plus avatar', extensions: ['ezavatar', 'save', 'json'] });
      if (!picked) return;
      toast('Importing…');
      const data = JSON.parse(picked.text);
      const result = data && data.format === 'eztuber-avatar-pack'
        ? { avatar: data.avatar, files: Object.entries(data.files || {}).map(([name, b64]) => ({ name, data: b64 })) }
        : await window.EZImport.pngtuberPlus(data, picked.name);
      await flushAvatar();
      applyInit(await invoke('import_avatar', result));
      toast(`Imported "${result.avatar.name}" with ${result.avatar.states.length} state(s).`);
    } catch (e) {
      toast('Import failed: ' + (e.message || e), true);
    }
  };
  $('exportAvatar').onclick = async () => {
    try {
      await flushAvatar();
      const saved = await invoke('export_avatar');
      if (saved) toast('Saved ' + saved.split(/[\\/]/).pop());
    } catch (e) { toast('Export failed: ' + e, true); }
  };
  $('openFolder').onclick = () => invoke('open_avatar_folder').catch((e) => toast(String(e), true));
  $('overlayBtn').onclick = async () => {
    try {
      const open = await invoke('toggle_overlay_window');
      $('overlayBtn').textContent = open ? 'Close avatar window' : 'Open avatar window';
    } catch (e) { toast(String(e), true); }
  };

  $('avName').oninput = (e) => { edits++; avatar.name = e.target.value; saveAvatar(); };

  // ---------- tabs ----------
  for (const tab of document.querySelectorAll('.tab')) {
    tab.onclick = () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('active', p.id === tab.dataset.tab));
    };
  }
  for (const b of document.querySelectorAll('[data-copy]')) {
    b.onclick = async () => {
      await navigator.clipboard.writeText($(b.dataset.copy).value).catch(() => {});
      toast('Copied');
    };
  }

  // ---------- settings ----------
  function renderSettings() {
    $('threshold').value = Math.round(settings.threshold);
    $('holdMs').value = settings.holdMs;
    $('muteHotkey').value = prettyKey(settings.muteHotkey);
    $('pttHotkey').value = prettyKey(settings.pttHotkey);
    $('pttOnly').checked = settings.pttOnly;
    $('noiseSuppression').checked = !!settings.noiseSuppression;
    $('lowCut').checked = !!settings.lowCut;
    const preset = ['transparent', '#00ff00', '#ff00ff'].includes(settings.overlayBg);
    $('overlayBg').value = preset ? settings.overlayBg : 'custom';
    $('bgColorWrap').hidden = preset;
    if (!preset && /^#[0-9a-f]{6}$/i.test(settings.overlayBg)) $('bgColor').value = settings.overlayBg;
    $('port').value = settings.port;
    $('closeToTray').checked = !!settings.closeToTray;
    $('autostart').checked = !!settings.autostart;
    $('startMinimized').checked = !!settings.startMinimized;
    $('twitchEnabled').checked = !!settings.twitchEnabled;
    if (document.activeElement !== $('twitchChannel')) $('twitchChannel').value = settings.twitchChannel || '';
    $('twitchWho').value = settings.twitchWho || 'everyone';
    $('twitchCooldown').value = settings.twitchCooldown ?? 10;
    $('meterThreshold').style.left = settings.threshold + '%';
  }
  const saveSettings = debounce(async () => {
    try { applyInit(await invoke('save_settings', { settings })); } catch (e) { toast(String(e), true); }
  }, 300);

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  $('threshold').onchange = (e) => { settings.threshold = clamp(+e.target.value || 0, 0, 100); renderSettings(); saveSettings(); };
  $('holdMs').onchange = (e) => { settings.holdMs = clamp(Math.round(+e.target.value || 0), 0, 2000); saveSettings(); };
  $('pttOnly').onchange = (e) => {
    settings.pttOnly = e.target.checked;
    if (settings.pttOnly) invoke('set_mic_talking', { on: false });
    saveSettings();
  };
  $('overlayBg').onchange = (e) => {
    settings.overlayBg = e.target.value === 'custom' ? $('bgColor').value : e.target.value;
    renderSettings();
    saveSettings();
    toast('Reopen the avatar window to apply.');
  };
  $('bgColor').onchange = (e) => { settings.overlayBg = e.target.value; saveSettings(); };
  $('noiseSuppression').onchange = (e) => { settings.noiseSuppression = e.target.checked; saveSettings(); startMic(); };
  $('lowCut').onchange = (e) => { settings.lowCut = e.target.checked; saveSettings(); startMic(); };
  $('port').onchange = (e) => { settings.port = clamp(Math.round(+e.target.value || 7856), 1024, 65535); saveSettings(); toast('Restart EZ Tuber to use the new port.'); };
  for (const id of ['closeToTray', 'autostart', 'startMinimized', 'twitchEnabled']) {
    $(id).onchange = (e) => { settings[id] = e.target.checked; saveSettings(); };
  }
  $('twitchChannel').onchange = (e) => { settings.twitchChannel = e.target.value.trim(); saveSettings(); };
  $('twitchWho').onchange = (e) => { settings.twitchWho = e.target.value; saveSettings(); };
  $('twitchCooldown').onchange = (e) => { settings.twitchCooldown = clamp(Math.round(+e.target.value || 0), 0, 3600); saveSettings(); };

  function setTwitchStatus(status, detail) {
    const el = $('twitchStatus');
    const text = {
      off: 'Off',
      connecting: `Connecting to #${detail}…`,
      connected: `Connected to #${detail}. Listening for commands.`,
      reconnecting: `Reconnecting… (${detail})`,
      error: detail || 'Error',
    }[status] || status;
    el.textContent = text;
    el.className = 'small ' + (status === 'connected' ? 'ok' : status === 'error' ? 'bad' : 'muted');
  }
  $('micSelect').onchange = (e) => { settings.micDeviceId = e.target.value; saveSettings(); startMic(); };

  // Drag on the meter to set the threshold.
  const meter = $('meter');
  function meterDrag(e) {
    const r = meter.getBoundingClientRect();
    settings.threshold = Math.round(clamp(((e.clientX - r.left) / r.width) * 100, 0, 100));
    renderSettings();
  }
  meter.addEventListener('pointerdown', (e) => { meter.setPointerCapture(e.pointerId); meterDrag(e); });
  meter.addEventListener('pointermove', (e) => { if (meter.hasPointerCapture(e.pointerId)) meterDrag(e); });
  meter.addEventListener('pointerup', () => saveSettings());

  // ---------- microphone ----------
  let audio = null; // { ctx, stream }
  let level = 0;    // 0..100 meter scale (-60..0 dBFS)
  let lastDb = -Infinity;
  let micTalking = false;
  let lastLoud = 0;

  async function listMics() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const sel = $('micSelect');
    sel.innerHTML = '';
    sel.add(new Option('System default', ''));
    for (const d of devices.filter((x) => x.kind === 'audioinput' && x.deviceId !== 'default')) {
      sel.add(new Option(d.label || 'Microphone', d.deviceId));
    }
    sel.value = [...sel.options].some((o) => o.value === settings.micDeviceId) ? settings.micDeviceId : '';
  }

  async function startMic() {
    if (audio) {
      audio.stream.getTracks().forEach((t) => t.stop());
      audio.ctx.close();
      audio = null;
    }
    const constraints = (id) => ({ audio: { deviceId: id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: !!settings.noiseSuppression, autoGainControl: false } });
    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints(settings.micDeviceId));
      } catch (e) {
        if (!settings.micDeviceId) throw e;
        stream = await navigator.mediaDevices.getUserMedia(constraints('')); // saved mic unplugged: use default
      }
      const ctx = new AudioContext();
      await ctx.audioWorklet.addModule('mic-worklet.js');
      const node = new AudioWorkletNode(ctx, 'ez-level');
      const silent = ctx.createGain();
      silent.gain.value = 0; // keeps the graph pulling audio without playing your mic back
      let src = ctx.createMediaStreamSource(stream);
      if (settings.lowCut) {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 120;
        src = src.connect(hp);
      }
      src.connect(node).connect(silent).connect(ctx.destination);
      node.port.onmessage = (e) => onLevel(e.data);
      audio = { ctx, stream };
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      $('micError').hidden = true;
      await listMics();
    } catch (e) {
      $('micError').hidden = false;
      $('micError').textContent = `Couldn't open the microphone: ${e.message || e}. You can still use push-to-talk.`;
    }
  }
  // Audio contexts may start suspended until the first click.
  document.addEventListener('pointerdown', () => { if (audio && audio.ctx.state !== 'running') audio.ctx.resume(); });
  navigator.mediaDevices && navigator.mediaDevices.addEventListener('devicechange', () => listMics().catch(() => {}));

  function onLevel(db) {
    lastDb = db;
    level = clamp(((db + 60) / 60) * 100, 0, 100);
    const now = performance.now();
    let next = micTalking;
    if (level >= settings.threshold) { next = true; lastLoud = now; }
    else if (micTalking && now - lastLoud > settings.holdMs) next = false;
    if (next !== micTalking) {
      micTalking = next;
      if (!settings.pttOnly) invoke('set_mic_talking', { on: micTalking });
    }
  }

  function drawMeter() {
    $('meterFill').style.width = level + '%';
    $('meterFill').classList.toggle('hot', level >= settings.threshold);
    $('levelText').textContent = Number.isFinite(lastDb) ? `${lastDb.toFixed(0)} dB` : '-∞ dB';
    requestAnimationFrame(drawMeter);
  }

  // ---------- update check (GitHub releases; no data sent besides the request) ----------
  const newer = (a, b) => {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
  };
  async function checkForUpdate() {
    const current = $('version').textContent.replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+/.test(current)) return; // dev build
    try {
      const r = await fetch('https://api.github.com/repos/TheMishez/eztuber/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) return;
      const rel = await r.json();
      const latest = String(rel.tag_name || '').replace(/^v/, '');
      let skipped = '';
      try { skipped = localStorage.getItem('ez-skip-update') || ''; } catch { /* storage off */ }
      if (!latest || !newer(latest, current) || skipped === latest) return;
      $('updateText').textContent = `EZ Tuber ${latest} is out (you have ${current}).`;
      $('updateGet').onclick = () => invoke('open_link', { url: rel.html_url || 'https://github.com/TheMishez/eztuber/releases/latest' });
      $('updateDismiss').onclick = () => {
        try { localStorage.setItem('ez-skip-update', latest); } catch { /* storage off */ }
        $('updateBanner').hidden = true;
      };
      $('updateBanner').hidden = false;
    } catch { /* offline: no banner */ }
  }

  // ---------- boot ----------
  (async () => {
    try {
      applyInit(await invoke('get_init'));
    } catch (e) {
      toast('Failed to start: ' + e, true);
      return;
    }
    drawMeter();
    startMic();
    startMidi();
    checkForUpdate();
  })();
})();
