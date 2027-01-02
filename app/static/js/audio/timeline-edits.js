import { $, tracks, audioCtx, playing, playheadOffset, playStartedAt, formatTime, timelineDuration, markProjectDirty, updatePlayheads, updateLiveMix, seekMix, status, stemInfo, liveNodes, invalidatePyramidForTrack } from '../audio-engine.js';
import { t, onLanguageChange } from '../i18n.js';
import { createTimelineSelection, normalizeTimelineFades, normalizeTimelineSilenceRanges, updateTimelineFadeDuration, applyTimelineSilenceRanges, formatTimelineTick, FADE_CURVES, normalizeTimelineCrossfades, createTimelineCrossfade, removeTimelineCrossfade, CROSSFADE_CURVES, getFadeCurveProgress, getFadeEnvelopeAt, trimTimelineRegion, rippleTimelineSelections } from '../timeline-units.mjs';
import { updateTimelineCrossfade as updateTimelineCrossfadeCore } from '../timeline-units.mjs';
import { timelineSelections, timelineBaseBuffers, timelineSilenceRanges, timelineFades, timelineCrossfades } from './timeline-state.js';
import { clearTimelineCutMarkers, getTimelineSegments } from './timeline-cuts.js';
import { drawWaveform } from './waveform-view.js';
import { updateRegionSelection } from './region-selection.js';
import { renderRegionVisuals } from './timeline-visuals.js';
let timelineFadeDragState = null;

// Generate SVG path for a fade curve.
// type: 'linear' | 'exponential' | 'equal-power'
// direction: 'in' (fade in: 0->1) or 'out' (fade out: 1->0)
// ratio: fade duration as fraction of region (0-1)
function getFadeCurvePath(type, direction, ratio) {
  const start = direction === 'in' ? 0 : 100 - ratio * 100;
  const end = direction === 'in' ? ratio * 100 : 100;
  const yStart = direction === 'in' ? 94 : 24;
  const yEnd = direction === 'in' ? 24 : 94;
  if (type === 'linear') {
    return `M ${start} ${yStart} L ${end} ${yEnd}`;
  }
  // Equal-power (square root): x = t^2 for fade in, x = 1 - (1-t)^2 for fade out
  // Exponential: steeper curve
  const ctrl1Ratio = type === 'exponential' ? 0.2 : 0.35;
  const ctrl2Ratio = type === 'exponential' ? 0.8 : 0.72;
  const ctrl1X = start + (end - start) * ctrl1Ratio;
  const ctrl1Y = yStart;
  const ctrl2X = start + (end - start) * ctrl2Ratio;
  const ctrl2Y = yEnd;
  return `M ${start} ${yStart} C ${ctrl1X} ${ctrl1Y} ${ctrl2X} ${ctrl2Y} ${end} ${yEnd}`;
}

export function setTimelineSelection(name, startSeconds, endSeconds) {
  if (!tracks[name]) return false;
  const selection = endSeconds === null
    ? null
    : createTimelineSelection(startSeconds, endSeconds);
  if (selection) timelineSelections.set(name, selection);
  else timelineSelections.delete(name);
  updateRegionSelection(name);
  renderTimelineFadeHandles(name);
  renderRegionVisuals(name);
  return true;
}

export function getTimelineSelection(name) {
  const selection = timelineSelections.get(name);
  return selection ? { ...selection } : null;
}

export function getTimelineSelections() {
  return Object.fromEntries([...timelineSelections].map(([name, selection]) => [name, { ...selection }]));
}

export function restoreTimelineSelections(payload = {}) {
  timelineSelections.clear();
  for (const [name, buffer] of Object.entries(tracks)) {
    const selection = payload?.[name];
    if (selection && Number.isFinite(selection.startSeconds) && Number.isFinite(selection.endSeconds)) {
      const startSeconds = Math.max(0, Math.min(buffer.duration, selection.startSeconds));
      const endSeconds = Math.max(0, Math.min(buffer.duration, selection.endSeconds));
      if (endSeconds - startSeconds >= 1 / buffer.sampleRate) {
        timelineSelections.set(name, createTimelineSelection(startSeconds, endSeconds));
      }
    }
    updateRegionSelection(name);
    renderTimelineFadeHandles(name);
    renderRegionVisuals(name);
  }
}

function renderTimelineEdits(name) {
  const source = timelineBaseBuffers.get(name);
  if (!source) return false;
  const ranges = timelineSilenceRanges.get(name) || [];
  if (!ranges.length) {
    tracks[name] = source;
    invalidatePyramidForTrack(name);
    drawWaveform(name, source);
    updateRegionSelection(name);
    renderRegionVisuals(name);
    updateLiveMix();
    return true;
  }
  const rendered = audioCtx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let channel = 0; channel < source.numberOfChannels; channel += 1) {
    const samples = new Float32Array(source.length);
    source.copyFromChannel(samples, channel);
    applyTimelineSilenceRanges(samples, source.sampleRate, ranges);
    rendered.copyToChannel(samples, channel);
  }
  tracks[name] = rendered;
  invalidatePyramidForTrack(name);
  drawWaveform(name, rendered);
  updateRegionSelection(name);
  renderRegionVisuals(name);
  updateLiveMix();
  return true;
}

export function setTimelineBaseBuffer(name, buffer) {
  if (!name || !buffer) return false;
  timelineBaseBuffers.set(name, buffer);
  return renderTimelineEdits(name);
}

export function getTimelineSilenceRanges() {
  return Object.fromEntries([...timelineSilenceRanges].map(([name, ranges]) => [
    name, ranges.map(range => ({ ...range })),
  ]));
}

export function restoreTimelineSilenceRanges(payload = {}) {
  timelineSilenceRanges.clear();
  for (const [name, buffer] of Object.entries(tracks)) {
    const ranges = payload?.[name];
    if (!Array.isArray(ranges)) continue;
    const normalized = normalizeTimelineSilenceRanges(ranges, buffer.duration);
    if (normalized.length) timelineSilenceRanges.set(name, normalized);
  }
  Object.keys(tracks).forEach(name => renderTimelineEdits(name));
}

