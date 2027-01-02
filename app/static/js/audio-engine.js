import { createBassSaturation, updateBassSaturation } from './effects/bass-saturation.js';
import { createBassBoost, updateBassBoost } from './effects/bass-boost.js';
import { createCompressor, updateCompressor } from './effects/compressor.js';
import { createThreeBandEq, updateThreeBandEq } from './effects/three-band-eq.js';
import { createReverb, updateReverb } from './effects/reverb.js';
import { createDelay, updateDelay } from './effects/delay.js';
import { createFilters, updateFilters } from './effects/filters.js';
import { createStereoWidth, updateStereoWidth } from './effects/stereo-width.js';
import { createChorus, updateChorus } from './effects/chorus.js';
import { createFlanger, updateFlanger } from './effects/flanger.js';
import { createPhaser, updatePhaser } from './effects/phaser.js';
import { createTremolo, updateTremolo } from './effects/tremolo.js';
import { createBitcrusher, updateBitcrusher } from './effects/bitcrusher.js';
import { createNoiseGate, scheduleOfflineNoiseGate, updateNoiseGate } from './effects/noise-gate.js';
import { createDeEsser, scheduleOfflineDeEsser, updateDeEsser } from './effects/de-esser.js';
import { createLimiter, updateLimiter } from './effects/limiter.js';
import { createExciter, updateExciter } from './effects/exciter.js';
import { createVocalPitchEcho, ensureVocalPitchWorklet, updateVocalPitchEcho } from './effects/vocal-pitch-echo.js';
import { effectCatalog, effectIsAvailable } from './effects/catalog.js';
import { createVoiceDucker, createVoiceMeter, readVoiceLevel, scheduleOfflineVoiceDucking, updateVoiceDucking } from './effects/voice-ducking.js';
import { getLanguage, onLanguageChange, t } from './i18n.js';
import { decodeApiResponse, reportBrowserError, StudioUiError, userFacingError } from './ui-errors.js';
import { lucideIcon } from './lucide.js';
import { generateCurveTemplatePoints } from './pan-curves.js';
import { createBinauralPanner, scheduleBinauralOrbit } from './spatial/spatial-audio.js';
import { createTaskIsland } from './ui/task-island.js';
import { createSmoothing, updateSmoothing } from './effects/smoothing.js';
import { getSmoothingOptions } from './features/smoothing-state.js';
import { applyTimelineSilenceRanges, calculateZoomScrollLeft, createTimelineSelection, extendTimelineSelection, formatTimelineTick, getNextTimelineZoom, getSilenceEnvelopeAt, moveTimelineSelectionBoundary, normalizeTimelineFades, normalizeTimelineSilenceRanges, snapToSampleGrid, splitTimelineRegion, timelineSelectionBounds, timelineTickStep, updateTimelineFadeDuration, updateTimelineFadeCurve, FADE_CURVES } from './timeline-units.mjs';
export { scheduleBinauralOrbit };

export { automationValue, settings, updateLiveMix, updateOutputs, updateTrackMeters, clearTrackMeters, formatTime, tickStep, getAutomationPan } from './audio/controls.js';
export { combinedPan, trackHasEffect, disposeTrackNodes, createTrackNodes, createDryTrackNodes, updateTrackEffects, updateSmoothingGraph, schedulePan } from './audio/track-audio.js';
export { getTimelineSelection, getTimelineSelections, restoreTimelineSelections, getTimelineFades, getTimelineSilenceRanges, restoreTimelineFades, restoreTimelineSilenceRanges, resetTimelineTrackEdits, setTimelineBaseBuffer, setTimelineFadeDuration, setTimelineFadeIn, setTimelineFadeOut, setTimelineSelection, silenceTimelineSelection, clearTimelineSelection, selectEntireTimeline, synchronizeTimelineSelection, renderTimelineFadeHandles, updateTimelineFadeCurve, addTimelineCrossfade, removeTimelineCrossfadeBetween, updateTimelineCrossfade, renderTimelineCrossfadeHandles, getCrossfadeEnvelopeAt, scaleTimelineSelection, seekToSelectionStart, seekToSelectionEnd } from './audio/timeline-edits.js';
export { FADE_CURVES, CROSSFADE_CURVES } from './timeline-units.mjs';

