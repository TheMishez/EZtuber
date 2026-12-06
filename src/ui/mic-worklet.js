// Runs on the audio thread, so it keeps working when the window is minimized or
// hidden (timers on the page get throttled; this doesn't). Posts a dBFS level ~43x/sec.
class EzLevel extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sum = 0;
    this.count = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) this.sum += ch[i] * ch[i];
      this.count += ch.length;
    }
    if (this.count >= 1024) {
      const rms = Math.sqrt(this.sum / this.count);
      this.port.postMessage(rms > 0 ? 20 * Math.log10(rms) : -Infinity);
      this.sum = 0;
      this.count = 0;
    }
    return true;
  }
}

registerProcessor('ez-level', EzLevel);