export function getTimelineFades() {
  return Object.fromEntries([...timelineFades].map(([name, fades]) => [
    name, fades.map(fade => ({ ...fade })),
  ]));
}

function normalizeRestoredFades(fades, buffer) {
  if (!Array.isArray(fades) || !buffer?.duration) return [];
  const candidates = [];
  const boundsByRegion = new Map();
  const channels = new Set();
  const invalidRegions = new Set();
  for (const fade of fades.slice(0, 10_000)) {
    if (!fade || typeof fade !== 'object') continue;
    const { regionId, channel } = fade;
    const values = [fade.startSeconds, fade.endSeconds, fade.fadeInSeconds, fade.fadeOutSeconds];
    if (typeof regionId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(regionId)
        || !Number.isInteger(channel) || channel < 0 || channel >= buffer.numberOfChannels
        || values.some(value => !Number.isFinite(value))) continue;
    const startSeconds = Math.max(0, Math.min(buffer.duration, fade.startSeconds));
    const endSeconds = Math.max(0, Math.min(buffer.duration, fade.endSeconds));
    const regionDuration = endSeconds - startSeconds;
    if (regionDuration <= 0) continue;
    let fadeInSeconds = Math.max(0, fade.fadeInSeconds);
    let fadeOutSeconds = Math.max(0, fade.fadeOutSeconds);
    const total = fadeInSeconds + fadeOutSeconds;
    if (!total) continue;
    if (total > regionDuration) {
      const ratio = regionDuration / total;
      fadeInSeconds *= ratio;
      fadeOutSeconds *= ratio;
    }
    const previousBounds = boundsByRegion.get(regionId);
    const channelKey = `${regionId}:${channel}`;
    if ((previousBounds && (previousBounds.startSeconds !== startSeconds || previousBounds.endSeconds !== endSeconds))
        || channels.has(channelKey)) {
      invalidRegions.add(regionId);
      continue;
    }
    boundsByRegion.set(regionId, { startSeconds, endSeconds });
    channels.add(channelKey);
    candidates.push({
      regionId, startSeconds, endSeconds, channel, fadeInSeconds, fadeOutSeconds,
      fadeCurve: FADE_CURVES.includes(fade.fadeCurve) ? fade.fadeCurve : 'equal-power',
    });
  }
  return normalizeTimelineFades(candidates.filter(fade => !invalidRegions.has(fade.regionId)), buffer.duration, buffer.numberOfChannels);
}

export function restoreTimelineFades(payload = {}) {
  timelineFades.clear();
  for (const [name, buffer] of Object.entries(tracks)) {
    const normalized = normalizeRestoredFades(payload?.[name], buffer);
    if (normalized.length) timelineFades.set(name, normalized);
  }
  Object.keys(tracks).forEach(name => renderTimelineFadeHandles(name));
}

function timelineFadeForSegment(name, segment) {
  const buffer = tracks[name];
  if (!buffer) return [];
  const tolerance = 1 / buffer.sampleRate;
  return (timelineFades.get(name) || []).filter(fade =>
    Math.abs(fade.startSeconds - segment.startSeconds) <= tolerance
    && Math.abs(fade.endSeconds - segment.endSeconds) <= tolerance);
}

/** Set one side of the fade on every channel of a timeline region. */
export function setTimelineFadeDuration(name, startSeconds, endSeconds, requestedSeconds, direction = 'in') {
  const source = timelineBaseBuffers.get(name) || tracks[name];
  if (!source || ![startSeconds, endSeconds, requestedSeconds].every(Number.isFinite)
      || startSeconds < 0 || endSeconds <= startSeconds || endSeconds > source.duration
      || requestedSeconds < 0 || !['in', 'out'].includes(direction)) return false;
  const existing = timelineFades.get(name) || [];
  const regionFades = timelineFadeForSegment(name, { startSeconds, endSeconds });
  const regionId = regionFades[0]?.regionId
    || `region-${Math.round(startSeconds * source.sampleRate)}-${Math.round(endSeconds * source.sampleRate)}`;
  const result = updateTimelineFadeDuration(existing, {
    durationSeconds: source.duration,
    channelCount: source.numberOfChannels,
    regionId,
    startSeconds,
    endSeconds,
    requestedSeconds,
    direction,
  });
  if (!result.changed) return false;
  if (result.fades.length) timelineFades.set(name, result.fades);
  else timelineFades.delete(name);
  renderTimelineFadeHandles(name);
  return true;
}

/** Change the fade curve type for a region's fade-in or fade-out. */
export function updateTimelineFadeCurve(name, startSeconds, endSeconds, fadeCurve, direction) {
  const source = timelineBaseBuffers.get(name) || tracks[name];
  if (!source || !['in', 'out'].includes(direction) || !FADE_CURVES.includes(fadeCurve)) return false;
  const existing = timelineFades.get(name) || [];
  const regionFades = timelineFadeForSegment(name, { startSeconds, endSeconds });
  const regionId = regionFades[0]?.regionId;
  if (!regionId) return false;
  const result = updateTimelineFadeCurveFn(existing, {
    durationSeconds: source.duration,
    channelCount: source.numberOfChannels,
    regionId,
    startSeconds,
    endSeconds,
    fadeCurve,
    direction,
  });
  if (!result.changed) return false;
  if (result.fades.length) timelineFades.set(name, result.fades);
  else timelineFades.delete(name);
  renderTimelineFadeHandles(name);
  return true;
}

// Re-export from timeline-units for internal use
import { updateTimelineFadeCurve as updateTimelineFadeCurveFn } from '../timeline-units.mjs';

export function setTimelineFadeIn(name, startSeconds, endSeconds, requestedSeconds) {
  return setTimelineFadeDuration(name, startSeconds, endSeconds, requestedSeconds, 'in');
}
export function setTimelineFadeOut(name, startSeconds, endSeconds, requestedSeconds) {
  return setTimelineFadeDuration(name, startSeconds, endSeconds, requestedSeconds, 'out');
}