export { getTimelineCutMarkers, clearTimelineCutMarkers, scaleTimelineCutMarkers, addTimelineCutMarker, removeTimelineCutMarker, splitTimelineRegionAtPlayhead, getTimelineSegments, removeTimelineSplit, renderTimelineCutMarkers } from './audio/timeline-cuts.js';
export { updateRegionSelection } from './audio/region-selection.js';
export { drawWaveform, setTimelineTrackZoom, bindTrackTimelineZoom } from './audio/waveform-view.js';
export { getPyramidForTrack, invalidatePyramidForTrack, clearAllPyramids, prunePyramidCache } from './timeline-units.mjs';
export { automationLanesForTrack, ensureAutomation, activateTrackEffect, removeTrackEffect, generateAutomationCurvePoints } from './audio/automation-model.js';
export { automationCoordinates, selectAutomationPoint, moveAutomationPoint, refreshAutomation, bindAutomation } from './audio/automation-editor.js';
export { getNamedMarkers, getLoopMarkers, addNamedMarker, removeNamedMarker, addLoopMarker, removeLoopMarker, setLoopActive, getActiveLoop, scaleTimelineMarkers, clearAllTimelineMarkers } from './audio/timeline-markers.js';
import { automationValue, settings, updateLiveMix, updateOutputs, updateTrackMeters, clearTrackMeters, formatTime, tickStep, getAutomationPan } from './audio/controls.js';
import { combinedPan, trackHasEffect, disposeTrackNodes, createTrackNodes, createDryTrackNodes, updateTrackEffects, updateSmoothingGraph, schedulePan } from './audio/track-audio.js';
import { getTimelineSelection, getTimelineSelections, restoreTimelineSelections, getTimelineFades, getTimelineSilenceRanges, restoreTimelineFades, restoreTimelineSilenceRanges, resetTimelineTrackEdits, setTimelineBaseBuffer, setTimelineFadeDuration, setTimelineFadeIn, setTimelineFadeOut, setTimelineSelection, silenceTimelineSelection, clearTimelineSelection, selectEntireTimeline, synchronizeTimelineSelection, renderTimelineFadeHandles, getCrossfadeEnvelopeAt, scaleTimelineSelection, seekToSelectionStart, seekToSelectionEnd } from './audio/timeline-edits.js';
import { getTimelineCutMarkers, clearTimelineCutMarkers, scaleTimelineCutMarkers, addTimelineCutMarker, removeTimelineCutMarker, splitTimelineRegionAtPlayhead, getTimelineSegments, removeTimelineSplit, renderTimelineCutMarkers } from './audio/timeline-cuts.js';
import { updateRegionSelection } from './audio/region-selection.js';
import { drawWaveform, setTimelineTrackZoom, bindTrackTimelineZoom } from './audio/waveform-view.js';
import { automationLanesForTrack, ensureAutomation, activateTrackEffect, removeTrackEffect, generateAutomationCurvePoints } from './audio/automation-model.js';
import { automationCoordinates, selectAutomationPoint, moveAutomationPoint, refreshAutomation, bindAutomation, closestAutomationPoint } from './audio/automation-editor.js';
import { timelineSelections, timelineFades, timelineSilenceRanges, timelineCrossfades } from './audio/timeline-state.js';
import { isMonoMode, getMonoBuffer } from './audio/mono-mode.js';
import { getActiveLoop, getNamedMarkers, getLoopMarkers, addNamedMarker, removeNamedMarker, addLoopMarker, removeLoopMarker, setLoopActive } from './audio/timeline-markers.js';
// Small DOM helper kept in the entry module so the UI code stays readable.
export const $ = (sel) => document.querySelector(sel);
export const tracks = {};
export const automationByTrack = {};
export const trackOffsets = new Map();
export const effectDefaults = { saturation: 0, bassBoost: 0, compressor: 0, eqLow: 0, eqMid: 0, eqHigh: 0, reverb: 0, delay: 0, vocalHighEcho: 0, vocalLowEcho: 0, highPass: 0, lowPass: 0, width: 100, ducking: 0, chorus: 0, flanger: 0, phaser: 0, tremolo: 0, bitcrusher: 0, gate: 0, deEsser: 0, limiter: 0, exciter: 0 };
export const MAX_DECODED_STEM_BYTES = 1024 * 1024 * 1024;
export const MAX_EXPORT_WORKING_BYTES = 2 * 1024 * 1024 * 1024;
export const WAV_RIFF_MAX_BYTES = 0xffffffff;
export const effectsByTrack = {};
export function hasVocalPitchEffectActive() {
  const values = effectsByTrack.vocals || {};
  const active = automationByTrack.vocals?.activeEffects || [];
  return ['vocalHighEcho', 'vocalLowEcho'].some(key => Number(values[key]) > 0 || active.includes(key));
}
export function setTrackTargets(hasBass, hasOther) { saturationTarget = hasBass ? 'bass' : 'accompaniment'; widthTarget = hasOther ? 'other' : 'accompaniment'; }
export function getSaturationTarget() { return saturationTarget; }
export function getWidthTarget() { return widthTarget; }

