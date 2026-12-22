import { $, tracks, automationByTrack, timelineDuration, playheadOffset, tickStep, automationValue, getAutomationPan, updatePlayheads, getAutomationDragging, getTrackOffset } from '../audio-engine.js';
import { timelineSelections, timelineBaseBuffers, timelineSilenceRanges, timelineFades, timelineCutMarkers, timelineSplits } from './timeline-state.js';
import { calculateZoomScrollLeft, formatTimelineTick, getNextTimelineZoom, buildMinMaxPyramid, getOptimalPyramidLevel, getMinMaxFromPyramid } from '../timeline-units.mjs';
import { automationBaseValue, automationRanges } from './automation-model.js';
import { updateRegionSelection } from './region-selection.js';
import { getTimelineSegments, renderTimelineCutMarkers } from './timeline-cuts.js';
import { renderTimelineFadeHandles, getTimelineSelection } from './timeline-edits.js';

// Cache of min/max pyramids per track, keyed by track name. Each entry keeps
// the buffer reference so that a replaced buffer (e.g. after non-destructive
// edits) invalidates and rebuilds the pyramid lazily on next draw.
const pyramidCache = new Map();

/**
 * Get (or build) the min/max pyramid for a track's buffer.
 * @param {string} name - Track name
 * @param {AudioBuffer} buffer - Current audio buffer for the track
 * @returns {Object|null} Pyramid object or null when unavailable
 */
export function getPyramidForTrack(name, buffer) {
  if (!buffer || !buffer.getChannelData || !Number.isFinite(buffer.sampleRate) || buffer.sampleRate <= 0 || !Number.isFinite(buffer.length) || buffer.length < 0) return null;
  const cached = pyramidCache.get(name);
  if (cached && cached.buffer === buffer) return cached.pyramid;
  if (cached) pyramidCache.delete(name);
  const pyramid = buildMinMaxPyramid(buffer);
  pyramidCache.set(name, { buffer, pyramid });
  return pyramid;
}

/**
 * Invalidate (remove) the cached pyramid for a track. The pyramid is rebuilt
 * lazily on the next drawWaveform call for that track.
 * @param {string} name - Track name
 */
export function invalidatePyramidForTrack(name) {
  pyramidCache.delete(name);
}

/**
 * Clear all cached pyramids (e.g. on project change / mixer teardown).
 */
export function clearAllPyramids() {
  pyramidCache.clear();
}

/**
 * Remove pyramid cache entries for tracks that are no longer active.
 * @param {Iterable<string>} activeNames - Set or array of track names still in use.
 */
export function prunePyramidCache(activeNames) {
  const active = new Set(activeNames);
  for (const name of pyramidCache.keys()) {
    if (!active.has(name)) pyramidCache.delete(name);
  }
}