/**
 * Open an integrated curve-selection modal (fade or crossfade) styled like
 * the application's other modals (fx-modal / fx-dialog / changelog-header).
 * @param {string} name - Track name
 * @param {string} modalType - 'fade' | 'crossfade' (used for CSS class names)
 * @param {string} eyebrowLabel - Eyebrow label shown above the title
 * @param {string[]} curves - List of curve keys (FADE_CURVES or CROSSFADE_CURVES)
 * @param {string} currentCurve - Currently active curve key
 * @param {Function} onSelect - Callback(curve) returning true if changed
 * @param {string} statusKey - i18n key for the status message
 * @param {string} statusTrack - Localised track label for status
 */
function openCurveModal(name, modalType, eyebrowLabel, description, curves, currentCurve, onSelect, statusKey, statusTrack) {
  // Remove any existing curve modal of this type
  const existing = document.querySelector(`.${modalType}-curve-modal`);
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.className = `fx-modal ${modalType}-curve-modal`;
  modal.setAttribute('aria-hidden', 'false');

  const backdrop = document.createElement('div');
  backdrop.className = 'fx-modal-backdrop';
  backdrop.setAttribute('data-modal-close', '');

  const dialog = document.createElement('section');
  dialog.className = `fx-dialog ${modalType}-curve-dialog`;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', `${modalType}CurveModalTitle`);

  const dialogTop = document.createElement('header');
  dialogTop.className = 'changelog-header';

  const headerDiv = document.createElement('div');

  const eyebrow = document.createElement('p');
  eyebrow.className = 'eyebrow';
  eyebrow.textContent = eyebrowLabel;

  const title = document.createElement('h2');
  title.id = `${modalType}CurveModalTitle`;
  title.textContent = t('timeline.curveModal.title');

  const descriptionEl = document.createElement('p');
  descriptionEl.textContent = description;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'fx-close';
  closeBtn.setAttribute('data-modal-close', '');
  closeBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  const content = document.createElement('div');
  content.className = 'fx-modal-content';

  const curveList = document.createElement('div');
  curveList.className = 'curve-options';

  curves.forEach(curve => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'curve-option';
    button.textContent = t(`curve.${curve}`) || curve;
    button.setAttribute('aria-checked', curve === currentCurve);
    if (curve === currentCurve) {
      button.style.background = '#2a2f3a';
      button.style.borderColor = '#667a3f';
    }
    button.addEventListener('click', () => {
      const changed = onSelect(curve);
      if (changed && statusKey) {
        status(t(statusKey, {
          track: statusTrack,
          curve,
        }));
      }
      closeModal();
    });
    curveList.append(button);
  });

  headerDiv.append(eyebrow, title, descriptionEl);
  dialogTop.append(headerDiv, closeBtn);
  content.append(curveList);
  dialog.append(dialogTop, content);
  modal.append(backdrop, dialog);
  document.body.append(modal);

  // Animate open
  requestAnimationFrame(() => {
    modal.classList.add('is-open');
  });

  let closed = false;
  const closeModal = () => {
    if (closed) return;
    closed = true;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    document.removeEventListener('keydown', onEscape);
    setTimeout(() => modal.remove(), 240);
  };

  const onEscape = e => { if (e.key === 'Escape') closeModal(); };
  document.addEventListener('keydown', onEscape);

  backdrop.addEventListener('click', closeModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  closeBtn.addEventListener('click', closeModal);

  const firstButton = curveList.querySelector('button');
  if (firstButton) firstButton.focus();
}

