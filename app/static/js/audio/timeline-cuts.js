import { $, tracks, playheadOffset, timelineDuration, markProjectDirty, status, renderTimelineFadeHandles } from '../audio-engine.js';
import { timelineSelections, timelineBaseBuffers, timelineSilenceRanges, timelineFades, timelineCutMarkers, timelineSplits, nextTimelineEditId } from './timeline-state.js';
import { createTimelineSelection, formatTimelineTick, timelineSelectionBounds, splitTimelineRegion } from '../timeline-units.mjs';
import { drawWaveform } from './waveform-view.js';
import { updateRegionSelection } from './region-selection.js';
import { t } from '../i18n.js';
export function getTimelineCutMarkers(name) {
  return (timelineCutMarkers.get(name) || []).map(marker => ({ ...marker }));
}

export function getTimelineSplits() {
  return Object.fromEntries([...timelineSplits].map(([name, splits]) => [
    name, splits.map(split => ({ ...split })),
  ]));
}

export function restoreTimelineSplits(payload = {}) {
  timelineSplits.clear();
  for (const [name, buffer] of Object.entries(tracks)) {
    const seenIds = new Set();
    const splits = (Array.isArray(payload?.[name]) ? payload[name] : [])
      .filter(split => Number.isSafeInteger(split?.id) && split.id > 0
        && Number.isFinite(split.seconds) && split.seconds > 0 && split.seconds < buffer.duration
        && !seenIds.has(split.id) && seenIds.add(split.id))
      .map(split => Object.freeze({ id: split.id, seconds: split.seconds }))
      .sort((left, right) => left.seconds - right.seconds);
    if (splits.length) timelineSplits.set(name, splits);
    renderTimelineCutMarkers(name);
  }
}

export function clearTimelineCutMarkers() {
  timelineCutMarkers.clear();
  timelineSplits.clear();
  timelineBaseBuffers.clear();
  timelineSilenceRanges.clear();
  timelineFades.clear();
  document.querySelectorAll('[data-cut-markers]').forEach(layer => layer.remove());
}

export function scaleTimelineCutMarkers(name, scale) {
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError('scale must be greater than zero.');
  const markers = timelineCutMarkers.get(name);
  if (markers) {
    timelineCutMarkers.set(name, markers.map(marker => Object.freeze({
      ...marker,
      seconds: marker.seconds * scale,
    })));
  }
  const splits = timelineSplits.get(name);
  if (splits) {
    timelineSplits.set(name, splits.map(marker => Object.freeze({
      ...marker,
      seconds: marker.seconds * scale,
    })));
  }
  const ranges = timelineSilenceRanges.get(name);
  if (ranges) timelineSilenceRanges.set(name, ranges.map(range => ({
    startSeconds: range.startSeconds * scale,
    endSeconds: range.endSeconds * scale,
  })));
  const fades = timelineFades.get(name);
  if (fades) timelineFades.set(name, fades.map(fade => ({
    ...fade,
    startSeconds: fade.startSeconds * scale,
    endSeconds: fade.endSeconds * scale,
    fadeInSeconds: fade.fadeInSeconds * scale,
    fadeOutSeconds: fade.fadeOutSeconds * scale,
  })));
}

export function addTimelineCutMarker(name, seconds = playheadOffset) {
  const buffer = tracks[name];
  if (!buffer || !Number.isFinite(seconds) || seconds < 0 || seconds > buffer.duration) return null;
  const markers = timelineCutMarkers.get(name) || [];
  if (markers.some(marker => Math.abs(marker.seconds - seconds) < 1 / buffer.sampleRate)) return null;
  const marker = Object.freeze({ id: nextTimelineEditId(), seconds });
  markers.push(marker);
  markers.sort((left, right) => left.seconds - right.seconds);
  timelineCutMarkers.set(name, markers);
  renderTimelineCutMarkers(name);
  return { ...marker };
}

export function removeTimelineCutMarker(name, markerId) {
  const markers = timelineCutMarkers.get(name);
  if (!markers) return false;
  const index = markers.findIndex(marker => marker.id === markerId);
  if (index < 0) return false;
  markers.splice(index, 1);
  if (!markers.length) timelineCutMarkers.delete(name);
  renderTimelineCutMarkers(name);
  return true;
}