/**
 * Get the horizontal offset (in seconds) of a track on the timeline.
 * Returns 0 when no offset has been set.
 * @param {string} name - Track name
 * @returns {number} Offset in seconds
 */
export function getTrackOffset(name) {
  return trackOffsets.get(name) || 0;
}

/**
 * Set the horizontal offset of a track on the timeline.
 * The offset is snapped to the sample grid (one sample) and bounded between 0
 * and the track duration so it never points outside the usable audio range.
 * @param {string} name - Track name
 * @param {number} offsetSeconds - Desired offset in seconds
 * @returns {boolean} True if the offset was applied
 */
export function setTrackOffset(name, offsetSeconds) {
  const buffer = tracks[name];
  if (!buffer) return false;
  if (!Number.isFinite(offsetSeconds) || offsetSeconds < 0) return false;
  const sampleRate = buffer.sampleRate;
  const snapped = snapToSampleGrid(offsetSeconds, sampleRate);
  const maxOffset = Math.max(0, buffer.duration - 1 / sampleRate);
  const bounded = Math.min(snapped, maxOffset);
  trackOffsets.set(name, bounded);
  markProjectDirty();
  return true;
}

/**
 * Restore track offsets from a saved project payload.
 * @param {Object} payload - Mapping of track name to offset in seconds
 */
export function restoreTimelineOffsets(payload = {}) {
  trackOffsets.clear();
  for (const [name, value] of Object.entries(payload)) {
    const offset = Number(value);
    if (Number.isFinite(offset) && offset >= 0) {
      trackOffsets.set(name, offset);
    }
  }
}
export let audioCtx, liveNodes = new Map(), liveMaster, playing = false, paused = false, playStartedAt = 0, playheadOffset = 0, playheadDragging = false, playheadWasPlaying = false, automationDragging = false, playheadFrame, playbackEndTimer, playbackSignalTimer, playbackSignalChecks = 0, playbackToken = 0, saturationTarget = 'accompaniment', widthTarget = 'accompaniment', voiceMeter;
export function setAutomationDragging(value) { automationDragging = Boolean(value); }
export function getAutomationDragging() { return automationDragging; }
/**
 * Retourne la position de lecture courante en secondes.
 * Si la lecture est active, calcule depuis audioCtx.currentTime - playStartedAt.
 * Sinon, retourne playheadOffset.
 */
export function getCurrentPlayheadPosition() {
  if (playing && !paused && audioCtx) {
    return Math.min(timelineDuration(), Math.max(0, audioCtx.currentTime - playStartedAt));
  }
  return playheadOffset;
}
let draggedPlayhead = null, playheadPointerId = null;
const taskIsland = createTaskIsland({
  $,
  timelineDuration,
  formatTime,
  getPlaybackSnapshot: () => ({ audioCtx, playStartedAt, playheadOffset, playing, paused }),
});
export const autosaveNotice = taskIsland.autosaveNotice;
export const markProjectDirty = taskIsland.markProjectDirty;
export const clockTime = taskIsland.clockTime;
export const updateTaskNotice = taskIsland.updateTaskNotice;
export const setPlaybackLabel = taskIsland.setPlaybackLabel;
export const syncPlaybackTask = taskIsland.syncPlaybackTask;
export const status = taskIsland.status;

