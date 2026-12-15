import { tracks, automationByTrack, effectDefaults, effectsByTrack, audioCtx, liveNodes, saturationTarget, widthTarget } from '../audio-engine.js?v=structure-20261215-1';
import { automationValue, settings, getAutomationPan } from './controls.js';
import { timelineDuration } from '../audio-engine.js?v=structure-20261215-1';
import { effectCatalog, effectIsAvailable } from '../effects/catalog.js';
import { createBassSaturation, updateBassSaturation } from '../effects/bass-saturation.js';
import { createBassBoost, updateBassBoost } from '../effects/bass-boost.js';
import { createCompressor, updateCompressor } from '../effects/compressor.js';
import { createThreeBandEq, updateThreeBandEq } from '../effects/three-band-eq.js';
import { createReverb, updateReverb } from '../effects/reverb.js';
import { createDelay, updateDelay } from '../effects/delay.js';
import { createFilters, updateFilters } from '../effects/filters.js';
import { createStereoWidth, updateStereoWidth } from '../effects/stereo-width.js';
import { createChorus, updateChorus } from '../effects/chorus.js';
import { createFlanger, updateFlanger } from '../effects/flanger.js';
import { createPhaser, updatePhaser } from '../effects/phaser.js';
import { createTremolo, updateTremolo } from '../effects/tremolo.js';
import { createBitcrusher, updateBitcrusher } from '../effects/bitcrusher.js';
import { createNoiseGate, updateNoiseGate } from '../effects/noise-gate.js';
import { createDeEsser, updateDeEsser } from '../effects/de-esser.js';
import { createLimiter, updateLimiter } from '../effects/limiter.js';
import { createExciter, updateExciter } from '../effects/exciter.js';
import { createVocalPitchEcho, updateVocalPitchEcho } from '../effects/vocal-pitch-echo.js';
import { createVoiceDucker, updateVoiceDucking } from '../effects/voice-ducking.js';
import { createSmoothing, updateSmoothing } from '../effects/smoothing.js';
import { getSmoothingOptions } from '../features/smoothing-state.js';
import { createBinauralPanner } from '../spatial/spatial-audio.js';
export function combinedPan(pointPan, cfg) { return Math.max(-1, Math.min(1, pointPan / 100 + cfg.pan)); }
export function trackHasEffect(key, name) { return effectIsAvailable(effectCatalog.find(effect => effect.key === key), name, { saturation: saturationTarget, width: widthTarget }); }
export function disposeTrackNodes(nodes) {
  nodes?.panner?.disconnect();
  nodes?.spatializer?.disconnect();
  nodes?.gain?.disconnect();
  nodes?.meterAnalyser?.disconnect();
  Object.values(nodes?.effects || {}).forEach(effect => effect?.oscillators?.forEach(oscillator => { try { oscillator.stop(); } catch {} }));
  Object.values(nodes?.effects || {}).forEach(effect => effect?.dispose?.());
  Object.values(nodes?.effects || {}).forEach(effect => {
    effect?.detector?.disconnect();
    effect?.analyser?.disconnect();
    effect?.silentOutput?.disconnect();
  });
}
// Each track keeps a dry signal. Only the selected bass source gets an extra
// low-frequency saturated branch, so other stems remain untouched.
export function createTrackNodes(context, source, name, cfg, destination) {
  const gain = context.createGain();
  const panner = context.createStereoPanner();
  gain.gain.value = cfg.muted ? 0 : cfg.volume;
  source.connect(gain);

  // Serial processors shape the main signal before panning it in the mix.
  const eq = createThreeBandEq(context, gain, cfg.effects);
  const filters = createFilters(context, eq.output, cfg.effects);
  // Keep the smoothing stage in every track graph. It is neutral when disabled,
  // so toggling it never requires rebuilding the graph or restarting playback.
  const smoothing = createSmoothing(context, filters.output, getSmoothingOptions());
  const creativeInput = smoothing?.output || filters.output;
  const compressor = trackHasEffect('compressor', name) ? createCompressor(context, creativeInput, cfg.effects.compressor) : null;
  let processedOutput = compressor?.output || creativeInput;
  const modulationEffects = {};
  for (const [key, create] of [['chorus', createChorus], ['flanger', createFlanger], ['phaser', createPhaser], ['tremolo', createTremolo], ['bitcrusher', createBitcrusher], ['gate', createNoiseGate], ['deEsser', createDeEsser], ['limiter', createLimiter], ['exciter', createExciter]]) {
    const effect = trackHasEffect(key, name) ? create(context, processedOutput, cfg.effects[key]) : null;
    if (effect) processedOutput = effect.output;
    modulationEffects[key] = effect;
  }
  const width = trackHasEffect('width', name) ? createStereoWidth(context, processedOutput, cfg.effects.width) : null;
  const widthOutput = width?.output || processedOutput;
  const bassBoost = trackHasEffect('bassBoost', name) ? createBassBoost(context, widthOutput, cfg.effects.bassBoost) : null;
  const mainOutput = bassBoost?.output || widthOutput;
  mainOutput.connect(panner);

  // Parallel processors add ambience or grit without replacing the dry track.
  const saturation = trackHasEffect('saturation', name) ? createBassSaturation(context, mainOutput, panner, cfg.effects.saturation) : null;
  const reverb = trackHasEffect('reverb', name) ? createReverb(context, mainOutput, panner, cfg.effects.reverb) : null;
  const delay = trackHasEffect('delay', name) ? createDelay(context, mainOutput, panner, cfg.effects.delay) : null;
  const activeEffects = automationByTrack[name]?.activeEffects || [];
  const vocalHighEcho = trackHasEffect('vocalHighEcho', name)
    && (cfg.effects.vocalHighEcho > 0 || activeEffects.includes('vocalHighEcho'))
    ? createVocalPitchEcho(context, mainOutput, panner, cfg.effects.vocalHighEcho, 7) : null;
  const vocalLowEcho = trackHasEffect('vocalLowEcho', name)
    && (cfg.effects.vocalLowEcho > 0 || activeEffects.includes('vocalLowEcho'))
    ? createVocalPitchEcho(context, mainOutput, panner, cfg.effects.vocalLowEcho, -7) : null;
  const spatial = automationByTrack[name]?.spatial3d;
  const spatializer = spatial?.enabled ? createBinauralPanner(context, panner, spatial) : null;
  const spatialOutput = spatializer?.output || panner;
  const ducking = name !== 'vocals' ? createVoiceDucker(context, spatialOutput) : null;
  const meterAnalyser = context.createAnalyser();
  meterAnalyser.fftSize = 2048;
  const dryOutput = context.createGain();
  dryOutput.gain.value = 0;
  source.connect(dryOutput);
  dryOutput.connect(meterAnalyser);
  (ducking?.gain || spatialOutput).connect(meterAnalyser);
  meterAnalyser.connect(destination);

  return { gain, panner, spatializer, dryOutput, meterAnalyser, meterSamples: new Float32Array(meterAnalyser.fftSize), effects: { eq, filters, smoothing, compressor, width, bassBoost, saturation, reverb, delay, vocalHighEcho, vocalLowEcho, ducking, ...modulationEffects } };
}