function bindTimelineFadeHandles(stage, name) {
  if (stage.dataset.fadeHandlesBound === 'true') return;
  stage.dataset.fadeHandlesBound = 'true';
  stage.addEventListener('pointerdown', event => {
    const handle = event.target instanceof Element ? event.target.closest('[data-fade-handle]') : null;
    if (!handle || event.button !== 0 || timelineFadeDragState) return;
    const direction = handle.dataset.fadeDirection;
    event.preventDefault();
    event.stopPropagation();
    timelineFadeDragState = {
      stage, name, pointerId: event.pointerId,
      direction,
      startSeconds: Number(handle.dataset.fadeStart),
      endSeconds: Number(handle.dataset.fadeEnd),
      initialSeconds: Number(handle.dataset.fadeValue),
      currentSeconds: Number(handle.dataset.fadeValue),
      changed: false,
    };
    try { stage.setPointerCapture(event.pointerId); } catch {}
  });
  stage.addEventListener('pointermove', event => {
    const drag = timelineFadeDragState;
    if (!drag || drag.stage !== stage || drag.pointerId !== event.pointerId) return;
    const rect = stage.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
    const pointerSeconds = ratio * tracks[name].duration;
    const requested = drag.direction === 'out'
      ? drag.endSeconds - pointerSeconds
      : pointerSeconds - drag.startSeconds;
    if (!setTimelineFadeDuration(name, drag.startSeconds, drag.endSeconds, Math.max(0, requested), drag.direction)) return;
    const key = drag.direction === 'out' ? 'fadeOutSeconds' : 'fadeInSeconds';
    drag.currentSeconds = Math.max(0, ...timelineFadeForSegment(name, drag).map(fade => fade[key]));
    drag.changed = true;
    // Real-time fade preview during drag
    if (playing && audioCtx && liveNodes.has(name)) {
      const nodes = liveNodes.get(name);
      const offset = Math.max(0, audioCtx.currentTime - playStartedAt);
      const gain = getFadeEnvelopeAt(timelineFades.get(name) || [], offset);
      nodes.gain.gain.setTargetAtTime(gain, audioCtx.currentTime, 0.005);
    }
  });
  const finishDrag = (event, cancelled = false) => {
    const drag = timelineFadeDragState;
    if (!drag || drag.stage !== stage || drag.pointerId !== event.pointerId) return;
    timelineFadeDragState = null;
    try { stage.releasePointerCapture(event.pointerId); } catch {}
    if (cancelled) {
      setTimelineFadeDuration(name, drag.startSeconds, drag.endSeconds, drag.initialSeconds, drag.direction);
      return;
    }
    if (drag.changed) {
      markProjectDirty();
      status(t(drag.direction === 'out' ? 'timeline.fadeOutChanged' : 'timeline.fadeInChanged', {
        track: t(stemInfo[name]?.titleKey || 'stem.accompaniment'),
        duration: formatTimelineTick(drag.currentSeconds, 0.01),
      }));
    }
  };
  stage.addEventListener('pointerup', event => finishDrag(event));
  stage.addEventListener('pointercancel', event => finishDrag(event, true));
  stage.addEventListener('lostpointercapture', event => finishDrag(event, true));
  stage.addEventListener('keydown', event => {
    const handle = event.target instanceof Element ? event.target.closest('[data-fade-handle]') : null;
    if (!handle) return;
    const direction = handle.dataset.fadeDirection;
    const startSeconds = Number(handle.dataset.fadeStart);
    const endSeconds = Number(handle.dataset.fadeEnd);
    const currentSeconds = Number(handle.dataset.fadeValue);
    const step = event.shiftKey ? 1 : 0.1;
    let nextSeconds;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') nextSeconds = currentSeconds - step;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') nextSeconds = currentSeconds + step;
    else if (event.key === 'Home') nextSeconds = 0;
    else if (event.key === 'End') nextSeconds = endSeconds - startSeconds;
    else if (event.key === 'c' || event.key === 'C') {
      // Cycle fade curve type
      event.preventDefault();
      event.stopPropagation();
      const records = timelineFadeForSegment(name, { startSeconds, endSeconds });
      const currentCurve = records.find(fade =>
        (direction === 'in' ? fade.fadeInSeconds : fade.fadeOutSeconds) > 0
      )?.fadeCurve || 'equal-power';
      const currentIndex = FADE_CURVES.indexOf(currentCurve);
      const nextCurve = FADE_CURVES[(currentIndex + 1) % FADE_CURVES.length];
      if (updateTimelineFadeCurve(name, startSeconds, endSeconds, nextCurve, direction)) {
        markProjectDirty();
        renderTimelineFadeHandles(name, handle.dataset.fadeKey);
        status(t('timeline.fadeCurveChanged', {
          track: t(stemInfo[name]?.titleKey || 'stem.accompaniment'),
          curve: nextCurve,
        }));
      }
      return;
    }
    else return;
    event.preventDefault();
    event.stopPropagation();
    if (!setTimelineFadeDuration(name, startSeconds, endSeconds, nextSeconds, direction)) return;
    markProjectDirty();
    const key = handle.dataset.fadeKey;
    renderTimelineFadeHandles(name, key);
    status(t(direction === 'out' ? 'timeline.fadeOutChanged' : 'timeline.fadeInChanged', {
      track: t(stemInfo[name]?.titleKey || 'stem.accompaniment'),
      duration: formatTimelineTick(Math.max(0, nextSeconds), 0.01),
    }));
  });
  // Right-click for curve selection — integrated modal styled like the app
  stage.addEventListener('contextmenu', event => {
    const handle = event.target instanceof Element ? event.target.closest('[data-fade-handle]') : null;
    if (!handle) return;
    event.preventDefault();
    event.stopPropagation();

    const direction = handle.dataset.fadeDirection;
    const startSeconds = Number(handle.dataset.fadeStart);
    const endSeconds = Number(handle.dataset.fadeEnd);
    const records = timelineFadeForSegment(name, { startSeconds, endSeconds });
    const currentCurve = records.find(fade =>
      (direction === 'in' ? fade.fadeInSeconds : fade.fadeOutSeconds) > 0
    )?.fadeCurve || 'equal-power';

    const trackLabel = t(stemInfo[name]?.titleKey || 'stem.accompaniment');

    openCurveModal(
      name,
      'fade',
      t('timeline.curveModal.eyebrowFade'),
      t('timeline.curveModal.descriptionFade'),
      FADE_CURVES,
      currentCurve,
      (curve) => {
        const changed = updateTimelineFadeCurve(name, startSeconds, endSeconds, curve, direction);
        if (changed) {
          markProjectDirty();
          renderTimelineFadeHandles(name, handle.dataset.fadeKey);
        }
        return changed;
      },
      'timeline.fadeCurveChanged',
      trackLabel
    );
  });
}

