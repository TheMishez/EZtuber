// Live avatar state (which expression, talking or not, muted) + command handling.
// Dev stand-in mirroring src-tauri (engine.rs / store.rs).
'use strict';
const { EventEmitter } = require('events');

const ANIMATIONS = ['bounce', 'shake', 'wobble', 'pulse', 'squash', 'none'];

class Engine extends EventEmitter {
  constructor() {
    super();
    this.avatar = null;      // full avatar object (from avatar-store)
    this.stateId = null;
    this.micTalking = false;
    this.talkOverride = null; // true/false forces talking (push-to-talk clients); null = follow mic
    this.muted = false;
  }

  get talking() {
    if (this.talkOverride !== null) return this.talkOverride;
    return !this.muted && this.micTalking;
  }

  publicAvatar() {
    const a = this.avatar;
    if (!a) return null;
    const url = (file) => (file ? `/avatar/${encodeURIComponent(a.id)}/${encodeURIComponent(file)}?v=${a.rev || 0}` : null);
    return {
      id: a.id,
      name: a.name,
      states: a.states.map((s) => ({
        id: s.id,
        name: s.name,
        animation: ANIMATIONS.includes(s.animation) ? s.animation : 'bounce',
        effects: { float: !!(s.effects && s.effects.float), dimQuiet: !!(s.effects && s.effects.dimQuiet), flip: !!(s.effects && s.effects.flip) },
        images: {
          idle: url(s.images.idle),
          talk: url(s.images.talk),
          idleBlink: url(s.images.idleBlink),
          talkBlink: url(s.images.talkBlink),
        },
      })),
    };
  }

  snapshot() {
    return {
      avatar: this.publicAvatar(),
      stateId: this.stateId,
      talking: this.talking,
      muted: this.muted,
    };
  }

  setAvatar(avatar) {
    this.avatar = avatar;
    const ids = avatar ? avatar.states.map((s) => s.id) : [];
    if (!ids.includes(this.stateId)) {
      this.stateId = avatar && ids.includes(avatar.defaultState) ? avatar.defaultState : ids[0] || null;
    }
    this.emit('change', { event: 'snapshot', ...this.snapshot() });
  }

  findState(ref) {
    if (!this.avatar || ref == null) return null;
    const r = String(ref).toLowerCase();
    return this.avatar.states.find((s) => s.id === ref)
      || this.avatar.states.find((s) => s.name.toLowerCase() === r)
      || null;
  }

  setState(ref) {
    const s = this.findState(ref);
    if (!s) return false;
    if (s.id !== this.stateId) {
      this.stateId = s.id;
      this.emit('change', { event: 'state', stateId: s.id });
    }
    return true;
  }

  stepState(dir) {
    if (!this.avatar || !this.avatar.states.length) return false;
    const list = this.avatar.states;
    const i = Math.max(0, list.findIndex((s) => s.id === this.stateId));
    return this.setState(list[(i + dir + list.length) % list.length].id);
  }

  _talkChanged(fn) {
    const before = this.talking;
    fn();
    if (this.talking !== before) this.emit('change', { event: 'talking', talking: this.talking });
  }

  setMicTalking(on) { this._talkChanged(() => { this.micTalking = !!on; }); }

  setTalkOverride(on) { this._talkChanged(() => { this.talkOverride = on === null || on === undefined ? null : !!on; }); }

  setMuted(on) {
    if (this.muted === !!on) return;
    this._talkChanged(() => { this.muted = !!on; });
    this.emit('change', { event: 'muted', muted: this.muted });
  }

  // Handles a command from any WebSocket client. See docs/WEBSOCKET_API.md.
  handleCommand(cmd, reply) {
    const ok = () => reply({ event: 'ok', cmd: cmd && cmd.cmd });
    const fail = (error) => reply({ event: 'error', cmd: cmd && cmd.cmd, error });
    if (!cmd || typeof cmd.cmd !== 'string') return fail('missing "cmd"');
    switch (cmd.cmd) {
      case 'getState':
        return reply({ event: 'snapshot', ...this.snapshot() });
      case 'listStates':
        return reply({ event: 'states', states: (this.avatar ? this.avatar.states : []).map((s) => ({ id: s.id, name: s.name })) });
      case 'setState':
        return this.setState(cmd.id ?? cmd.name) ? ok() : fail('unknown state');
      case 'nextState':
        return this.stepState(1) ? ok() : fail('no states');
      case 'prevState':
        return this.stepState(-1) ? ok() : fail('no states');
      case 'talk':
        this.setTalkOverride(cmd.on);
        return ok();
      case 'mute':
        this.setMuted(cmd.on);
        return ok();
      case 'toggleMute':
        this.setMuted(!this.muted);
        return ok();
      default:
        return fail(`unknown cmd "${cmd.cmd}"`);
    }
  }
}

module.exports = { Engine, ANIMATIONS };