export function ensureAudioContext() { if (!audioCtx || audioCtx.state === 'closed') audioCtx = new AudioContext(); return audioCtx; }
export function getAudioContext() { return audioCtx; }
export const stemInfo = {
  vocals: { titleKey: 'stem.vocals', detailKey: 'stem.vocalsDetail', icon: 'mic' },
  accompaniment: { titleKey: 'stem.accompaniment', detailKey: 'stem.accompanimentDetail', icon: 'wave' },
  drums: { titleKey: 'stem.drums', detailKey: 'stem.drumsDetail', icon: 'drum' },
  bass: { titleKey: 'stem.bass', detailKey: 'stem.bassDetail', icon: 'bass' },
  guitar: { titleKey: 'stem.guitar', detailKey: 'stem.guitarDetail', icon: 'guitar' },
  piano: { titleKey: 'stem.piano', detailKey: 'stem.pianoDetail', icon: 'piano' },
  other: { titleKey: 'stem.other', detailKey: 'stem.otherDetail', icon: 'spark' },
};
export function icon(name) {
  const names = { mic: 'mic', wave: 'audio-lines', drum: 'drum', bass: 'bass', guitar: 'guitar', piano: 'piano', spark: 'sparkles' };
  return lucideIcon(names[name] || name);
}
export function speakerIcon(muted = false) { return lucideIcon(muted ? 'volume-x' : 'volume-2'); }
export function playIcon() { return lucideIcon('play'); }
export function pauseIcon() { return lucideIcon('pause'); }
export function stopIcon() { return lucideIcon('stop', { className: 'transport-stop-icon' }); }
export function setTransportState(state = 'stopped') {
  const playButton = $('#playButton'), stopButton = $('#stopButton');
  const isPlaying = state === 'playing', isPaused = state === 'paused';
  const hasTracks = Object.keys(tracks).length > 0;
  playButton.disabled = !hasTracks;
  const spatialButton = $('#spatialize8dButton');
  if (spatialButton && !spatialButton.dataset.busy) spatialButton.disabled = !hasTracks;
  playButton.innerHTML = isPlaying ? pauseIcon() : playIcon();
  stopButton.innerHTML = stopIcon();
  const playLabel = isPlaying ? t('pause.title') : isPaused ? t('resume.title') : t('play.title');
  playButton.setAttribute('aria-label', playLabel);
  playButton.title = playLabel;
  stopButton.disabled = !isPlaying && !isPaused;
  syncPlaybackTask(state);
}
export let fxModalInstance;
export function setFxModal(modal) { fxModalInstance = modal; bindFxButtons(); }
export let panCurveModalInstance;
export function setPanCurveModal(modal) { panCurveModalInstance = modal; }
export let automationEffectModalInstance;
export function setAutomationEffectModal(modal) { automationEffectModalInstance = modal; }
export function bindFxButtons() {
  // Track buttons are generated after a separation, so bind them after every render.
  document.querySelectorAll('[data-fx]').forEach(button => button.onclick = () => {
    if (!fxModalInstance) {
      console.error('Fx modal is not ready yet.');
      return;
    }
    fxModalInstance.open(button.dataset.fx);
  });
}
export function timelineDuration() {
  return Math.max(0, ...Object.values(tracks).map(buffer => buffer.duration));
}
export function updatePlayheads(offset = playheadOffset) {
  const duration = timelineDuration();
  const position = duration ? Math.min(100, Math.max(0, (offset / duration) * 100)) : 0;
  document.querySelectorAll('[data-playhead]').forEach(playhead => {
    playhead.style.left = `${position}%`;
    playhead.classList.toggle('is-playing', playing);
    playhead.classList.toggle('is-ready', duration > 0);
    playhead.setAttribute('aria-valuenow', String(Math.round(position)));
    playhead.setAttribute('aria-valuetext', formatTime(offset));
  });
}
export function seekMix(offset, restartPlayback = true) {
  const duration = timelineDuration();
  if (!duration) return;
  playheadOffset = Math.min(Math.max(0, duration - 0.02), Math.max(0, offset));
  updatePlayheads(playheadOffset);
  if (!restartPlayback || !playing || !audioCtx) return;

  // Recreate every source at the same offset so all stems stay aligned.
  try {
    playbackToken += 1;
    if (playheadFrame) cancelAnimationFrame(playheadFrame);
    playheadFrame = undefined;
    voiceMeter = undefined;
    liveNodes.forEach(({ source, effects }) => {
      source.onended = null;
      try { source.stop(); } catch {}
      disposeTrackNodes({ effects });
    });
    liveNodes = new Map();
    liveMaster?.disconnect();
    liveMaster = undefined;
    playStartedAt = audioCtx.currentTime - playheadOffset;
    startPlaybackSources(playheadOffset);
    updatePlayheads(playheadOffset);
    if (!paused) playheadFrame = requestAnimationFrame(animatePlayheads);
  } catch (error) {
    console.error('Could not seek the live mix.', error);
    reportBrowserError(error, 'playback');
    stop();
    status(userFacingError(error, 'status.playbackStart'), true);
  }
}
export function seekFromPlayhead(event, playhead) {
  const rect = playhead.parentElement.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  seekMix(ratio * timelineDuration(), false);
}
export function bindPlayheadSeeking() {
  document.querySelectorAll('[data-playhead]').forEach(playhead => {
    const waveContent = playhead.closest('.wave-content');
    if (!waveContent || waveContent.dataset.playheadDragBound === 'true') return;
    waveContent.dataset.playheadDragBound = 'true';
    // Start from the visible line or its immediate area. This lets a user
    // grab the playhead without having to hit a one-pixel stroke precisely.
    waveContent.addEventListener('pointerdown', event => {
      if (event.button !== 0 || playheadDragging) return;
      if (event.target instanceof Element && event.target.closest('.timeline-loop-handle, [data-cut-marker], [data-timeline-split-marker], [data-fade-handle], [data-region-selection-handle], [data-marker-id], [data-loop-id], [data-selection-all], [data-selection-clear], [data-selection-sync], [data-selection-silence], [data-cut-marker-add], [data-region-split], [data-region-trim], [data-region-ripple-delete], [data-automation-lane], [data-automation-remove], [data-timeline-zoom-out], [data-timeline-zoom-in]')) return;
      const canvas = event.target instanceof Element ? event.target.closest('[data-waveform]') : null;
      if (canvas) return;
      const rect = waveContent.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
      event.preventDefault();
      event.stopPropagation();
      playheadDragging = true;
      playheadWasPlaying = playing;
      draggedPlayhead = playhead;
      playheadPointerId = event.pointerId;
      try { waveContent.setPointerCapture(event.pointerId); } catch {}
      try {
        seekFromPlayhead(event, playhead);
      } catch (error) {
        console.error('Could not seek the playhead.', error);
        reportBrowserError(error, 'playback');
        stop();
      }
    }, true);
    waveContent.addEventListener('pointermove', event => {
      if (!playheadDragging || event.pointerId !== playheadPointerId || !draggedPlayhead) return;
      seekFromPlayhead(event, draggedPlayhead);
    });
    const finishDrag = event => {
      if (!playheadDragging || event.pointerId !== playheadPointerId) return;
      const capturedPlayhead = draggedPlayhead;
      playheadDragging = false;
      draggedPlayhead = null;
      playheadPointerId = null;
      try { waveContent.releasePointerCapture(event.pointerId); } catch {}
      if (playheadWasPlaying) seekMix(playheadOffset, true);
      playheadWasPlaying = false;
      capturedPlayhead?.blur();
    };
    waveContent.addEventListener('pointerup', finishDrag);
    waveContent.addEventListener('pointercancel', finishDrag);
    waveContent.addEventListener('lostpointercapture', finishDrag);
    playhead.addEventListener('keydown', event => {
      if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        event.stopPropagation();
        const name = playhead.dataset.playhead, buffer = tracks[name];
        if (!buffer) return;
        const selection = timelineSelections.get(name) || null;
        const next = extendTimelineSelection(
          selection,
          event.key === 'ArrowLeft' ? -1 : 1,
          playheadOffset,
          buffer.duration,
          0.1,
          1 / buffer.sampleRate,
        );
        if (next) setTimelineSelection(name, next.startSeconds, next.endSeconds);
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const duration = timelineDuration();
      const step = event.shiftKey ? 10 : 5;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? duration : playheadOffset + (event.key === 'ArrowRight' ? step : -step);
      seekMix(next);
    });
  });
}
function monitorPlaybackSignal() {
  if (!playing || !liveNodes.size) return;
  let peak = 0;
  let expectsSignal = false;
  for (const [name, nodes] of liveNodes) {
    const cfg = settings(name);
    if (!cfg.muted && cfg.volume > 0.001) expectsSignal = true;
    if (!nodes.meterAnalyser || !nodes.meterSamples) continue;
    nodes.meterAnalyser.getFloatTimeDomainData(nodes.meterSamples);
    for (const sample of nodes.meterSamples) peak = Math.max(peak, Math.abs(sample));
  }
  if (!expectsSignal || peak > 0.00001) {
    playbackSignalChecks = 0;
    return;
  }
  playbackSignalChecks += 1;
  if (playbackSignalChecks < 3) return;
  clearInterval(playbackSignalTimer);
  playbackSignalTimer = undefined;
  const error = new Error('Audio playback started but produced no signal. Check the output device and track graph.');
  console.error('Audio playback produced no signal.', error);
  reportBrowserError(error, 'playback-silent');
  let recovered = false;
  for (const [name, nodes] of liveNodes) {
    if (!nodes.dryOutput) continue;
    const cfg = settings(name);
    nodes.dryOutput.gain.setTargetAtTime(cfg.muted ? 0 : cfg.volume, audioCtx.currentTime, 0.015);
    recovered = true;
  }
  status(getLanguage() === 'en'
    ? (recovered ? 'No signal was detected in the effect graph. Direct track playback was enabled.' : 'Playback started but no audio signal was detected. Check the output device and track settings.')
    : (recovered ? 'Aucun signal n’a été détecté dans la chaîne d’effets. La lecture directe des pistes a été activée.' : 'La lecture a démarré mais aucun signal audio n’a été détecté. Vérifiez la sortie audio et les réglages des pistes.'), true);
}

