import { $, tracks, automationByTrack, timelineDuration, playheadOffset, tickStep, automationValue, getAutomationPan, updatePlayheads, getAutomationDragging, getTrackOffset, seekToMarker, seekToLoopStart } from '../audio-engine.js';
import { timelineSelections, timelineBaseBuffers, timelineSilenceRanges, timelineFades, timelineCutMarkers, timelineSplits } from './timeline-state.js';
import { calculateZoomScrollLeft, formatTimelineTick, getNextTimelineZoom, buildMinMaxPyramid, getOptimalPyramidLevel, getMinMaxFromPyramid, getPyramidForTrack, invalidatePyramidForTrack, clearAllPyramids, prunePyramidCache } from '../timeline-units.mjs';
export { getPyramidForTrack, invalidatePyramidForTrack, clearAllPyramids, prunePyramidCache };
import { isMonoMode, getMonoData } from './mono-mode.js';
import { automationBaseValue, automationRanges } from './automation-model.js';
import { updateRegionSelection } from './region-selection.js';
import { getTimelineSegments, renderTimelineCutMarkers } from './timeline-cuts.js';
import { renderTimelineFadeHandles, getTimelineSelection } from './timeline-edits.js';
import { renderRegionVisuals } from './timeline-visuals.js';
import { renderTrackMarkers, bindMarkerInteractions } from './timeline-markers.js';

export function drawWaveform(name, buffer) {
  // The waveform is drawn only on load/resize; the playhead is a lightweight CSS overlay.
  const canvas = document.querySelector(`[data-waveform="${name}"]`);
  const ratio = Math.max(1, Number(window.devicePixelRatio) || 1);
  if (!canvas) return;
  renderTimelineCutMarkers(name);
  const width = Math.max(120, canvas.clientWidth), height = Math.max(40, canvas.clientHeight);
  const pixelWidth = Math.round(width * ratio), pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const ctx = canvas.getContext('2d'), graphHeight = height - 20;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pixelWidth, pixelHeight);
  const trackOffset = getTrackOffset(name) || 0;
  const offsetX = buffer.duration > 0 ? (trackOffset / buffer.duration) * width : 0;
  ctx.save();
  ctx.translate(Math.round(offsetX * ratio), 0);

  // When mono mode is on, fold all channels into one combined mono trace drawn
  // full height; otherwise keep the per-channel stereo split (Point 033).
  const monoRequested = isMonoMode();
  const monoData = monoRequested ? getMonoData(buffer) : null;
  const channelCount = monoRequested ? (monoData ? 1 : 0) : Math.min(buffer.numberOfChannels, 2);
  const isStereo = !monoRequested && buffer.numberOfChannels > 1;
  const halfHeight = Math.floor(graphHeight / 2);

  for (let channel = 0; channel < channelCount; channel += 1) {
    const data = monoRequested ? monoData : buffer.getChannelData(channel);
    const samplesPerPixel = data.length / Math.max(1, pixelWidth);
    const pyramid = monoRequested ? null : getPyramidForTrack(name, buffer, channel);
    const usePyramid = pyramid && pyramid.levels.length > 0 && samplesPerPixel >= pyramid.baseBlockSize;
    const levelIndex = usePyramid ? getOptimalPyramidLevel(pyramid, samplesPerPixel) : null;
    const bucketSize = usePyramid && levelIndex !== null
      ? pyramid.baseBlockSize * (2 ** levelIndex)
      : 0;
    const level = usePyramid && levelIndex !== null ? pyramid.levels[levelIndex] : null;

    const channelOffsetY = isStereo ? channel * halfHeight : 0;
    const channelGraphHeight = isStereo ? halfHeight : graphHeight;

    ctx.strokeStyle = name === 'vocals' ? '#f2a9e1' : '#8cdbff'; ctx.globalAlpha = .9; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < pixelWidth; x++) {
      let min = 1, max = -1;
      const startSample = Math.floor((x / pixelWidth) * data.length);
      const endSample = Math.floor(((x + 1) / pixelWidth) * data.length);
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
      const y1 = (channelOffsetY + (1 + min) * channelGraphHeight / 2) * ratio;
      const y2 = (channelOffsetY + (1 + max) * channelGraphHeight / 2) * ratio;
      ctx.moveTo(x, y1); ctx.lineTo(x, y2);
    }
    ctx.stroke();
  }

  ctx.restore();
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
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
  renderRegionVisuals(name);
  renderTrackMarkers(name);
  bindMarkerInteractions(name, id => seekToMarker(name, id), id => seekToLoopStart(name, id));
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
  if (controls) controls.style.width = '';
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
    controls.style.width = '';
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
  const redrawIfBackingStoreChanged = track => {
    const name = track?.dataset.track;
    const canvas = name ? track.querySelector(`[data-waveform="${name}"]`) : null;
    const buffer = name ? tracks[name] : null;
    if (!canvas || !buffer) return;
    const ratio = Math.max(1, Number(window.devicePixelRatio) || 1);
    const expectedWidth = Math.round(Math.max(120, canvas.clientWidth) * ratio);
    const expectedHeight = Math.round(Math.max(40, canvas.clientHeight) * ratio);
    if (canvas.width !== expectedWidth || canvas.height !== expectedHeight) drawWaveform(name, buffer);
  };
  let observer = tracksRoot._timelineZoomObserver;
  if (!observer) {
    observer = new ResizeObserver(entries => entries.forEach(entry => {
      const track = entry.target.closest('[data-track]');
      updatePinnedControls(track);
      redrawIfBackingStoreChanged(track);
    }));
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
  if (!tracksRoot._timelineWaveformResizeBound) {
    tracksRoot._timelineWaveformResizeBound = true;
    window.addEventListener('resize', () => {
      tracksRoot.querySelectorAll('[data-track]').forEach(redrawIfBackingStoreChanged);
    });
  }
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