export function renderTimelineFadeHandles(name, focusKey = null) {
  const stage = document.querySelector(`[data-waveform="${name}"]`)?.closest('.waveform-stage');
  const buffer = tracks[name];
  if (!stage || !buffer || buffer.duration <= 0) return;
  const selection = timelineSelections.get(name);
  const existingLayer = stage.querySelector('[data-fade-handles]');
  if (!selection) {
    if (existingLayer) {
      existingLayer.replaceChildren();
      existingLayer.hidden = true;
    }
    return;
  }
  bindTimelineFadeHandles(stage, name);
  let layer = existingLayer;
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'timeline-fade-handles';
    layer.dataset.fadeHandles = name;
    layer.setAttribute('role', 'group');
    stage.append(layer);
  }
  layer.hidden = false;
  const trackLabel = t(stemInfo[name]?.titleKey || 'stem.accompaniment');
  layer.setAttribute('aria-label', t('timeline.fadeGroup', { track: trackLabel }));
  layer.replaceChildren();
  for (const segment of getTimelineSegments(name)) {
    const regionDuration = segment.endSeconds - segment.startSeconds;
    if (regionDuration <= 0) continue;
    const records = timelineFadeForSegment(name, segment);
    const fadeInSeconds = Math.max(0, ...records.map(fade => fade.fadeInSeconds));
    const fadeOutSeconds = Math.max(0, ...records.map(fade => fade.fadeOutSeconds));
    const fadeInCurve = records.find(fade => fade.fadeInSeconds > 0)?.fadeCurve || 'equal-power';
    const fadeOutCurve = records.find(fade => fade.fadeOutSeconds > 0)?.fadeCurve || 'equal-power';
    const startRatio = segment.startSeconds / buffer.duration;
    const widthRatio = regionDuration / buffer.duration;
    const fadeInRatio = Math.max(0, Math.min(1, fadeInSeconds / regionDuration));
    const fadeOutRatio = Math.max(0, Math.min(1, fadeOutSeconds / regionDuration));
    const key = `${Math.round(segment.startSeconds * buffer.sampleRate)}-${Math.round(segment.endSeconds * buffer.sampleRate)}`;
    const startLabel = formatTimelineTick(segment.startSeconds, 0.01);
    const endLabel = formatTimelineTick(segment.endSeconds, 0.01);
    const control = document.createElement('div');
    control.className = 'timeline-fade-control';
    control.style.left = `${startRatio * 100}%`;
    control.style.width = `${widthRatio * 100}%`;
    const ramp = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ramp.classList.add('timeline-fade-ramp');
    ramp.setAttribute('viewBox', '0 0 100 100');
    ramp.setAttribute('preserveAspectRatio', 'none');
    ramp.setAttribute('fill', 'none');
    ramp.setAttribute('aria-hidden', 'true');
    if (fadeInSeconds > 0) {
      const curve = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      curve.classList.add('timeline-fade-in-curve');
      curve.setAttribute('d', getFadeCurvePath(fadeInCurve, 'in', fadeInRatio));
      ramp.append(curve);
    }
    if (fadeOutSeconds > 0) {
      const curve = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      curve.classList.add('timeline-fade-out-curve');
      curve.setAttribute('d', getFadeCurvePath(fadeOutCurve, 'out', fadeOutRatio));
      ramp.append(curve);
    }
    const addHandle = (direction, seconds, ratio) => {
      const isFadeOut = direction === 'out';
      const oppositeSeconds = isFadeOut ? fadeInSeconds : fadeOutSeconds;
      const position = isFadeOut ? 100 - ratio * 100 : ratio * 100;
      const endpointY = seconds > 0 ? 24 : 94;
      const label = t(isFadeOut ? 'timeline.fadeOutHandleLabel' : 'timeline.fadeInHandleLabel', {
        track: trackLabel, start: startLabel, end: endLabel,
      });
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = `timeline-fade-handle timeline-fade-${direction}-handle`;
      handle.dataset.fadeHandle = name;
      handle.dataset.fadeDirection = direction;
      handle.dataset.fadeKey = `${key}-${direction}`;
      handle.dataset.fadeStart = String(segment.startSeconds);
      handle.dataset.fadeEnd = String(segment.endSeconds);
      handle.dataset.fadeValue = String(seconds);
      handle.style.left = `${position}%`;
      handle.style.top = `${endpointY}%`;
      if ((!isFadeOut && segment.startSeconds === 0 && seconds === 0)
          || (isFadeOut && segment.endSeconds === buffer.duration && seconds === 0)) {
        handle.style.transform = isFadeOut ? 'translate(-100%, -50%)' : 'translate(0, -50%)';
      }
      handle.setAttribute('role', 'slider');
      handle.setAttribute('tabindex', '0');
      handle.setAttribute('aria-label', label);
      handle.setAttribute('aria-valuemin', '0');
      handle.setAttribute('aria-valuemax', String(Math.max(0, regionDuration - oppositeSeconds)));
      handle.setAttribute('aria-valuenow', String(seconds));
      handle.setAttribute('aria-valuetext', t(isFadeOut ? 'timeline.fadeOutValue' : 'timeline.fadeInValue', { duration: formatTimelineTick(seconds, 0.01) }));
      handle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End');
      handle.title = label;
      control.append(handle);
    };
    addHandle('in', fadeInSeconds, fadeInRatio);
    addHandle('out', fadeOutSeconds, fadeOutRatio);
    control.prepend(ramp);
    layer.append(control);
  }
  if (focusKey) layer.querySelector(`[data-fade-key="${focusKey}"]`)?.focus({ preventScroll: true });
  renderRegionVisuals(name);
}

onLanguageChange(() => Object.keys(tracks).forEach(name => renderTimelineFadeHandles(name)));

export function silenceTimelineSelection(name) {
  const source = timelineBaseBuffers.get(name);
  const selection = timelineSelections.get(name);
  if (!source || !selection) return false;
  const existing = timelineSilenceRanges.get(name) || [];
  const ranges = normalizeTimelineSilenceRanges([
    ...existing,
    { startSeconds: selection.startSeconds, endSeconds: selection.endSeconds },
  ], source.duration);
  if (ranges.length > 10_000) return false;
  timelineSilenceRanges.set(name, ranges);
  renderTimelineEdits(name);
  renderRegionVisuals(name);
  // If playback is active, restart sources so they pick up the silenced buffer immediately
  // and stop emitting audio from the previously playing (non-silenced) buffer segments.
  if (playing && audioCtx) {
    seekMix(playheadOffset, true);
  }
  markProjectDirty();
  return true;
}

export function clearTimelineSelection(name) {
  return setTimelineSelection(name, null, null);
}

/** Restore one track's waveform edits to its decoded project audio. */

export function resetTimelineTrackEdits(name) {
  const source = timelineBaseBuffers.get(name);
  if (!source || !tracks[name]) return false;
  timelineSilenceRanges.delete(name);
  timelineFades.delete(name);
  timelineSelections.delete(name);
  tracks[name] = source;
  invalidatePyramidForTrack(name);
  drawWaveform(name, source);
  updateRegionSelection(name);
  renderRegionVisuals(name);
  if (playing && audioCtx) seekMix(playheadOffset);
  else updateLiveMix();
  return true;
}

export function selectEntireTimeline(name) {
  const buffer = tracks[name];
  if (!buffer || buffer.duration <= 0) return false;
  return setTimelineSelection(name, 0, buffer.duration);
}

/**
 * Met à l'échelle proportionnellement la sélection active d'une piste après un
 * changement de durée du buffer (changement de tempo).
 * Recalcule startSeconds / endSeconds = valeur × scale, clampé dans [0, buffer.duration].
 * Non destructif : seule la sélection en mémoire est modifiée, le buffer audio
 * n'est jamais touché.
 * @param {string} name - Nom de la piste
 * @param {number} scale - Facteur de mise à l'échelle (newDuration / oldDuration)
 * @returns {boolean} True si la sélection a été modifiée
 */
