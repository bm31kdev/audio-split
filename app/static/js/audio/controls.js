import { $, tracks, automationByTrack, effectDefaults, effectsByTrack, audioCtx, playing, playStartedAt, playheadOffset, liveNodes, voiceMeter, saturationTarget, widthTarget } from '../audio-engine.js?v=structure-20261215-1';
import { readVoiceLevel } from '../effects/voice-ducking.js';
import { timelineTickStep } from '../timeline-units.mjs';
import { schedulePan, combinedPan, updateTrackEffects } from './track-audio.js';
import { scheduleBinauralOrbit } from '../spatial/spatial-audio.js';
export function automationValue(name, parameter, time, fallback) {
  const points = automationByTrack[name]?.lanes?.[parameter];
  if (!points?.length) return fallback;
  const ordered = [...points].sort((a, b) => a.time - b.time);
  if (time <= ordered[0].time) return ordered[0].value;
  if (time >= ordered.at(-1).time) return ordered.at(-1).value;
  const rightIndex = ordered.findIndex(point => point.time >= time);
  const left = ordered[rightIndex - 1], right = ordered[rightIndex];
  const progress = (time - left.time) / Math.max(0.001, right.time - left.time);
  return left.value + (right.value - left.value) * progress;
}
export function settings(name, offset = playheadOffset) {
  // Read the native controls on demand so live playback and offline export agree.
  const volumeControl = document.querySelector(`[data-control="${name}"][data-param="volume"]`);
  const panControl = document.querySelector(`[data-control="${name}"][data-param="pan"]`);
  const muteControl = document.querySelector(`[data-mute="${name}"]`);
  const rawVolumeValue = Number(volumeControl?.value ?? 100);
  const rawVolume = Number.isFinite(rawVolumeValue) ? rawVolumeValue : 100;
  const automatedVolume = Number(automationValue(name, 'volume', offset, rawVolume));
  const volume = Math.max(0, Math.min(2, (Number.isFinite(automatedVolume) ? automatedVolume : rawVolume) / 100));
  const rawPan = Number(panControl?.value ?? 0);
  const pan = Math.max(-1, Math.min(1, (Number.isFinite(rawPan) ? rawPan : 0) / 100));
  const solo = document.querySelector(`[data-solo="${name}"]`)?.getAttribute('aria-pressed') === 'true';
  const anySolo = document.querySelector('[data-solo][aria-pressed="true"]') !== null;
  const muted = muteControl?.getAttribute('aria-pressed') === 'true';
  const effects = { ...(effectsByTrack[name] || effectDefaults) };
  Object.keys(effects).forEach(key => { effects[key] = automationValue(name, key, offset, effects[key]); });
  return { volume, pan, solo, muted: muted || (anySolo && !solo), effects };
}
export function updateLiveMix() {
  // Browser AudioParams are updated while the existing sources keep playing.
  if (!audioCtx || !playing) return;
  const voiceLevel = voiceMeter ? readVoiceLevel(voiceMeter) : 0;
  for (const [name, nodes] of liveNodes) {
    const cfg = settings(name), now = audioCtx.currentTime;
    nodes.gain.gain.setTargetAtTime(cfg.muted ? 0 : cfg.volume, now, 0.012);
    schedulePan(nodes.panner, name, cfg, now, Math.max(0, now - playStartedAt));
    const spatial = automationByTrack[name]?.spatial3d;
    if (spatial?.enabled && !spatial.waypoints?.length) {
      const offset = Math.max(0, now - playStartedAt);
      scheduleBinauralOrbit(nodes.spatializer, spatial, now, offset, tracks[name].duration - offset, time => combinedPan(getAutomationPan(name, time), cfg));
    }
    updateTrackEffects(nodes, cfg.effects, audioCtx, voiceLevel);
  }
}
export function updateOutputs() {
  document.querySelectorAll('[data-control]').forEach(input => {
    const name = input.dataset.control, param = input.dataset.param, value = +input.value;
    const output = $(`#${name}${param === 'volume' ? 'Volume' : 'Pan'}Out`);
    output.textContent = value;
    const gauge = input.closest('.gauge');
    if (gauge) gauge.style.setProperty('--level', `${((value - +input.min) / (+input.max - +input.min)) * 100}%`);
  });
  updateLiveMix();
}
function meterElements(name) {
  return {
    bar: document.querySelector(`[data-track-meter-bar="${name}"]`),
    value: document.querySelector(`[data-track-meter-value="${name}"]`),
    meter: document.querySelector(`[data-track-meter="${name}"]`),
  };
}
export function updateTrackMeters() {
  for (const [name, nodes] of liveNodes) {
    if (!nodes.meterAnalyser || !nodes.meterSamples) continue;
    nodes.meterAnalyser.getFloatTimeDomainData(nodes.meterSamples);
    let peak = 0;
    for (const sample of nodes.meterSamples) peak = Math.max(peak, Math.abs(sample));
    const db = peak > 0 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
    const { bar, value, meter } = meterElements(name);
    if (!bar || !value || !meter) continue;
    const level = Math.max(0, Math.min(100, ((db + 60) / 66) * 100));
    bar.style.width = `${level}%`;
    bar.classList.toggle('is-hot', db >= -1);
    value.textContent = db <= -59.5 ? '−∞' : `${db.toFixed(1)} dB`;
    meter.setAttribute('aria-valuenow', db.toFixed(1));
    meter.setAttribute('aria-valuetext', value.textContent);
  }
}
export function clearTrackMeters() {
  document.querySelectorAll('[data-track-meter-bar]').forEach(bar => { bar.style.width = '0%'; bar.classList.remove('is-hot'); });
  document.querySelectorAll('[data-track-meter-value]').forEach(value => { value.textContent = '−∞'; });
  document.querySelectorAll('[data-track-meter]').forEach(meter => { meter.setAttribute('aria-valuenow', '-60'); meter.setAttribute('aria-valuetext', '−∞'); });
}
export function formatTime(seconds) { const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60); return `${m}:${String(s).padStart(2, '0')}`; }
export const tickStep = timelineTickStep;
export function getAutomationPan(name, time) {
  const points = automationByTrack[name]?.points || [];
  if (!points.length || time <= points[0].time) return points[0]?.pan || 0;
  for (let i = 1; i < points.length; i++) {
    const next = points[i], previous = points[i - 1];
    if (time <= next.time) {
      const before = points[i - 2] || previous, after = points[i + 1] || next;
      const span = next.time - previous.time, ratio = (time - previous.time) / span;
      const slopeStart = before === previous ? (next.pan - previous.pan) / span : (next.pan - before.pan) / (next.time - before.time);
      const slopeEnd = after === next ? (next.pan - previous.pan) / span : (after.pan - previous.pan) / (after.time - previous.time);
      const u2 = ratio * ratio, u3 = u2 * ratio;
      const value = (2 * u3 - 3 * u2 + 1) * previous.pan
        + (u3 - 2 * u2 + ratio) * slopeStart * span
        + (-2 * u3 + 3 * u2) * next.pan
        + (u3 - u2) * slopeEnd * span;
      return Math.max(-100, Math.min(100, value));
    }
  }
  return points.at(-1).pan;
}