export function drawWaveform(name, buffer) {
  // The waveform is drawn only on load/resize; the playhead is a lightweight CSS overlay.
  const canvas = document.querySelector(`[data-waveform="${name}"]`), ratio = devicePixelRatio || 1;
  renderTimelineCutMarkers(name);
  const width = Math.max(120, canvas.clientWidth), height = Math.max(40, canvas.clientHeight);
  const pixelWidth = Math.round(width * ratio), pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const ctx = canvas.getContext('2d'), graphHeight = height - 20;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const trackOffset = getTrackOffset(name) || 0;
  const offsetX = buffer.duration > 0 ? (trackOffset / buffer.duration) * width : 0;
  ctx.translate(offsetX, 0);
  const data = buffer.getChannelData(0);
  const samplesPerPixel = data.length / Math.max(1, width);
  const pyramid = getPyramidForTrack(name, buffer);
  const usePyramid = pyramid && pyramid.levels.length > 0 && samplesPerPixel >= pyramid.baseBlockSize;
  const levelIndex = usePyramid ? getOptimalPyramidLevel(pyramid, samplesPerPixel) : null;
  const bucketSize = usePyramid && levelIndex !== null
    ? pyramid.baseBlockSize * (2 ** levelIndex)
    : 0;
  const level = usePyramid && levelIndex !== null ? pyramid.levels[levelIndex] : null;

  ctx.strokeStyle = name === 'vocals' ? '#f2a9e1' : '#8cdbff'; ctx.globalAlpha = .9; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < width; x++) {
    let min = 1, max = -1;
    const startSample = Math.floor((x / width) * data.length);
    const endSample = Math.floor(((x + 1) / width) * data.length);
    const range = getMinMaxFromPyramid(pyramid, data, startSample, endSample, levelIndex);
    if (range) {
      min = range.min;
      max = range.max;
    } else {
      const start = Math.max(0, startSample);
      const end = Math.min(data.length, endSample + 1);
      for (let i = start; i < end; i += 1) {
        const value = data[i];
        if (value < min) min = value;
        if (value > max) max = value;
      }
    }
    const y1 = (1 + min) * graphHeight / 2, y2 = (1 + max) * graphHeight / 2;
    ctx.moveTo(x, y1); ctx.lineTo(x, y2);
  }
  ctx.stroke();
  ctx.translate(-offsetX, 0);
  ctx.globalAlpha = .42; ctx.strokeStyle = '#69717e'; ctx.fillStyle = '#aeb5c0'; ctx.font = '9px DM Mono, monospace'; ctx.lineWidth = 1;
  const stepSeconds = tickStep(buffer.duration, width);
  const tickRatio = buffer.duration / stepSeconds;
  const tickCount = Math.floor(tickRatio + Number.EPSILON * Math.max(1, tickRatio) * 4);
  for (let index = 0; index <= tickCount; index += 1) {
    const time = index * stepSeconds, x = (time / buffer.duration) * width;
    ctx.beginPath(); ctx.moveTo(x + .5, graphHeight + 1); ctx.lineTo(x + .5, graphHeight + 5); ctx.stroke();
    if (x < width - 56) ctx.fillText(formatTimelineTick(time, stepSeconds), x + 3, height - 5);
  }
  const automation = automationByTrack[name]; if (automation) {
    const lane = automation.activeLane || 'pan';
    const points = lane === 'pan' ? automation.points : (automation.lanes?.[lane] || []);
    const [min, max] = automationRanges[lane] || [0, 100];
    const base = automationBaseValue(name, lane);
    const pointValue = point => lane === 'pan' ? point.pan : point.value;
    const valueAt = time => lane === 'pan' ? getAutomationPan(name, time) : automationValue(name, lane, time, base);
    const pointsOnGraph = points.map(point => ({ x: (point.time / buffer.duration) * width, y: graphHeight * (1 - (pointValue(point) - min) / Math.max(0.001, max - min)) }));
    ctx.globalAlpha = .92; ctx.strokeStyle = lane === 'pan' ? '#a78bfa' : '#d7ff54'; ctx.lineWidth = 2; ctx.beginPath();
    for (let x = 0; x < width; x += 1) {
      const time = (x / Math.max(1, width - 1)) * buffer.duration;
      const value = Math.max(min, Math.min(max, valueAt(time)));
      const y = graphHeight * (1 - (value - min) / Math.max(0.001, max - min));
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    const markerStride = Math.max(1, Math.ceil(pointsOnGraph.length / 80));
    pointsOnGraph.forEach((point, index) => {
      if (index !== automation.selected && index !== pointsOnGraph.length - 1 && index % markerStride !== 0) return;
      if (index === automation.selected) {
        ctx.beginPath(); ctx.arc(point.x, point.y, 10, 0, Math.PI * 2);
        ctx.fillStyle = lane === 'pan' ? '#a78bfa35' : '#d7ff5435'; ctx.fill();
      }
      ctx.fillStyle = index === automation.selected ? '#ffffff' : (lane === 'pan' ? '#a78bfa' : '#d7ff54');
      ctx.beginPath(); ctx.arc(point.x, point.y, index === automation.selected ? 6 : 5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#111318'; ctx.lineWidth = 1.5; ctx.stroke();
    });
  }
  updateRegionSelection(name);
}
export function setTimelineTrackZoom(track, zoomLevel, anchorRatio) {
  const waveArea = track?.querySelector('.wave-area');
  if (!waveArea) return false;
  const current = Number(track.dataset.timelineZoom || 1);
  const next = Math.max(1, Math.min(4, Number(zoomLevel)));
  if (!Number.isFinite(next) || next === current) return false;
  const previousWidth = Math.max(waveArea.scrollWidth, 1);
  const viewportPointerOffset = anchorRatio === undefined
    ? waveArea.clientWidth / 2
    : Math.max(0, Math.min(waveArea.clientWidth, anchorRatio * previousWidth - waveArea.scrollLeft));
  const ratio = anchorRatio === undefined
    ? (waveArea.scrollLeft + waveArea.clientWidth / 2) / previousWidth
    : anchorRatio;
  track.dataset.timelineZoom = String(next);
  track.classList.toggle('is-timeline-zoomed', next > 1);
  const content = track.querySelector('[data-wave-content]');
  if (content) content.style.width = next > 1 ? `${next * 100}%` : '';
  const controls = track.querySelector('.automation-tools');
  if (controls) controls.style.width = next > 1 ? `${waveArea.clientWidth}px` : '';
  track.querySelector('[data-timeline-zoom-out]')?.toggleAttribute('disabled', next <= 1);
  track.querySelector('[data-timeline-zoom-in]')?.toggleAttribute('disabled', next >= 4);
  requestAnimationFrame(() => {
    const name = track.dataset.track, buffer = tracks[name];
    if (!track.isConnected) return;
    if (buffer) drawWaveform(name, buffer);
    waveArea.scrollLeft = calculateZoomScrollLeft({
      scrollLeft: waveArea.scrollLeft,
      viewportWidth: waveArea.clientWidth,
      pointerOffset: viewportPointerOffset,
      previousContentWidth: previousWidth,
      nextContentWidth: waveArea.scrollWidth,
      anchorRatio: ratio,
    });
    updatePlayheads();
  });
  return true;
}

export function bindTrackTimelineZoom() {
  const tracksRoot = $('#tracks');
  if (!tracksRoot) return;
  const updatePinnedControls = track => {
    const waveArea = track.querySelector('.wave-area');
    const controls = track.querySelector('.automation-tools');
    if (!waveArea || !controls) return;
    controls.style.width = track.classList.contains('is-timeline-zoomed') ? `${waveArea.clientWidth}px` : '';
    const current = Number(track.dataset.timelineZoom || 1);
    const zoomOut = track.querySelector('[data-timeline-zoom-out]');
    const zoomIn = track.querySelector('[data-timeline-zoom-in]');
    if (zoomOut) zoomOut.disabled = current <= 1;
    if (zoomIn) zoomIn.disabled = current >= 4;
  };
  const applyTimelineZoom = (track, direction, anchorRatio, pointerOffset) => {
    const waveArea = track.querySelector('.wave-area');
    if (!waveArea) return;
    const current = Number(track.dataset.timelineZoom || 1);
    const next = getNextTimelineZoom(current, direction);
    if (next === current) return;
    const previousWidth = Math.max(waveArea.scrollWidth, 1);
    const viewportPointerOffset = pointerOffset ?? (anchorRatio === undefined
      ? waveArea.clientWidth / 2
      : Math.max(0, Math.min(waveArea.clientWidth, anchorRatio * previousWidth - waveArea.scrollLeft)));
    const ratio = anchorRatio === undefined
      ? (waveArea.scrollLeft + waveArea.clientWidth / 2) / previousWidth
      : anchorRatio;
    track.dataset.timelineZoom = String(next);
    track.classList.toggle('is-timeline-zoomed', next > 1);
    const contentEl = track.querySelector('[data-wave-content]');
    if (contentEl) contentEl.style.width = next > 1 ? `${next * 100}%` : '';
    updatePinnedControls(track);
    // Force synchronous layout update so scrollWidth reflects the new content width.
    contentEl?.offsetWidth;
    const name = track.dataset.track, buffer = tracks[name];
    // Mesurer le vrai nextContentWidth après le reflow (la largeur du contenu
    // a été modifiée par contentEl.style.width ci-dessus).
    const nextContentWidth = waveArea.scrollWidth;
    waveArea.scrollLeft = calculateZoomScrollLeft({
      scrollLeft: waveArea.scrollLeft,
      viewportWidth: waveArea.clientWidth,
      pointerOffset: viewportPointerOffset,
      previousContentWidth: previousWidth,
      nextContentWidth,
      anchorRatio: ratio,
    });
    if (buffer) drawWaveform(name, buffer);
    updatePlayheads();
  };
  let observer = tracksRoot._timelineZoomObserver;
  if (!observer) {
    observer = new ResizeObserver(entries => entries.forEach(entry => updatePinnedControls(entry.target.closest('[data-track]'))));
    tracksRoot._timelineZoomObserver = observer;
  }
  observer.disconnect();
  tracksRoot.querySelectorAll('.wave-area').forEach(area => observer.observe(area));
  tracksRoot.querySelectorAll('.wave-area').forEach(area => {
    if (area.dataset.wheelPanBound) return;
    area.dataset.wheelPanBound = 'true';
    area.addEventListener('wheel', event => {
      if (event.ctrlKey || area.scrollWidth <= area.clientWidth || getAutomationDragging()) return;
      const track = area.closest('[data-track]');
      const name = track?.dataset.track;
      if (name && timelineSelections.has(name)) return; // Disable horizontal pan when selection exists
      area.scrollLeft += Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      event.preventDefault();
    }, { passive: false });
  });
  tracksRoot.querySelectorAll('[data-track]').forEach(track => {
    track.querySelector('[data-timeline-zoom-out]')?.addEventListener('click', () => applyTimelineZoom(track, -1));
    track.querySelector('[data-timeline-zoom-in]')?.addEventListener('click', () => applyTimelineZoom(track, 1));
  });
  tracksRoot.querySelectorAll('[data-track]').forEach(updatePinnedControls);
  tracksRoot.onwheel = event => {
    if (!event.ctrlKey) return;
    const track = event.target.closest?.('[data-track]');
    if (!track || !tracksRoot.contains(track)) return;
    const waveArea = track.querySelector('.wave-area');
    if (!waveArea) return;
    event.preventDefault();
    const bounds = waveArea.getBoundingClientRect();
    const pointerX = Math.max(0, Math.min(waveArea.clientWidth, event.clientX - bounds.left));
    const previousWidth = Math.max(waveArea.scrollWidth, 1);
    const selectionAnchor = Number(track.dataset.timelineSelectionAnchor);
    const anchorRatio = Number.isFinite(selectionAnchor)
      ? Math.max(0, Math.min(1, selectionAnchor))
      : (waveArea.scrollLeft + pointerX) / previousWidth;
    applyTimelineZoom(track, event.deltaY < 0 ? 1 : -1, anchorRatio, pointerX);
  };
}