export function scaleTimelineSelection(name, scale) {
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError('scale must be greater than zero.');
  const buffer = tracks[name];
  if (!buffer) return false;
  const selection = timelineSelections.get(name);
  if (!selection) return false;
  const newDuration = buffer.duration;
  const sample = 1 / buffer.sampleRate;
  const start = Math.max(0, Math.min(newDuration, selection.startSeconds * scale));
  let end = Math.max(0, Math.min(newDuration, selection.endSeconds * scale));
  if (end - start < sample) {
    clearTimelineSelection(name);
    return true;
  }
  if (start !== selection.startSeconds || end !== selection.endSeconds) {
    return setTimelineSelection(name, start, end);
  }
  return true;
}

export function synchronizeTimelineSelection(name) {
  const selection = timelineSelections.get(name);
  if (!selection) return { synced: 0, skipped: 0 };
  let synced = 0, skipped = 0;
  for (const [targetName, buffer] of Object.entries(tracks)) {
    if (targetName === name) continue;
    const endSeconds = Math.min(selection.endSeconds, buffer.duration);
    if (selection.startSeconds >= buffer.duration || endSeconds <= selection.startSeconds) {
      skipped += 1;
      continue;
    }
    setTimelineSelection(targetName, selection.startSeconds, endSeconds);
    synced += 1;
  }
  return { synced, skipped };
}

const CROSSFADE_HANDLE_WIDTH = 16;
const CROSSFADE_RAMP_HEIGHT = 100;

/**
 * Get the SVG path for a crossfade curve.
 * @param {string} curveType - 'linear', 'exponential', or 'equal-power'
 * @param {number} ratio - Crossfade position as fraction (0-1)
 * @returns {string} SVG path data
 */
function getCrossfadeCurvePath(curveType, ratio) {
  const startX = ratio * 100;
  const startY = 50;
  const ctrl1Ratio = curveType === 'exponential' ? 0.2 : curveType === 'linear' ? 0.5 : 0.35;
  const ctrl2Ratio = curveType === 'exponential' ? 0.8 : curveType === 'linear' ? 0.5 : 0.72;
  const ctrl1X = startX * ctrl1Ratio;
  const ctrl1Y = 0;
  const ctrl2X = startX * ctrl2Ratio + (100 - startX) * (1 - ctrl2Ratio);
  const ctrl2Y = 100;
  return `M 0 100 C ${startX * ctrl1Ratio} 0 ${startX * ctrl2Ratio + (100 - startX) * (1 - 0.72)} 100 ${startX} 100`;
}

/**
 * Find the segment boundary at a given time for a track.
 * Returns the segment that ends at or just before the given time.
 */
function findSegmentBoundaryAt(name, time) {
  const segments = getTimelineSegments(name);
  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i];
    if (Math.abs(segment.startSeconds - time) < 1 / 44100) return segment;
  }
  return null;
}

/**
 * Get the crossfade between two adjacent regions.
 */
export function getCrossfadeAt(name, time) {
  const cfList = timelineCrossfades.get(name) || [];
  for (const cf of cfList) {
    // Find the boundary between the two regions
    const boundary = findCrossfadeSegmentBoundary(name, cf.regionIdA, cf.regionIdB);
    if (!boundary) continue;
    
    const crossfadeStart = boundary.startSeconds - cf.durationSeconds * cf.position;
    const crossfadeEnd = boundary.startSeconds + cf.durationSeconds * (1 - cf.position);
    
    if (time >= crossfadeStart && time <= crossfadeEnd) return cf;
  }
  return null;
}

/**
 * Create a crossfade between two adjacent regions at the boundary.
 */
export function addTimelineCrossfade(name, regionIdA, regionIdB, durationSeconds = 0.1, curve = 'equal-power', position = 0.5) {
  const buffer = tracks[name];
  if (!buffer) return false;
  
  // Validate curve and position, fall back to defaults if invalid
  const validCurve = CROSSFADE_CURVES.includes(curve) ? curve : 'equal-power';
  const validPosition = typeof position === 'number' && Number.isFinite(position) && position >= 0 && position <= 1 ? position : 0.5;
  
  // Verify the regions are adjacent
  const segments = getTimelineSegments(name);
  const regionA = segments.find(s => s.id === regionIdA);
  const regionB = segments.find(s => s.id === regionIdB);
  if (!regionA || !regionB) return false;
  
  // Check if they are adjacent
  const tolerance = 1 / buffer.sampleRate;
  if (Math.abs(regionA.endSeconds - regionB.startSeconds) > tolerance &&
      Math.abs(regionB.endSeconds - regionA.startSeconds) > tolerance) {
    return false; // Not adjacent
  }
  
  const existingCrossfades = timelineCrossfades.get(name) || [];
  const existingCf = existingCrossfades.find(cf => 
    (cf.regionIdA === regionIdA && cf.regionIdB === regionIdB) ||
    (cf.regionIdA === regionIdB && cf.regionIdB === regionIdA)
  );
  if (existingCf) return false; // Already exists
  
  const crossfade = createTimelineCrossfade({
    regionIdA,
    regionIdB,
    durationSeconds,
    curve: validCurve,
    position: validPosition
  });
  
  const updated = [...(timelineCrossfades.get(name) || []), crossfade];
  timelineCrossfades.set(name, updated);
  renderTimelineCrossfadeHandles(name);
  markProjectDirty();
  return true;
}

/**
 * Remove a crossfade between two regions.
 */
export function removeTimelineCrossfadeBetween(name, regionIdA, regionIdB) {
  const existing = timelineCrossfades.get(name);
  if (!existing) return false;
  
  const result = removeTimelineCrossfade(existing, regionIdA, regionIdB);
  if (!result.changed) return false;
  
  if (result.crossfades.length) {
    timelineCrossfades.set(name, result.crossfades);
  } else {
    timelineCrossfades.delete(name);
  }
  renderTimelineCrossfadeHandles(name);
  markProjectDirty();
  return true;
}

