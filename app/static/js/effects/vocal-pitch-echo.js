const workletPromises = new WeakMap();

export function ensureVocalPitchWorklet(context) {
  if (!context?.audioWorklet) return Promise.reject(new Error('AudioWorklet is unavailable in this browser.'));
  let promise = workletPromises.get(context);
  if (!promise) {
    promise = context.audioWorklet.addModule(new URL('./vocal-pitch-worklet.js', import.meta.url).href)
      .catch(error => {
        workletPromises.delete(context);
        throw error;
      });
    workletPromises.set(context, promise);
  }
  return promise;
}

export function createVocalPitchEcho(context, input, output, amount, semitones) {
  const pitch = new AudioWorkletNode(context, 'audiosplit-vocal-pitch', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'max',
  });
  pitch.parameters.get('semitones').value = semitones;
  const delay = context.createDelay(0.2);
  const feedback = context.createGain();
  const wet = context.createGain();
  delay.delayTime.value = 0.055;
  feedback.gain.value = 0.18;
  input.connect(pitch).connect(delay).connect(wet).connect(output);
  delay.connect(feedback).connect(delay);
  const effect = {
    pitch, delay, feedback, wet,
    dispose() {
      try { delay.disconnect(); } catch {}
      try { feedback.disconnect(); } catch {}
      try { wet.disconnect(); } catch {}
      try { pitch.disconnect(); } catch {}
      try { pitch.port.close(); } catch {}
    },
  };
  updateVocalPitchEcho(effect, amount, context);
  return effect;
}

export function updateVocalPitchEcho(effect, amount, context, smooth = false) {
  if (!effect) return;
  const normalized = Math.max(0, Math.min(100, Number(amount) || 0));
  const wet = (normalized / 100) * 0.24;
  if (smooth) effect.wet.gain.setTargetAtTime(wet, context.currentTime, 0.015);
  else effect.wet.gain.setValueAtTime(wet, context.currentTime);
}