export function startPlaybackSources(offset = playheadOffset) {
  const token = playbackToken;
  const entries = Object.entries(tracks);
  let completedSources = 0;
  if (playbackEndTimer) clearTimeout(playbackEndTimer);
  playbackEndTimer = undefined;
  liveMaster = createMasterLimiter(audioCtx);
  for (const [name, buffer] of entries) {
    const source = audioCtx.createBufferSource(), cfg = settings(name, offset);
    let nodes;
    try {
      nodes = createTrackNodes(audioCtx, source, name, cfg, liveMaster);
      schedulePan(nodes.panner, name, cfg, audioCtx.currentTime, offset, Math.max(0, buffer.duration - offset));
      scheduleBinauralOrbit(nodes.spatializer, automationByTrack[name]?.spatial3d, audioCtx.currentTime, offset, Math.max(0, buffer.duration - offset), time => combinedPan(getAutomationPan(name, time), cfg));
    } catch (error) {
      console.warn(`Falling back to a dry graph for ${name}.`, error);
      try { disposeTrackNodes(nodes); } catch {}
      nodes = createDryTrackNodes(audioCtx, source, cfg, liveMaster);
    }
    source.buffer = isMonoMode() ? getMonoBuffer(audioCtx, buffer) : buffer;
    source.onended = () => {
      if (token !== playbackToken) return;
      completedSources += 1;
      if (completedSources === entries.length) {
        playbackEndTimer = setTimeout(() => { if (token === playbackToken) stop(); }, effectTailSeconds() * 1000);
      }
    };
    // Apply the track's horizontal offset: the buffer starts playing at the
    // snapped sample grid position. If the playhead is before the track's
    // offset, nothing is audible for that track at this playhead position.
    const trackOffset = trackOffsets.get(name) || 0;
    const bufferOffset = Math.max(0, offset - trackOffset);
    const sourceOffset = Math.min(bufferOffset, Math.max(0, buffer.duration - 1 / buffer.sampleRate));
    source.start(0, sourceOffset);
    liveNodes.set(name, { source, ...nodes });
  }
  if (liveNodes.has('vocals')) voiceMeter = createVoiceMeter(audioCtx, liveNodes.get('vocals').gain);
  if (!liveNodes.size) throw new Error('No decoded audio track is available for playback.');
  playbackSignalChecks = 0;
  clearInterval(playbackSignalTimer);
  playbackSignalTimer = setInterval(monitorPlaybackSignal, 500);
}
export function createMasterLimiter(context) {
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-1, context.currentTime);
  limiter.knee.setValueAtTime(0, context.currentTime);
  limiter.ratio.setValueAtTime(20, context.currentTime);
  limiter.attack.setValueAtTime(0.003, context.currentTime);
  limiter.release.setValueAtTime(0.16, context.currentTime);
  limiter.connect(context.destination);
  return limiter;
}
export function effectTailSeconds() {
  let tail = 0;
  for (const name of Object.keys(tracks)) {
    const values = effectsByTrack[name] || effectDefaults;
    if (automationByTrack[name]?.spatial3d?.waypoints?.length) tail = Math.max(tail, 0.1);
    if (values.reverb > 0 && trackHasEffect('reverb', name)) tail = Math.max(tail, 1.7);
    if (values.delay > 0 && trackHasEffect('delay', name)) tail = Math.max(tail, 4.5);
    if ((values.vocalHighEcho > 0 && trackHasEffect('vocalHighEcho', name))
      || (values.vocalLowEcho > 0 && trackHasEffect('vocalLowEcho', name))) tail = Math.max(tail, 0.45);
  }
  return tail;
}