/**
 * Update a crossfade's properties.
 */
export function updateTimelineCrossfade(name, regionIdA, regionIdB, options) {
  const existing = timelineCrossfades.get(name);
  if (!existing) return false;
  
  const result = updateTimelineCrossfadeCore(existing, { regionIdA, regionIdB, ...options });
  if (!result.changed) return false;
  
  timelineCrossfades.set(name, result.crossfades);
  renderTimelineCrossfadeHandles(name);
  markProjectDirty();
  return true;
}

/**
 * Render crossfade handles for a track.
 */
export function renderTimelineCrossfadeHandles(name, focusKey = null) {
  const stage = document.querySelector(`[data-waveform="${name}"]`)?.closest('.waveform-stage');
  const buffer = tracks[name];
  if (!stage || !buffer || buffer.duration <= 0) return;

  const cfList1 = timelineCrossfades.get(name);
  if (!cfList1 || !cfList1.length) {
    const existingLayer = stage.querySelector('[data-crossfade-handles]');
    if (existingLayer) {
      existingLayer.replaceChildren();
      existingLayer.hidden = true;
    }
    return;
  }

  const segments = getTimelineSegments(name);
  if (segments.length < 2) return;

  const existingLayer = stage.querySelector('[data-crossfade-handles]');
  let layer = existingLayer;
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'timeline-crossfade-handles';
    layer.dataset.crossfadeHandles = name;
    layer.setAttribute('role', 'group');
    stage.append(layer);
  }
  layer.hidden = false;
  layer.replaceChildren();

  const cfList2 = timelineCrossfades.get(name) || [];
  const trackLabel = t(stemInfo[name]?.titleKey || 'stem.accompaniment');

  for (const cf of cfList2) {
    const boundary = findCrossfadeSegmentBoundary(name, cf.regionIdA, cf.regionIdB);
    if (!boundary) continue;

    const startRatio = boundary.startSeconds / buffer.duration;
    const endRatio = boundary.endSeconds / buffer.duration;
    const centerRatio = (startRatio + endRatio) / 2;

    const control = document.createElement('div');
    control.className = 'timeline-crossfade-control';
    control.style.left = `${centerRatio * 100}%`;
    control.style.width = `${Math.max(20, Math.abs(100 - 0))}%`;

    const ramp = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ramp.classList.add('timeline-crossfade-ramp');
    ramp.setAttribute('viewBox', '0 0 100 100');
    ramp.setAttribute('preserveAspectRatio', 'none');
    ramp.setAttribute('fill', 'none');
    ramp.setAttribute('aria-hidden', 'true');

    const curve = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    curve.classList.add('timeline-crossfade-curve');
    curve.setAttribute('d', 'M 0 100 Q 50 0 100 0');
    ramp.append(curve);

    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'timeline-crossfade-handle';
    handle.dataset.crossfadeHandle = name;
    handle.dataset.regionIdA = cf.regionIdA;
    handle.dataset.regionIdB = cf.regionIdB;
    handle.dataset.crossfadeKey = `${cf.regionIdA}|${cf.regionIdB}`;
    handle.style.left = '50%';
    handle.style.top = '50%';
    handle.style.transform = 'translate(-50%, -50%)';
    handle.setAttribute('role', 'slider');
    handle.setAttribute('tabindex', '0');
    handle.setAttribute('aria-label', t('timeline.crossfadeHandleLabel', {
      track: trackLabel,
      regionA: cf.regionIdA,
      regionB: cf.regionIdB,
    }));
    handle.setAttribute('aria-valuemin', '0');
    handle.setAttribute('aria-valuemax', '1');
    handle.setAttribute('aria-valuenow', String(cf.position));
    handle.setAttribute('aria-valuetext', t('timeline.crossfadeValue', {
      position: `${(cf.position * 100).toFixed(0)}%`,
      duration: formatTimelineTick(cf.durationSeconds, 0.01),
    }));
    handle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End');

    const label = document.createElement('span');
    label.className = 'timeline-crossfade-label';
    label.textContent = `↔ ${formatTimelineTick(cf.durationSeconds, 0.01)}`;

    control.append(handle);
    control.append(ramp);
    control.append(label);
    layer.append(control);

    let isDragging = false;
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      isDragging = true;
      handle.setPointerCapture(event.pointerId);
    });

    handle.addEventListener('pointermove', event => {
      if (!isDragging) return;
    });

    handle.addEventListener('pointerup', event => {
      if (isDragging) {
        isDragging = false;
        try { handle.releasePointerCapture(event.pointerId); } catch {}
        markProjectDirty();
      }
    });

    handle.addEventListener('contextmenu', event => {
      event.preventDefault();
      event.stopPropagation();
      const currentCurve = cf.curve || 'equal-power';
      openCurveModal(
        name,
        'crossfade',
        t('timeline.curveModal.eyebrowCrossfade'),
        t('timeline.curveModal.descriptionCrossfade'),
        CROSSFADE_CURVES,
        currentCurve,
        (selectedCurve) => {
          const changed = updateTimelineCrossfade(name, cf.regionIdA, cf.regionIdB, { curve: selectedCurve });
          if (changed) {
            renderTimelineCrossfadeHandles(name, `${cf.regionIdA}|${cf.regionIdB}`);
            markProjectDirty();
          }
          return changed;
        },
        'timeline.crossfadeCurveChanged',
        trackLabel
      );
    });
  }

  if (focusKey) layer.querySelector(`[data-crossfade-key="${focusKey}"]`)?.focus({ preventScroll: true });
}

/**
 * Find the segment boundary between two regions for crossfade placement.
 */
function findCrossfadeSegmentBoundary(name, regionIdA, regionIdB) {
  const segments = getTimelineSegments(name);
  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1];
    const curr = segments[i];
    if ((prev.id === regionIdA && curr.id === regionIdB) ||
        (prev.id === regionIdB && curr.id === regionIdA)) {
      return { startSeconds: prev.endSeconds, endSeconds: curr.startSeconds };
    }
  }
  return null;
}