// A malformed saved effect must not silence every other track. Keep a small
// dry graph available so playback can continue while the project is repaired.
export function createDryTrackNodes(context, source, cfg, destination) {
  const gain = context.createGain();
  const panner = context.createStereoPanner();
  const meterAnalyser = context.createAnalyser();
  meterAnalyser.fftSize = 2048;
  gain.gain.value = Number.isFinite(cfg.volume) && !cfg.muted ? cfg.volume : 0;
  panner.pan.value = Number.isFinite(cfg.pan) ? cfg.pan : 0;
  source.connect(gain).connect(panner).connect(meterAnalyser).connect(destination);
  return { gain, panner, spatializer: null, meterAnalyser, meterSamples: new Float32Array(meterAnalyser.fftSize), effects: {} };
}

export function updateTrackEffects(nodes, values, context, voiceLevel = 0) {
  updateThreeBandEq(nodes.effects.eq, values, context, true);
  updateFilters(nodes.effects.filters, values, context, true);
  if (nodes.effects.smoothing) updateSmoothing(nodes.effects.smoothing, getSmoothingOptions(), context, true);
  if (nodes.effects.compressor) updateCompressor(nodes.effects.compressor, values.compressor, context, true);
  if (nodes.effects.width) updateStereoWidth(nodes.effects.width, values.width, context, true);
  if (nodes.effects.bassBoost) updateBassBoost(nodes.effects.bassBoost, values.bassBoost, context, true);
  if (nodes.effects.saturation) updateBassSaturation(nodes.effects.saturation, values.saturation, context, true);
  if (nodes.effects.reverb) updateReverb(nodes.effects.reverb, values.reverb, context, true);
  if (nodes.effects.delay) updateDelay(nodes.effects.delay, values.delay, context, true);
  if (nodes.effects.vocalHighEcho) updateVocalPitchEcho(nodes.effects.vocalHighEcho, values.vocalHighEcho, context, true);
  if (nodes.effects.vocalLowEcho) updateVocalPitchEcho(nodes.effects.vocalLowEcho, values.vocalLowEcho, context, true);
  if (nodes.effects.ducking) updateVoiceDucking(nodes.effects.ducking, voiceLevel, values.ducking, context, true);
  if (nodes.effects.chorus) updateChorus(nodes.effects.chorus, values.chorus, context, true);
  if (nodes.effects.flanger) updateFlanger(nodes.effects.flanger, values.flanger, context, true);
  if (nodes.effects.phaser) updatePhaser(nodes.effects.phaser, values.phaser, context, true);
  if (nodes.effects.tremolo) updateTremolo(nodes.effects.tremolo, values.tremolo, context, true);
  if (nodes.effects.bitcrusher) updateBitcrusher(nodes.effects.bitcrusher, values.bitcrusher);
  if (nodes.effects.gate) updateNoiseGate(nodes.effects.gate, values.gate, context, true);
  if (nodes.effects.deEsser) updateDeEsser(nodes.effects.deEsser, values.deEsser, context, true);
  if (nodes.effects.limiter) updateLimiter(nodes.effects.limiter, values.limiter, context, true);
  if (nodes.effects.exciter) updateExciter(nodes.effects.exciter, values.exciter, context, true);
}
export function updateSmoothingGraph(options = getSmoothingOptions()) {
  if (!audioCtx) return;
  for (const nodes of liveNodes.values()) {
    if (nodes.effects.smoothing) updateSmoothing(nodes.effects.smoothing, options, audioCtx, true);
  }
}
export function schedulePan(panner, name, cfg, startAt, offset = 0, remainingDuration = timelineDuration() - offset) {
  const canHold = typeof panner.pan.cancelAndHoldAtTime === 'function';
  if (canHold) panner.pan.cancelAndHoldAtTime(startAt);
  else panner.pan.cancelScheduledValues(startAt);
  const spatial = automationByTrack[name]?.spatial3d;
  if (spatial?.enabled && !spatial.waypoints?.length) {
    panner.pan.setValueAtTime(0, startAt);
    return;
  }
  const automation = automationByTrack[name];
  if (!automation?.points.length) { panner.pan.setValueAtTime(cfg.pan, startAt); return; }
  const duration = Math.max(0, remainingDuration);
  if (duration < 0.01) { panner.pan.setValueAtTime(combinedPan(getAutomationPan(name, offset), cfg), startAt); return; }
  // A hold event and a replacement curve at the exact same timestamp can
  // overlap in Web Audio because of floating-point rounding.
  const holdGap = canHold ? Math.min(0.01, duration / 2) : 0;
  const curveStartAt = startAt + holdGap;
  const curveOffset = offset + holdGap;
  const curveDuration = duration - holdGap;
  const sampleCount = Math.min(8192, Math.max(2, Math.ceil(curveDuration * 60) + 1));
  const curve = new Float32Array(sampleCount);
  for (let index = 0; index < sampleCount; index += 1) {
    const time = curveOffset + curveDuration * index / (sampleCount - 1);
    curve[index] = combinedPan(getAutomationPan(name, time), cfg);
  }
  panner.pan.setValueCurveAtTime(curve, curveStartAt, curveDuration);
}