/**
 * Calculate fade curve progress based on curve type.
 * @param {number} progress - Progress from 0 to 1
 * @param {string} curveType - 'linear', 'exponential', or 'equal-power'
 * @returns {number} Gain value
 */
export function getFadeCurveProgress(progress, curveType) {
  const clamped = Math.max(0, Math.min(1, progress));
  if (curveType === 'linear') return clamped;
  if (curveType === 'exponential') return Math.pow(clamped, 2);
  // equal-power (default)
  return Math.sqrt(clamped);
}

/**
 * Get the fade envelope value at a specific time for a track.
 * Returns a value between 0 and 1 representing the fade gain.
 * @param {Array} fades - Array of fade objects from timelineFades
 * @param {number} time - Time in seconds
 * @returns {number} Gain value between 0 and 1
 */
export function getFadeEnvelopeAt(fades, time) {
  if (!fades || !fades.length) return 1;
  let gain = 1;
  for (const fade of fades) {
    const regionStart = fade.startSeconds;
    const regionEnd = fade.endSeconds;
    if (time < regionStart || time > regionEnd) continue;
    const regionDuration = regionEnd - regionStart;
    const fadeIn = fade.fadeInSeconds || 0;
    const fadeOut = fade.fadeOutSeconds || 0;
    const fadeInCurve = fade.fadeCurve || 'equal-power';
    const fadeOutCurve = fade.fadeCurve || 'equal-power';
    let gainAtTime = 1;
    if (fadeIn > 0 && time < regionStart + fadeIn) {
      const progress = (time - regionStart) / fadeIn;
      gainAtTime = getFadeCurveProgress(progress, fadeInCurve);
    } else if (fadeOut > 0 && time > regionEnd - fadeOut) {
      const progress = (regionEnd - time) / fadeOut;
      gainAtTime = getFadeCurveProgress(progress, fadeOutCurve);
    }
    gain = Math.min(gain, gainAtTime);
  }
  return gain;
}
export function animatePlayheads() {
  if (!playing || !audioCtx) { playheadFrame = undefined; updatePlayheads(); return; }
  if (paused) { playheadFrame = undefined; updatePlayheads(playheadOffset); return; }
  try {
    // Ducking shares the animation clock with the playhead to avoid another loop.
    const voiceLevel = voiceMeter ? readVoiceLevel(voiceMeter) : 0;
    updateTrackMeters();
    for (const [name, nodes] of liveNodes) {
      const offset = Math.max(0, audioCtx.currentTime - playStartedAt);
      const config = settings(name, offset);
      // Apply fade envelope if present
      const fadeGain = getFadeEnvelopeAt(timelineFades.get(name) || [], offset);
      // Apply crossfade envelope if present
      const crossfadeGain = getCrossfadeEnvelopeAt(name, offset);
      // Apply silence envelope if present (cuts playback inside silenced ranges)
      const silenceGain = getSilenceEnvelopeAt(timelineSilenceRanges.get(name) || [], offset);
      nodes.gain.gain.setTargetAtTime(config.muted ? 0 : config.volume * fadeGain * crossfadeGain * silenceGain, audioCtx.currentTime, 0.018);
      if (nodes.effects.ducking) updateVoiceDucking(nodes.effects.ducking, voiceLevel, config.effects.ducking, audioCtx, true);
      if (nodes.effects.deEsser) updateDeEsser(nodes.effects.deEsser, config.effects.deEsser, audioCtx, true);
      if (nodes.effects.gate) updateNoiseGate(nodes.effects.gate, config.effects.gate, audioCtx, true);
      if (Object.keys(automationByTrack[name]?.lanes || {}).some(key => key !== 'volume' && !['ducking', 'deEsser', 'gate'].includes(key))) updateTrackEffects(nodes, config.effects, audioCtx, voiceLevel);
    }
    if (!playheadDragging) playheadOffset = Math.min(timelineDuration(), Math.max(0, audioCtx.currentTime - playStartedAt));
    // Loop handling: when playback reaches the end of an active loop on any
    // track, jump back to its start by really seeking the audio sources (no
    // click / glitch). All tracks are scanned so a loop active on a track
    // other than the first one is also honoured.
    let activeLoop = null;
    for (const trackName of Object.keys(tracks)) {
      const loop = getActiveLoop(trackName);
      if (!loop) continue;
      const buffer = tracks[trackName];
      const sampleRate = buffer?.sampleRate || 44100;
      if (playheadOffset >= loop.endSeconds - 1 / sampleRate) {
        activeLoop = loop;
        break;
      }
    }
    if (activeLoop) {
      seekMix(activeLoop.startSeconds, true);
    }
    updatePlayheads(playheadOffset);
    playheadFrame = requestAnimationFrame(animatePlayheads);
  } catch (error) {
    console.error('Live mixer update failed.', error);
    reportBrowserError(error, 'playback');
    stop();
    status(userFacingError(error, 'status.playbackChange'), true);
  }
}
import { apiJson, uploadFormDataWithProgress } from './audio/api-client.js';
export { apiJson, uploadFormDataWithProgress };