/**
 * Get the crossfade envelope value at a specific time for a track.
 *
 * Returns a neutral gain of 1 while playback stays on a single source per track
 * with a shared buffer. Each track plays one BufferSourceNode reading the same
 * AudioBuffer, so applying a crossfade gain other than 1 would either create a
 * hole (gain < 1 at the start of the crossfade, where region A is still audible
 * but gets attenuated) or a peak (gain > 1 if two overlapping regions were
 * summed with independent gains). The crossfade state is still tracked so that a
 * future multi-source / buffer-overlap mixer can replace this neutral return
 * with per-region gains (region A: 1 -> 0, region B: 0 -> 1) without changing
 * the call site.
 *
 * @param {string} name - Track name
 * @param {number} time - Time in seconds
 * @returns {number} Neutral gain value of 1 (no hole, no peak). Will evolve to
 *   per-region crossfade gains once multi-source playback is supported.
 */
export function getCrossfadeEnvelopeAt(name, time) {
  const cfList = timelineCrossfades.get(name) || [];
  for (const cf of cfList) {
    // Find the boundary between the two regions
    const boundary = findCrossfadeSegmentBoundary(name, cf.regionIdA, cf.regionIdB);
    if (!boundary) continue;
    
    const crossfadeStart = boundary.startSeconds - cf.durationSeconds * cf.position;
    const crossfadeEnd = boundary.startSeconds + cf.durationSeconds * (1 - cf.position);
    
    if (time < crossfadeStart || time > crossfadeEnd) continue;
    
    // Crossfade is active on a single shared buffer: neutral gain avoids holes
    // and peaks until per-region multi-source gain can be applied.
    return 1;
  }
  return 1; // No crossfade active: neutral gain so the track is not muted
}

/**
 * Rogner (trim) la sélection active d'une piste par ses bords, sans jamais
 * modifier le buffer audio d'origine. Met à jour la sélection et l'affichage.
 * @param {string} name - Nom de la piste
 * @param {number} leftTrimSeconds - Secondes à rogner à gauche
 * @param {number} rightTrimSeconds - Secondes à rogner à droite
 * @returns {boolean} True si le rognage a été appliqué
 */
export function trimTimelineSelection(name, leftTrimSeconds = 0, rightTrimSeconds = 0) {
  const source = timelineBaseBuffers.get(name) || tracks[name];
  const selection = timelineSelections.get(name);
  if (!source || !selection) return false;
  if (leftTrimSeconds < 0 || rightTrimSeconds < 0) return false;
  const trimmed = trimTimelineRegion(selection.startSeconds, selection.endSeconds, leftTrimSeconds, rightTrimSeconds);
  timelineSelections.set(name, trimmed);
  updateRegionSelection(name);
  renderTimelineFadeHandles(name);
  renderRegionVisuals(name);
  markProjectDirty();
  status(t('timeline.trimRegionDone', {
    track: t(stemInfo[name]?.titleKey || 'stem.accompaniment'),
    start: formatTimelineTick(trimmed.startSeconds, 0.000001),
    end: formatTimelineTick(trimmed.endSeconds, 0.000001),
  }), true);
  return true;
}

/**
 * Supprimer la sélection active d'une piste avec décalage ripple : toutes les
 * sélections situées après la zone supprimée sont décalées vers la gauche de
 * la durée de la sélection supprimée. Le buffer audio d'origine est préservé.
 * @param {string} name - Nom de la piste dont la sélection est supprimée
 * @returns {boolean} True si la suppression avec ripple a été appliquée
 */
export function rippleDeleteTimelineSelection(name) {
  const selection = timelineSelections.get(name);
  if (!selection) return false;
  const { startSeconds: deletedStart, endSeconds: deletedEnd } = selection;
  const deletedDuration = deletedEnd - deletedStart;

  const entries = [...timelineSelections.entries()];
  const selectionsOnly = entries.map(([, sel]) => sel);
  const rippled = rippleTimelineSelections(selectionsOnly, deletedStart, deletedEnd);

  const surviving = entries.map(([, sel]) =>
    sel.endSeconds <= deletedStart || sel.startSeconds >= deletedEnd
  );

  timelineSelections.clear();
  let r = 0;
  for (let i = 0; i < entries.length; i++) {
    if (surviving[i]) {
      const [trackName] = entries[i];
      const rippledSel = rippled[r];
      r += 1;
      if (rippledSel) {
        timelineSelections.set(trackName, rippledSel);
      }
    }
  }

  for (const trackName of Object.keys(tracks)) {
    updateRegionSelection(trackName);
    renderTimelineFadeHandles(trackName);
    renderRegionVisuals(trackName);
  }
  markProjectDirty();
  status(t('timeline.rippleDeleteDone', {
    track: t(stemInfo[name]?.titleKey || 'stem.accompaniment'),
    delta: formatTimelineTick(deletedDuration, 0.000001),
  }), true);
  return true;
}

/**
 * Déplace le playhead au début de la sélection active d'une piste.
 * Saute au premier second de la sélection (startSeconds) et redémarre la
 * lecture si elle était active. Le buffer audio n'est jamais touché.
 * @param {string} name - Nom de la piste
 * @returns {boolean} True si le saut a été effectué, false si aucune sélection n'est active.
 */
export function seekToSelectionStart(name) {
  const selection = timelineSelections.get(name);
  if (!selection) return false;
  seekMix(selection.startSeconds, true);
  return true;
}

/**
 * Déplace le playhead à la fin de la sélection active d'une piste.
 * Saute au dernier second de la sélection (endSeconds) et redémarre la
 * lecture si elle était active. Le buffer audio n'est jamais touché.
 * @param {string} name - Nom de la piste
 * @returns {boolean} True si le saut a été effectué, false si aucune sélection n'est active.
 */
export function seekToSelectionEnd(name) {
  const selection = timelineSelections.get(name);
  if (!selection) return false;
  seekMix(selection.endSeconds, true);
  return true;
}