export function splitTimelineRegionAtPlayhead(name, seconds = playheadOffset) {
  const buffer = tracks[name];
  if (!buffer) return { ok: false, reason: 'track' };
  if (!Number.isFinite(seconds)) return { ok: false, reason: 'position' };
  const selection = timelineSelections.get(name);
  const startSeconds = selection?.startSeconds ?? 0;
  const endSeconds = selection?.endSeconds ?? buffer.duration;
  const splitSeconds = Math.round(seconds * buffer.sampleRate) / buffer.sampleRate;
  if (splitSeconds <= startSeconds || splitSeconds >= endSeconds) return { ok: false, reason: 'outside' };
  const splits = timelineSplits.get(name) || [];
  if (splits.some(split => split.seconds === splitSeconds)) return { ok: false, reason: 'duplicate' };
  splits.push(Object.freeze({ id: nextTimelineEditId(), seconds: splitSeconds }));
  splits.sort((left, right) => left.seconds - right.seconds);
  timelineSplits.set(name, splits);
  renderTimelineCutMarkers(name);
  markProjectDirty({ persist: false });
  return { ok: true, segments: getTimelineSegments(name) };
}

export function getTimelineSegments(name) {
  const buffer = tracks[name];
  if (!buffer) return [];
  const selection = timelineSelections.get(name);
  const startSeconds = selection?.startSeconds ?? 0;
  const endSeconds = selection?.endSeconds ?? buffer.duration;
  const boundaries = [
    startSeconds,
    ...(timelineSplits.get(name) || [])
      .map(split => split.seconds)
      .filter(seconds => seconds > startSeconds && seconds < endSeconds),
    endSeconds,
  ].sort((left, right) => left - right);
  return Object.freeze(boundaries.slice(1).map((end, index) => createTimelineSelection(boundaries[index], end)));
}

export function removeTimelineSplit(name, splitId) {
  const splits = timelineSplits.get(name);
  if (!splits) return false;
  const index = splits.findIndex(split => split.id === splitId);
  if (index < 0) return false;
  splits.splice(index, 1);
  if (!splits.length) timelineSplits.delete(name);
  renderTimelineCutMarkers(name);
  markProjectDirty({ persist: false });
  return true;
}

export function renderTimelineCutMarkers(name) {
  const content = document.querySelector(`[data-wave-content="${name}"]`);
  const buffer = tracks[name];
  if (!content || !buffer) return;
  let layer = content.querySelector('[data-cut-markers]');
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'timeline-cut-markers';
    layer.dataset.cutMarkers = name;
    layer.setAttribute('role', 'group');
    layer.setAttribute('aria-label', t('timeline.cutMarkers'));
    content.append(layer);
  }
  layer.replaceChildren();
  const markers = [
    ...(timelineCutMarkers.get(name) || []).map(marker => ({ ...marker, kind: 'marker' })),
    ...(timelineSplits.get(name) || []).map(marker => ({ ...marker, kind: 'split' })),
  ].sort((left, right) => left.seconds - right.seconds);
  for (const marker of markers) {
    const control = document.createElement('span');
    const timeLabel = formatTimelineTick(marker.seconds, 0.000001);
    control.className = `timeline-cut-marker${marker.kind === 'split' ? ' is-region-split' : ''}`;
    if (marker.kind === 'marker') control.dataset.cutMarker = String(marker.id);
    else control.dataset.timelineSplitMarker = String(marker.id);
    control.setAttribute('role', 'button');
    control.setAttribute('tabindex', '0');
    control.setAttribute('aria-keyshortcuts', 'Enter Space Delete Backspace');
    const label = marker.kind === 'split'
      ? t('timeline.removeRegionSplit', { time: timeLabel })
      : t('timeline.removeCutMarker', { time: timeLabel });
    control.setAttribute('aria-label', label);
    control.title = label;
    control.style.left = `${marker.seconds / buffer.duration * 100}%`;
    const line = document.createElement('span');
    line.className = 'timeline-cut-marker-line';
    line.setAttribute('aria-hidden', 'true');
    control.append(line);
    const remove = event => {
      event.preventDefault();
      event.stopPropagation();
      if (marker.kind === 'split') {
        removeTimelineSplit(name, marker.id);
        status(t('timeline.regionSplitRemoved', { time: timeLabel }));
      } else {
        removeTimelineCutMarker(name, marker.id);
        status(t('timeline.cutMarkerRemoved', { time: timeLabel }));
      }
    };
    control.addEventListener('pointerdown', event => {
      event.stopPropagation();
    });
    control.addEventListener('click', remove);
    control.addEventListener('keydown', event => {
      if (['Enter', ' ', 'Delete', 'Backspace'].includes(event.key)) remove(event);
    });
    layer.append(control);
  }
  renderTimelineFadeHandles(name);
}