export function stop() {
  playbackToken += 1;
  if (playbackEndTimer) clearTimeout(playbackEndTimer);
  playbackEndTimer = undefined;
  if (playbackSignalTimer) clearInterval(playbackSignalTimer);
  playbackSignalTimer = undefined;
  playbackSignalChecks = 0;
  if (playheadFrame) cancelAnimationFrame(playheadFrame);
  playheadFrame = undefined;
  voiceMeter = undefined;
  liveNodes.forEach(nodes => {
    nodes.source.onended = null;
    try { nodes.source.stop(); } catch {}
    disposeTrackNodes(nodes);
  });
  liveNodes = new Map();
  clearTrackMeters();
  liveMaster?.disconnect();
  liveMaster = undefined;
  playing = false;
  paused = false;
  playheadOffset = 0;
  updatePlayheads();
  setTransportState();
}
export async function rebuildPlaybackGraph() {
  if (!playing || !audioCtx) return;
  const offset = paused ? playheadOffset : Math.max(0, audioCtx.currentTime - playStartedAt);
  const preservePause = paused;
  stop();
  playheadOffset = offset;
  if (hasVocalPitchEffectActive()) await ensureVocalPitchWorklet(audioCtx);
  if (!preservePause) return playMix();

  // Recreate paused sources while the audio context stays suspended.
  playStartedAt = audioCtx.currentTime - offset;
  playing = true;
  paused = true;
  setTransportState('paused');
  startPlaybackSources(offset);
  updatePlayheads(offset);
}
export async function playMix() {
  if (playing && audioCtx) {
    try {
      if (paused || audioCtx.state !== 'running') {
        await audioCtx.resume();
        if (audioCtx.state !== 'running') throw new Error('The audio context did not resume.');
        paused = false;
        setTransportState('playing');
        playheadFrame ??= requestAnimationFrame(animatePlayheads);
      } else {
        await audioCtx.suspend();
        paused = true;
        playheadOffset = Math.max(0, audioCtx.currentTime - playStartedAt);
        updatePlayheads(playheadOffset);
        setTransportState('paused');
      }
    } catch (error) {
      console.error('Could not change playback state.', error);
      reportBrowserError(error, 'playback');
      status(userFacingError(error, 'status.playbackChange'), true);
    }
    return;
  }

  if (!Object.keys(tracks).length) return;
  const startOffset = playheadOffset;
  stop();
  playheadOffset = startOffset;
  try {
    ensureAudioContext();
    if (hasVocalPitchEffectActive()) await ensureVocalPitchWorklet(audioCtx);
    // A context created after a long Demucs task is commonly suspended by Chrome.
    await audioCtx.resume();
    if (audioCtx.state !== 'running') throw new Error('The audio context did not resume.');
    playStartedAt = audioCtx.currentTime - playheadOffset;
    playbackToken += 1;
    playing = true;
    paused = false;
    setTransportState('playing');
    startPlaybackSources(playheadOffset);
    updatePlayheads(playheadOffset);
    playheadFrame = requestAnimationFrame(animatePlayheads);
  } catch (error) {
    stop();
    console.error('Audio playback could not start.', error);
    reportBrowserError(error, 'playback');
    status(userFacingError(error, 'status.playbackStart'), true);
  }
}

/**
 * Seek the playhead to a named marker on a track (or the first track with
 * that marker) and restart playback if it was playing.
 * @param {string} name - Track name
 * @param {string} markerId - Marker id
 * @returns {boolean} True when the seek was applied
 */
export function seekToMarker(name, markerId) {
  const markers = getNamedMarkers(name);
  const marker = markers.find(m => m.id === markerId);
  if (!marker) return false;
  return seekMix(marker.timeSeconds, true);
}

/**
 * Seek the playhead to the start of an active loop on a track and restart
 * playback if it was playing.
 * @param {string} name - Track name
 * @param {string} loopId - Loop id
 * @returns {boolean} True when the seek was applied
 */
export function seekToLoopStart(name, loopId) {
  const loops = getLoopMarkers(name);
  const loop = loops.find(l => l.id === loopId && l.active);
  if (!loop) return false;
  return seekMix(loop.startSeconds, true);
}
