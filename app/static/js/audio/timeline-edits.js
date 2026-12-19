import { $, tracks, audioCtx, playing, playheadOffset, formatTime, timelineDuration, markProjectDirty, updatePlayheads, updateLiveMix, seekMix, status, stemInfo } from '../audio-engine.js';
import { t, onLanguageChange } from '../i18n.js';
import { createTimelineSelection, normalizeTimelineFades, normalizeTimelineSilenceRanges, updateTimelineFadeDuration, applyTimelineSilenceRanges, formatTimelineTick } from '../timeline-units.mjs';
import { timelineSelections, timelineBaseBuffers, timelineSilenceRanges, timelineFades } from './timeline-state.js';
import { clearTimelineCutMarkers, getTimelineSegments } from './timeline-cuts.js';
import { drawWaveform } from './waveform-view.js';
import { updateRegionSelection } from './region-selection.js';
let timelineFadeDragState = null;
export function setTimelineSelection(name, startSeconds, endSeconds) {
  if (!tracks[name]) return false;
  const selection = endSeconds === null
    ? null
    : createTimelineSelection(startSeconds, endSeconds);
  if (selection) timelineSelections.set(name, selection);
  else timelineSelections.delete(name);
  updateRegionSelection(name);
  renderTimelineFadeHandles(name);
  return true;
}

export function getTimelineSelection(name) {
  const selection = timelineSelections.get(name);
  return selection ? { ...selection } : null;
}

function renderTimelineEdits(name) {
  const source = timelineBaseBuffers.get(name);
  if (!source) return false;
  const ranges = timelineSilenceRanges.get(name) || [];
  if (!ranges.length) {
    tracks[name] = source;
    updateRegionSelection(name);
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
  drawWaveform(name, rendered);
  updateRegionSelection(name);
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

export function restoreTimelineFades(payload = {}) {
  timelineFades.clear();
  for (const [name, buffer] of Object.entries(tracks)) {
    const fades = payload?.[name];
    if (!Array.isArray(fades)) continue;
    const normalized = normalizeTimelineFades(fades, buffer.duration, buffer.numberOfChannels);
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

export function setTimelineFadeIn(name, startSeconds, endSeconds, requestedSeconds) {
  return setTimelineFadeDuration(name, startSeconds, endSeconds, requestedSeconds, 'in');
}
export function setTimelineFadeOut(name, startSeconds, endSeconds, requestedSeconds) {
  return setTimelineFadeDuration(name, startSeconds, endSeconds, requestedSeconds, 'out');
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
      const fadeEnd = fadeInRatio * 100;
      curve.setAttribute('d', `M 0 94 C ${fadeEnd * 0.35} 94 ${fadeEnd * 0.72} 24 ${fadeEnd} 24`);
      ramp.append(curve);
    }
    if (fadeOutSeconds > 0) {
      const curve = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      curve.classList.add('timeline-fade-out-curve');
      const fadeStart = 100 - fadeOutRatio * 100;
      const span = 100 - fadeStart;
      curve.setAttribute('d', `M ${fadeStart} 24 C ${fadeStart + span * 0.3} 24 ${100 - span * 0.35} 94 100 94`);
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
  drawWaveform(name, source);
  updateRegionSelection(name);
  if (playing && audioCtx) seekMix(playheadOffset);
  else updateLiveMix();
  return true;
}

export function selectEntireTimeline(name) {
  const buffer = tracks[name];
  if (!buffer || buffer.duration <= 0) return false;
  return setTimelineSelection(name, 0, buffer.duration);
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
