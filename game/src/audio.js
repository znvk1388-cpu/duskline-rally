// Synthesised sound: no audio files, everything from WebAudio oscillators.
// Engine hum follows speed; countdown, lap and finish cues are short beeps.
export function createAudio() {
  const audio = {
    ctx: null, engineOsc: null, engineGain: null, noise: null,
    muted: false, started: false,
  };

  audio.ensure = function ensure() {
    if (audio.ctx) {
      if (audio.ctx.state === 'suspended') audio.ctx.resume();
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      audio.ctx = new AC();
      const osc = audio.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 55;
      const filter = audio.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      const gain = audio.ctx.createGain();
      gain.gain.value = 0;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(audio.ctx.destination);
      osc.start();
      audio.engineOsc = osc;
      audio.engineGain = gain;
      audio.engineFilter = filter;
      audio.started = true;
    } catch {
      audio.ctx = null;
    }
  };

  audio.engine = function engine(speed01, offTrack) {
    if (!audio.ctx || audio.muted) {
      if (audio.engineGain) audio.engineGain.gain.value = 0;
      return;
    }
    const t = audio.ctx.currentTime;
    const rpm = 52 + speed01 * 165 + (offTrack ? 14 : 0);
    audio.engineOsc.frequency.setTargetAtTime(rpm, t, 0.06);
    audio.engineFilter.frequency.setTargetAtTime(320 + speed01 * 900, t, 0.1);
    audio.engineGain.gain.setTargetAtTime(0.035 + speed01 * 0.045, t, 0.1);
  };

  audio.beep = function beep(freq, dur = 0.12, vol = 0.12, when = 0) {
    if (!audio.ctx || audio.muted) return;
    const t = audio.ctx.currentTime + when;
    const osc = audio.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const gain = audio.ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain);
    gain.connect(audio.ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  };

  audio.countdown = function countdown(n) {
    audio.beep(n === 0 ? 880 : 440, n === 0 ? 0.4 : 0.14, 0.14);
  };

  audio.lap = function lap() {
    audio.beep(660, 0.1, 0.12);
    audio.beep(880, 0.16, 0.12, 0.1);
  };

  audio.finish = function finish() {
    [523, 659, 784, 1047].forEach((f, i) => audio.beep(f, 0.22, 0.13, i * 0.13));
  };

  audio.setMuted = function setMuted(m) {
    audio.muted = m;
    if (audio.engineGain) audio.engineGain.gain.value = 0;
  };

  return audio;
}
