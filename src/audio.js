import * as THREE from 'three';

export function createEngineAudio() {
  let context;
  let masterGain;
  let engineGain;
  let lowOscillator;
  let highOscillator;
  let subOscillator;
  let skidGain;
  let skidSource;
  let skidFilter;
  let skidDistortion;
  let skidTone;
  let skidToneGain;
  let skidClipBuffer;
  let skidClipSource;
  let skidClipGain;
  let skidClipLoading = false;
  let enabled = true;
  let running = false;
  let stoppedAt = null;

  const createNodes = () => {
    if (context) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    context = new AudioContext();
    masterGain = context.createGain();
    engineGain = context.createGain();
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1300;
    filter.Q.value = 0.8;
    masterGain.gain.value = 0.16;
    engineGain.gain.value = 0;
    lowOscillator = context.createOscillator();
    highOscillator = context.createOscillator();
    subOscillator = context.createOscillator();
    skidGain = context.createGain();
    skidSource = context.createBufferSource();
    skidFilter = context.createBiquadFilter();
    skidDistortion = context.createWaveShaper();
    skidTone = context.createOscillator();
    skidToneGain = context.createGain();
    skidClipGain = context.createGain();
    lowOscillator.type = 'sawtooth';
    highOscillator.type = 'triangle';
    subOscillator.type = 'sine';
    const noiseBuffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const noiseData = noiseBuffer.getChannelData(0);
    for (let index = 0; index < noiseData.length; index += 1) {
      noiseData[index] = Math.random() * 2 - 1;
    }
    skidSource.buffer = noiseBuffer;
    skidSource.loop = true;
    skidFilter.type = 'highpass';
    skidFilter.frequency.value = 1650;
    skidFilter.Q.value = 0.8;
    const distortionCurve = new Float32Array(256);
    for (let index = 0; index < distortionCurve.length; index += 1) {
      const x = (index * 2) / (distortionCurve.length - 1) - 1;
      distortionCurve[index] = Math.tanh(x * 3.8);
    }
    skidDistortion.curve = distortionCurve;
    skidDistortion.oversample = '2x';
    skidGain.gain.value = 0;
    skidTone.type = 'square';
    skidTone.frequency.value = 220;
    skidToneGain.gain.value = 0;
    skidClipGain.gain.value = 0;
    lowOscillator.connect(engineGain);
    highOscillator.connect(engineGain);
    subOscillator.connect(engineGain);
    skidSource.connect(skidGain);
    skidSource.disconnect(skidGain);
    skidSource.connect(skidFilter);
    skidFilter.connect(skidDistortion);
    skidDistortion.connect(skidGain);
    skidGain.connect(masterGain);
    skidTone.connect(skidToneGain);
    skidToneGain.connect(masterGain);
    skidClipGain.connect(masterGain);
    engineGain.connect(filter);
    filter.connect(masterGain);
    masterGain.connect(context.destination);
    lowOscillator.start();
    highOscillator.start();
    subOscillator.start();
    skidSource.start();
    skidTone.start();
    skidClipLoading = true;
    fetch(`${import.meta.env.BASE_URL}audio/tire-squeal.mp3`)
      .then((response) => response.arrayBuffer())
      .then((data) => context.decodeAudioData(data))
      .then((buffer) => {
        skidClipBuffer = buffer;
        skidClipLoading = false;
      })
      .catch(() => {
        skidClipLoading = false;
      });
  };

  const startSkidClip = () => {
    if (!context || !skidClipBuffer || skidClipSource) return;
    skidClipSource = context.createBufferSource();
    skidClipSource.buffer = skidClipBuffer;
    skidClipSource.loop = true;
    skidClipSource.connect(skidClipGain);
    skidClipSource.start();
  };

  const stopSkidClip = () => {
    if (!skidClipSource) return;
    skidClipSource.stop();
    skidClipSource.disconnect();
    skidClipSource = null;
  };

  const start = () => {
    createNodes();
    if (!context || !enabled) return;
    context.resume();
    running = true;
  };

  const stop = () => {
    if (!context || !engineGain) return;
    engineGain.gain.setTargetAtTime(0, context.currentTime, 0.35);
    skidGain.gain.setTargetAtTime(0, context.currentTime, 0.15);
    skidToneGain.gain.setTargetAtTime(0, context.currentTime, 0.15);
    skidClipGain.gain.setTargetAtTime(0, context.currentTime, 0.15);
    stopSkidClip();
    running = false;
  };

  const playShift = () => {
    createNodes();
    if (!context || !enabled) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const now = context.currentTime;
    oscillator.type = 'square';
    oscillator.frequency.setValueAtTime(180, now);
    oscillator.frequency.exponentialRampToValueAtTime(70, now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    oscillator.connect(gain);
    gain.connect(masterGain);
    oscillator.start(now);
    oscillator.stop(now + 0.13);
  };

  return {
    isEnabled() {
      return enabled;
    },
    toggle() {
      enabled = !enabled;
      if (!enabled) stop();
      return enabled;
    },
    stop,
    playShift,
    update({ speed = 0, throttle = 0, rpm = 900, driftAmount = 0, delta = 0.016 }) {
      if (!enabled) return;
      const moving = Math.abs(speed) > 2;
      if (moving || throttle > 0) {
        start();
        stoppedAt = null;
      } else if (running && stoppedAt === null) {
        stoppedAt = performance.now();
      }
      if (!context || !running) return;
      if (stoppedAt !== null && performance.now() - stoppedAt > 5000) {
        stop();
        return;
      }
      const rpmRatio = THREE.MathUtils.clamp((rpm - 900) / 8100, 0.04, 1);
      const now = context.currentTime;
      const smoothing = Math.max(0.025, delta * 3);
      lowOscillator.frequency.setTargetAtTime(44 + rpmRatio * 120, now, smoothing);
      highOscillator.frequency.setTargetAtTime(88 + rpmRatio * 240, now, smoothing);
      subOscillator.frequency.setTargetAtTime(22 + rpmRatio * 60, now, smoothing);
      engineGain.gain.setTargetAtTime(0.04 + rpmRatio * 0.1, now, smoothing);
      const squeal = THREE.MathUtils.clamp((driftAmount - 0.12) / 0.7, 0, 1);
      if (skidClipBuffer) {
        if (squeal > 0) startSkidClip();
        else stopSkidClip();
        skidClipGain.gain.setTargetAtTime(squeal * 0.42, now, Math.max(0.02, delta * 2));
        skidGain.gain.setTargetAtTime(0, now, 0.05);
        skidToneGain.gain.setTargetAtTime(0, now, 0.05);
      } else if (!skidClipLoading) {
        // Fallback only if the supplied MP3 could not be decoded.
        skidGain.gain.setTargetAtTime(squeal * 0.18, now, Math.max(0.02, delta * 2));
        skidToneGain.gain.setTargetAtTime(squeal * 0.08, now, Math.max(0.02, delta * 2));
      }
      skidFilter.frequency.setTargetAtTime(1650 + driftAmount * 2600, now, Math.max(0.02, delta * 2));
    },
  };
}
