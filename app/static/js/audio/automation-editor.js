import { $, tracks, automationByTrack, playheadDragging, playheadOffset, playing, markProjectDirty, updateLiveMix, updatePlayheads, setAutomationDragging, getAutomationDragging, ensureAudioContext, rebuildPlaybackGraph, selectEntireTimeline, clearTimelineSelection, synchronizeTimelineSelection, silenceTimelineSelection, status, stemInfo, formatTime, automationEffectModalInstance, panCurveModalInstance } from '../audio-engine.js';
import { automationLanesForTrack, ensureAutomation, activateTrackEffect, removeTrackEffect, generateAutomationCurvePoints, automationRanges, automationPointsFor } from './automation-model.js';
import { getTimelineSelection, setTimelineSelection, trimTimelineSelection, rippleDeleteTimelineSelection } from './timeline-edits.js';
import { drawWaveform } from './waveform-view.js';
import { timelineSelections } from './timeline-state.js';
import { addTimelineCutMarker, getTimelineCutMarkers, removeTimelineCutMarker, splitTimelineRegionAtPlayhead } from './timeline-cuts.js';
import { createTimelineSelection, formatTimelineTick, moveTimelineSelectionBoundary } from '../timeline-units.mjs';
import { getLanguage, t } from '../i18n.js';
import { updateRegionSelection } from './region-selection.js';
import { ensureVocalPitchWorklet } from '../effects/vocal-pitch-echo.js';
import { lucideIcon } from '../lucide.js';
let automationDragState = null, regionSelectionDragState = null;
export function automationCoordinates(event, canvas) {
  const name = canvas?.dataset.waveform, buffer = tracks[name];
  if (!canvas || !buffer || !Number.isFinite(buffer.duration) || buffer.duration <= 0) return null;
  const rect = canvas.getBoundingClientRect(), graphHeight = Math.max(1, rect.height - 20);
  if (rect.width <= 0) return null;
  const lane = automationByTrack[name]?.activeLane || 'pan', [min, max] = automationRanges[lane] || [0, 100];
  const y = Math.max(0, Math.min(graphHeight, event.clientY - rect.top));
  const step = lane === 'pan' ? 5 : lane.startsWith('eq') ? .5 : 1;
  const value = Math.max(min, Math.min(max, Math.round((max - y / graphHeight * (max - min)) / step) * step));
  return { time: Math.max(0, Math.min(buffer.duration, ((event.clientX - rect.left) / rect.width) * buffer.duration)), value, lane };
}
export function closestAutomationPoint(event, canvas, maxDistance = 18) {
  const name = canvas.dataset.waveform, buffer = tracks[name], automation = automationByTrack[name];
  if (!buffer || !automation || !Number.isFinite(buffer.duration) || buffer.duration <= 0) return -1;
  const lane = automation.activeLane || 'pan';
  const points = automationPointsFor(name, lane, buffer.duration);
  if (!points?.length) return -1;
  const rect = canvas.getBoundingClientRect(), graphHeight = rect.height - 20;
  const [min, max] = automationRanges[lane] || [0, 100];
  return points.reduce((closest, point, index) => {
    const x = (point.time / buffer.duration) * rect.width;
    const pointValue = lane === 'pan' ? point.pan : point.value;
    const y = graphHeight * (1 - (pointValue - min) / Math.max(0.001, max - min));
    const distance = Math.hypot(event.clientX - rect.left - x, event.clientY - rect.top - y);
    return distance <= maxDistance && distance < closest.distance ? { index, distance } : closest;
  }, { index: -1, distance: Infinity }).index;
}
export function selectAutomationPoint(event, canvas = event.currentTarget) {
  const name = canvas?.dataset.waveform, buffer = tracks[name];
  if (!canvas || !buffer || !Number.isFinite(buffer.duration) || buffer.duration <= 0) return null;
  if (!automationByTrack[name]) ensureAutomation(name, buffer.duration);
  const coordinates = automationCoordinates(event, canvas);
  if (!coordinates) return null;
  const { time, value, lane } = coordinates, automation = automationByTrack[name];
  const points = automationPointsFor(name, lane);
  const closeIndex = closestAutomationPoint(event, canvas);
  if (closeIndex >= 0) automation.selected = closeIndex;
  else {
    const point = lane === 'pan' ? { time, pan: value } : { time, value };
    points.push(point); points.sort((a, b) => a.time - b.time); automation.selected = points.indexOf(point);
  }
  refreshAutomation(name);
  markProjectDirty();
  return points[automation.selected];
}
export function moveAutomationPoint(event) {
  if (!getAutomationDragging()) return;
  const canvas = event.currentTarget, name = canvas.dataset.waveform, automation = automationByTrack[name], drag = automationDragState;
  if (!drag || drag.canvas !== canvas || drag.pointerId !== event.pointerId) return;
  const buffer = tracks[name];
  if (!buffer || !automation) { setAutomationDragging(false); automationDragState = null; return; }
  const deltaX = event.clientX - drag.startX, deltaY = event.clientY - drag.startY;
  if (!drag.moved && Math.hypot(deltaX, deltaY) < 5) return;
  drag.moved = true;
  const { lane, point } = drag, points = automationPointsFor(name, lane), pointIndex = points.indexOf(point);
  if (pointIndex < 0) return;
  const [min, max] = automationRanges[lane] || [0, 100];
  const graphHeight = Math.max(1, drag.rect.height - 20);
  const step = lane === 'pan' ? 5 : lane.startsWith('eq') ? .5 : 1;
  const nextValue = Math.max(min, Math.min(max, drag.startValue - deltaY / graphHeight * (max - min)));
  const value = deltaY === 0 ? drag.startValue : Math.round(nextValue / step) * step;
  if (lane === 'pan') point.pan = value; else point.value = value;
  const duration = buffer.duration, before = points[pointIndex - 1], after = points[pointIndex + 1];
  const gap = Math.min(.05, ((after?.time ?? duration) - (before?.time ?? 0)) / 2);
  const earliest = before ? Math.min(drag.startTime, before.time + gap) : 0;
  const latest = after ? Math.max(drag.startTime, after.time - gap) : duration;
  const nextTime = drag.startTime + deltaX / Math.max(1, drag.rect.width) * duration;
  point.time = Math.max(earliest, Math.min(latest, nextTime));
  refreshAutomation(name);
  markProjectDirty();
}
export function refreshAutomation(name) {
  // Refresh the selected lane, its points, and the effect chips below the shared track curve.
  let automation = automationByTrack[name];
  if (!automation) {
    if (!tracks[name]) return;
    ensureAutomation(name, tracks[name]?.duration || 0);
    automation = automationByTrack[name];
  }
  automation.activeLane ||= 'pan';
  automation.activeEffects ||= [];
  const panCurveButton = document.querySelector(`[data-pan-curves="${name}"]`);
  if (panCurveButton) {
    const parameter = t(`automation.param.${automation.activeLane}`);
    const label = t('panCurves.openFor', { parameter });
    panCurveButton.hidden = false;
    panCurveButton.setAttribute('aria-label', label);
    panCurveButton.title = label;
  }
  const laneButtons = document.querySelector(`[data-automation-lanes="${name}"]`);
  if (laneButtons) {
    const lanes = automationLanesForTrack(name);
    const laneSignature = lanes.join('|');
    if (laneButtons.dataset.renderedLanes !== laneSignature) {
      laneButtons.innerHTML = lanes.map(lane => `<button type="button" class="audio-button automation-lane" data-button-size="compact" data-select-automation-lane="${name}" data-lane="${lane}">${t(`automation.param.${lane}`)}</button>`).join('');
      laneButtons.dataset.renderedLanes = laneSignature;
      laneButtons.querySelectorAll('[data-select-automation-lane]').forEach(button => {
        button.addEventListener('click', event => {
          if (event.button !== 0) return;
          const currentAutomation = automationByTrack[name];
          if (!currentAutomation) return;
          const lane = button.dataset.lane;
          currentAutomation.activeLane = lane;
          currentAutomation.selected = 0;
          refreshAutomation(name);
        });
        button.oncontextmenu = event => {
          const lane = button.dataset.lane;
          if (lane === 'pan' || lane === 'volume') return;
          event.preventDefault();
          event.stopPropagation();
          automationEffectModalInstance?.open(name, lane);
        };
      });
    }
    laneButtons.querySelectorAll('[data-select-automation-lane]').forEach(button => button.classList.toggle('active', button.dataset.lane === automation.activeLane));
  }
  const points = automationPointsFor(name, automation.activeLane);
  const point = points[automation.selected];
  const time = document.querySelector(`[data-automation-time="${name}"]`);
  if (time) {
    const value = automation.activeLane === 'pan' ? point?.pan : point?.value;
    time.textContent = point ? `${formatTime(point.time)} · ${value}${automation.activeLane === 'volume' ? '%' : ''}` : '—';
  }
  const remove = document.querySelector(`[data-automation-remove="${name}"]`);
  if (remove) remove.disabled = !point;
  if (tracks[name]) drawWaveform(name, tracks[name]);
  updateLiveMix();
}
function startAutomationDrag(event, canvas) {
  if (event.button !== 0 || playheadDragging || getAutomationDragging() || automationDragState) return;
  event.preventDefault();
  const point = selectAutomationPoint(event, canvas);
  if (!point) return;
  const lane = automationByTrack[canvas.dataset.waveform]?.activeLane || 'pan';
  automationDragState = {
    canvas, pointerId: event.pointerId, lane, point,
    startX: event.clientX, startY: event.clientY,
    startTime: point.time,
    startValue: lane === 'pan' ? point.pan : point.value,
    rect: canvas.getBoundingClientRect(), moved: false,
  };
  setAutomationDragging(true);
  try { canvas.setPointerCapture(event.pointerId); } catch {}
}
function startRegionSelectionDrag(event, canvas) {
  if (event.button !== 0 || playheadDragging || getAutomationDragging() || regionSelectionDragState) return;
  const name = canvas.dataset.waveform, buffer = tracks[name];
  if (!buffer || buffer.duration <= 0) return;
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  regionSelectionDragState = {
    canvas,
    name,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startSeconds: Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width))) * buffer.duration,
    initialSelection: timelineSelections.has(name) ? { ...timelineSelections.get(name) } : null,
    rect,
    moved: false,
  };
  try { canvas.setPointerCapture(event.pointerId); } catch {}
}
function moveRegionSelectionDrag(event, canvas) {
  const drag = regionSelectionDragState;
  if (!drag || drag.canvas !== canvas || drag.pointerId !== event.pointerId) return;
  if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
  drag.moved = true;
  const buffer = tracks[drag.name];
  if (!buffer) return;
  const seconds = Math.max(0, Math.min(1, (event.clientX - drag.rect.left) / Math.max(1, drag.rect.width))) * buffer.duration;
  const startSeconds = Math.min(drag.startSeconds, seconds);
  const endSeconds = Math.max(drag.startSeconds, seconds);
  if (endSeconds - startSeconds < 1 / buffer.sampleRate) return;
  setTimelineSelection(drag.name, startSeconds, endSeconds);
}
function finishRegionSelectionDrag(event, canvas, commitClick, cancelled = false) {
  const drag = regionSelectionDragState;
  if (!drag || drag.canvas !== canvas || drag.pointerId !== event.pointerId) return;
  if (!cancelled && drag.moved) moveRegionSelectionDrag(event, canvas);
  regionSelectionDragState = null;
  try { canvas.releasePointerCapture(event.pointerId); } catch {}
  if (cancelled) {
    if (drag.initialSelection) setTimelineSelection(drag.name, drag.initialSelection.startSeconds, drag.initialSelection.endSeconds);
    else clearTimelineSelection(drag.name);
    return;
  }
  if (drag.moved && commitClick) markProjectDirty();
  if (!drag.moved && commitClick) selectAutomationPoint(event, canvas);
}
function bindRegionSelectionHandles() {
  document.querySelectorAll('[data-selection-time-boundary]').forEach(input => {
    if (input.dataset.bound === 'true') return;
    input.dataset.bound = 'true';
    const name = input.closest('[data-selection-time-controls]')?.dataset.selectionTimeControls;
    const boundary = input.dataset.selectionTimeBoundary;
    if (!name || (boundary !== 'start' && boundary !== 'end')) return;
    input.addEventListener('change', () => {
      const buffer = tracks[name], selection = timelineSelections.get(name);
      if (!buffer || !selection) return;
      if (!input.checkValidity()) {
        input.reportValidity();
        updateRegionSelection(name);
        return;
      }
      const seconds = Math.round(Number(input.value) * buffer.sampleRate) / buffer.sampleRate;
      const next = moveTimelineSelectionBoundary(
        selection,
        boundary,
        seconds,
        buffer.duration,
        1 / buffer.sampleRate,
      );
      setTimelineSelection(name, next.startSeconds, next.endSeconds);
      markProjectDirty();
    });
    input.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const buffer = tracks[name], selection = timelineSelections.get(name);
      if (!buffer || !selection) return;
      const step = event.shiftKey ? 0.01 : 0.1;
      let seconds;
      if (event.key === 'ArrowLeft') {
        seconds = boundary === 'start'
          ? selection.startSeconds - step
          : selection.endSeconds - step;
      } else if (event.key === 'ArrowRight') {
        seconds = boundary === 'start'
          ? selection.startSeconds + step
          : selection.endSeconds + step;
      } else if (event.key === 'Home') {
        seconds = boundary === 'start' ? 0 : selection.startSeconds + 1 / buffer.sampleRate;
      } else if (event.key === 'End') {
        seconds = boundary === 'start' ? selection.endSeconds - 1 / buffer.sampleRate : buffer.duration;
      } else return;
      event.preventDefault();
      event.stopPropagation();
      const next = moveTimelineSelectionBoundary(
        selection,
        boundary,
        seconds,
        buffer.duration,
        1 / buffer.sampleRate,
      );
      setTimelineSelection(name, next.startSeconds, next.endSeconds);
      markProjectDirty();
    });
  });
  document.querySelectorAll('[data-region-selection-handle]').forEach(handle => {
    if (handle.dataset.bound === 'true') return;
    handle.dataset.bound = 'true';
    const region = handle.closest('[data-region-selection]');
    const content = region?.closest('[data-wave-content]');
    const name = region?.dataset.regionSelection;
    if (!region || !content || !name) return;
    const boundary = handle.dataset.regionSelectionHandle;
    let activePointerId = null;
    let initialSelection = null;
    const setBoundaryFromPointer = event => {
      const buffer = tracks[name], selection = timelineSelections.get(name);
      if (!buffer || !selection) return;
      const rect = content.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
      const seconds = ratio * buffer.duration;
      const next = moveTimelineSelectionBoundary(
        selection,
        boundary,
        seconds,
        buffer.duration,
        1 / buffer.sampleRate,
      );
      setTimelineSelection(name, next.startSeconds, next.endSeconds);
    };
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || activePointerId !== null || !timelineSelections.has(name)) return;
      event.preventDefault();
      event.stopPropagation();
      activePointerId = event.pointerId;
      initialSelection = { ...timelineSelections.get(name) };
      handle.focus({ preventScroll: true });
      try { handle.setPointerCapture(event.pointerId); } catch {}
    });
    handle.addEventListener('pointermove', event => {
      if (event.pointerId !== activePointerId) return;
      setBoundaryFromPointer(event);
    });
    const finishDrag = (event, cancelled = false) => {
      if (event.pointerId !== activePointerId) return;
      const previousSelection = initialSelection;
      const currentSelection = timelineSelections.get(name);
      activePointerId = null;
      initialSelection = null;
      try { handle.releasePointerCapture(event.pointerId); } catch {}
      if (cancelled) {
        if (previousSelection) setTimelineSelection(name, previousSelection.startSeconds, previousSelection.endSeconds);
        return;
      }
      if (previousSelection && currentSelection
        && (previousSelection.startSeconds !== currentSelection.startSeconds
          || previousSelection.endSeconds !== currentSelection.endSeconds)) {
        markProjectDirty();
      }
    };
    handle.addEventListener('pointerup', event => finishDrag(event));
    handle.addEventListener('pointercancel', event => finishDrag(event, true));
    handle.addEventListener('lostpointercapture', event => finishDrag(event, true));
    handle.addEventListener('keydown', event => {
      const selection = timelineSelections.get(name), buffer = tracks[name];
      if (!selection || !buffer) return;
      const step = event.shiftKey ? 0.01 : 0.1;
      let seconds;
      if (event.key === 'ArrowLeft') seconds = selection[boundary === 'start' ? 'startSeconds' : 'endSeconds'] - step;
      else if (event.key === 'ArrowRight') seconds = selection[boundary === 'start' ? 'startSeconds' : 'endSeconds'] + step;
      else if (event.key === 'Home') seconds = boundary === 'start' ? 0 : selection.startSeconds + 1 / buffer.sampleRate;
      else if (event.key === 'End') seconds = boundary === 'start' ? selection.endSeconds - 1 / buffer.sampleRate : buffer.duration;
      else return;
      event.preventDefault();
      event.stopPropagation();
      const next = moveTimelineSelectionBoundary(
        selection,
        boundary,
        seconds,
        buffer.duration,
        1 / buffer.sampleRate,
      );
      setTimelineSelection(name, next.startSeconds, next.endSeconds);
      markProjectDirty();
    });
  });
}
export function bindAutomation() {
  document.querySelectorAll('[data-cut-marker-add]').forEach(button => {
    button.addEventListener('click', () => {
      const name = button.dataset.cutMarkerAdd;
      const marker = addTimelineCutMarker(name);
      if (!marker) {
        status(t('timeline.cutMarkerUnavailable'), true);
        return;
      }
      status(t('timeline.cutMarkerAdded', {
        track: t(stemInfo[name].titleKey),
        time: formatTimelineTick(marker.seconds, 0.000001),
      }));
    });
  });
  document.querySelectorAll('[data-region-split]').forEach(button => {
    button.addEventListener('click', () => {
      const name = button.dataset.regionSplit;
      const result = splitTimelineRegionAtPlayhead(name);
      if (!result.ok) {
        status(t(`timeline.regionSplitUnavailable.${result.reason}`), true);
        return;
      }
      const selection = timelineSelections.get(name);
      const startSeconds = selection?.startSeconds ?? 0;
      const endSeconds = selection?.endSeconds ?? tracks[name].duration;
      status(t('timeline.regionSplitAdded', {
        track: t(stemInfo[name].titleKey),
        segments: result.segments.length,
        start: formatTimelineTick(startSeconds, 0.000001),
        end: formatTimelineTick(endSeconds, 0.000001),
      }));
    });
  });
  document.querySelectorAll('[data-region-trim]').forEach(button => {
    button.addEventListener('click', () => {
      const name = button.dataset.regionTrim;
      openTrimModal(name);
    });
  });
  document.querySelectorAll('[data-region-ripple-delete]').forEach(button => {
    button.addEventListener('click', () => {
      const name = button.dataset.regionRippleDelete;
      openRippleDeleteModal(name);
    });
  });
  document.querySelectorAll('[data-selection-all]').forEach(button => {
    button.addEventListener('click', () => {
      const name = button.dataset.selectionAll;
      if (!selectEntireTimeline(name)) return;
      markProjectDirty();
      status(t('timeline.selectAllAnnounced', { track: t(stemInfo[name].titleKey) }));
    });
  });
  document.querySelectorAll('[data-selection-clear]').forEach(button => {
    button.addEventListener('click', () => {
      const name = button.dataset.selectionClear;
      if (!tracks[name]) return;
      if (!timelineSelections.has(name)) {
        status(t('timeline.selectionAlreadyClear', { track: t(stemInfo[name].titleKey) }));
        return;
      }
      clearTimelineSelection(name);
      markProjectDirty();
      status(t('timeline.selectionClearedAnnounced', { track: t(stemInfo[name].titleKey) }));
    });
  });
  document.querySelectorAll('[data-selection-sync]').forEach(button => {
    button.addEventListener('click', () => {
      const { synced, skipped } = synchronizeTimelineSelection(button.dataset.selectionSync);
      if (!synced && !skipped) return;
      if (synced) markProjectDirty();
      status(t('timeline.selectionSyncDone', { synced, skipped }));
    });
  });
  document.querySelectorAll('[data-selection-silence]').forEach(button => {
    button.addEventListener('click', () => {
      const name = button.dataset.selectionSilence;
      if (!timelineSelections.has(name)) {
        status(t('timeline.silenceSelectionRequired'), true);
        return;
      }
      if (!silenceTimelineSelection(name)) {
        status(t('timeline.silenceSelectionFailed'), true);
        return;
      }
      const selection = timelineSelections.get(name);
      status(t('timeline.silenceSelectionDone', {
        track: t(stemInfo[name].titleKey),
        start: formatTimelineTick(selection.startSeconds, 0.000001),
        end: formatTimelineTick(selection.endSeconds, 0.000001),
      }));
    });
  });
  document.querySelectorAll('[data-waveform]').forEach(canvas => {
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || playheadDragging || getAutomationDragging() || automationDragState || regionSelectionDragState) return;
      const name = canvas.dataset.waveform, buffer = tracks[name];
      if (!buffer) return;
      if (!automationByTrack[name]) ensureAutomation(name, buffer.duration);
      if (closestAutomationPoint(event, canvas) >= 0) startAutomationDrag(event, canvas);
      else startRegionSelectionDrag(event, canvas);
    });
    canvas.addEventListener('pointermove', event => {
      moveAutomationPoint(event);
      moveRegionSelectionDrag(event, canvas);
    });
    const finishAutomationDrag = event => {
      if (!automationDragState || automationDragState.canvas !== canvas || automationDragState.pointerId !== event.pointerId) return;
      setAutomationDragging(false);
      automationDragState = null;
      try { canvas.releasePointerCapture(event.pointerId); } catch {}
    };
    canvas.addEventListener('pointerup', finishAutomationDrag);
    canvas.addEventListener('pointercancel', finishAutomationDrag);
    canvas.addEventListener('lostpointercapture', finishAutomationDrag);
    canvas.addEventListener('pointerup', event => finishRegionSelectionDrag(event, canvas, true));
    canvas.addEventListener('pointercancel', event => finishRegionSelectionDrag(event, canvas, false, true));
    canvas.addEventListener('lostpointercapture', event => finishRegionSelectionDrag(event, canvas, false, true));
    canvas.addEventListener('dragover', event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; canvas.classList.add('is-drop-target'); });
    canvas.addEventListener('dragleave', () => canvas.classList.remove('is-drop-target'));
    canvas.addEventListener('drop', async event => {
      event.preventDefault(); canvas.classList.remove('is-drop-target');
      let curvePreset;
      try { curvePreset = JSON.parse(event.dataTransfer.getData('application/x-audiosplit-automation-curve')); } catch {}
      if (curvePreset) {
        const name = canvas.dataset.waveform;
        const lane = curvePreset.lane || 'pan';
        const points = generateAutomationCurvePoints(name, curvePreset.preset, lane);
        if (!points) {
          status(getLanguage() === 'en' ? 'Could not apply this curve to the selected track parameter.' : 'Impossible d’appliquer cette courbe au paramètre de cette piste.', true);
          return;
        }
        const automation = automationByTrack[name];
        if (lane === 'pan') automation.points = points;
        else { automation.lanes ||= {}; automation.lanes[lane] = points; }
        automation.activeLane = lane;
        automation.selected = 0;
        refreshAutomation(name);
        markProjectDirty();
        status(t('panCurves.applied', { parameter: t(`automation.param.${lane}`) }));
        return;
      }
      let payload;
      try { payload = JSON.parse(event.dataTransfer.getData('application/x-audiosplit-effect')); } catch { return; }
      if (!payload?.effect || payload.track !== canvas.dataset.waveform || !activateTrackEffect(canvas.dataset.waveform, payload.effect)) {
        status(getLanguage() === 'en' ? 'That effect is not available on this track.' : 'Cet effet n’est pas disponible sur cette piste.', true);
        return;
      }
      if (['vocalHighEcho', 'vocalLowEcho'].includes(payload.effect)) {
        try {
          const context = ensureAudioContext();
          await ensureVocalPitchWorklet(context);
          if (playing) await rebuildPlaybackGraph();
        } catch (error) {
          console.error('Could not initialize the vocal pitch effect.', error);
          status(getLanguage() === 'en'
            ? 'The vocal pitch effect could not be initialized in this browser.'
            : 'Impossible d’initialiser cet effet vocal dans ce navigateur.', true);
          return;
        }
      } else if (playing) {
        await rebuildPlaybackGraph();
      }
      status(getLanguage() === 'en' ? 'Effect added to the track curve.' : 'Effet ajouté à la courbe de la piste.');
    });
  });
  document.querySelectorAll('[data-pan-curves]').forEach(button => button.onclick = () => {
    if (!panCurveModalInstance) {
      console.error('Pan curve modal is not ready yet.');
      return;
    }
    panCurveModalInstance.open(button.dataset.panCurves);
  });
  document.querySelectorAll('[data-automation-remove]').forEach(remove => remove.onclick = () => {
    const name = remove.dataset.automationRemove, automation = automationByTrack[name], lane = automation.activeLane || 'pan', points = automationPointsFor(name, lane);
    if (!points[automation.selected]) return;
    points.splice(automation.selected, 1);
    automation.selected = Math.max(0, Math.min(automation.selected, points.length - 1));
    refreshAutomation(name);
    markProjectDirty();
  });
  bindRegionSelectionHandles();
  bindSelectionKeyboardExtension();
}

/**
 * Étend la sélection active avec Maj + flèches gauche/droite sur la sélection
 * active hors playhead. Le focus sur un input/bouton désactive ce raccourci
 * pour laisser le comportement natif des champs.
 */
function bindSelectionKeyboardExtension() {
  document.addEventListener('keydown', event => {
    if (!event.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"], button, select')) return;
    let handled = false;
    for (const [name, selection] of timelineSelections) {
      const buffer = tracks[name];
      if (!buffer) continue;
      const step = 0.1;
      let nextStart, nextEnd;
      if (event.key === 'ArrowLeft') {
        nextStart = Math.max(0, selection.startSeconds - step);
        nextEnd = selection.endSeconds;
      } else {
        nextStart = selection.startSeconds;
        nextEnd = Math.min(buffer.duration, selection.endSeconds + step);
      }
      if (nextEnd - nextStart < 1 / buffer.sampleRate) continue;
      const next = createTimelineSelection(nextStart, nextEnd);
      timelineSelections.set(name, next);
      updateRegionSelection(name);
      renderTimelineFadeHandles(name);
      renderRegionVisuals(name);
      markProjectDirty();
      handled = true;
    }
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
}

/**
 * Ouvre un modal intégré pour rogner la région sélectionnée d'une piste.
 * Reprend la structure et les styles du modal d'offset de piste
 * (track-state.js : openTrackOffsetModal).
 * @param {string} name - Nom de la piste
 */
function openTrimModal(name) {
  const existing = document.querySelector('.trim-modal');
  if (existing) existing.remove();

  const buffer = tracks[name];
  const selection = timelineSelections.get(name);
  if (!buffer || !selection) return;

  const trackTitle = t(stemInfo[name]?.titleKey || 'stem.accompaniment');

  const modal = document.createElement('div');
  modal.className = 'changelog-modal trim-modal';
  modal.setAttribute('aria-hidden', 'false');

  const backdrop = document.createElement('div');
  backdrop.className = 'changelog-backdrop';
  backdrop.setAttribute('data-interaction-cancel', '');

  const dialog = document.createElement('section');
  dialog.className = 'changelog-dialog trim-dialog app-modal-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'trimModalTitle');
  dialog.setAttribute('aria-describedby', 'trimModalDescription');

  const dialogTop = document.createElement('header');
  dialogTop.className = 'changelog-header';

  const headerDiv = document.createElement('div');

  const eyebrow = document.createElement('p');
  eyebrow.className = 'eyebrow';
  eyebrow.textContent = t('timeline.trimModalTitle');

  const title = document.createElement('h2');
  title.id = 'trimModalTitle';
  title.textContent = t('timeline.trimRegion', { track: trackTitle });

  const description = document.createElement('p');
  description.id = 'trimModalDescription';
  description.textContent = t('timeline.trimRegion', { track: trackTitle });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'changelog-close';
  closeBtn.setAttribute('data-button-variant', 'modal');
  closeBtn.setAttribute('data-modal-close', '');
  closeBtn.setAttribute('aria-label', t('interaction.close'));
  closeBtn.title = t('interaction.close');
  closeBtn.innerHTML = lucideIcon('x');

  const content = document.createElement('div');
  content.className = 'interaction-content';

  // Left trim input
  const leftGroup = document.createElement('label');
  leftGroup.className = 'interaction-input-group';
  const leftLabel = document.createElement('span');
  leftLabel.id = 'trimLeftLabel';
  leftLabel.textContent = t('timeline.trimLeftLabel');
  const leftInput = document.createElement('input');
  leftInput.id = 'trimLeftInput';
  leftInput.type = 'text';
  leftInput.autocomplete = 'off';
  leftInput.maxLength = 120;
  leftInput.value = '0';
  leftInput.inputMode = 'decimal';
  leftGroup.append(leftLabel, leftInput);

  // Right trim input
  const rightGroup = document.createElement('label');
  rightGroup.className = 'interaction-input-group';
  const rightLabel = document.createElement('span');
  rightLabel.id = 'trimRightLabel';
  rightLabel.textContent = t('timeline.trimRightLabel');
  const rightInput = document.createElement('input');
  rightInput.id = 'trimRightInput';
  rightInput.type = 'text';
  rightInput.autocomplete = 'off';
  rightInput.maxLength = 120;
  rightInput.value = '0';
  rightInput.inputMode = 'decimal';
  rightGroup.append(rightLabel, rightInput);

  content.append(leftGroup, rightGroup);

  const actions = document.createElement('footer');
  actions.className = 'interaction-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.setAttribute('data-button-variant', 'modal');
  cancelBtn.id = 'trimCancel';
  cancelBtn.textContent = t('interaction.cancel');

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.setAttribute('data-button-variant', 'primary');
  confirmBtn.id = 'trimAccept';
  confirmBtn.textContent = t('interaction.confirm');

  let closed = false;
  const closeModal = () => {
    if (closed) return;
    closed = true;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    document.removeEventListener('keydown', onEscape);
    setTimeout(() => modal.remove(), 240);
  };

  cancelBtn.onclick = closeModal;
  confirmBtn.onclick = () => {
    const leftSeconds = Number(leftInput.value);
    const rightSeconds = Number(rightInput.value);
    if (!Number.isFinite(leftSeconds) || leftSeconds < 0
      || !Number.isFinite(rightSeconds) || rightSeconds < 0) return;
    const regionDuration = selection.endSeconds - selection.startSeconds;
    if (leftSeconds + rightSeconds >= regionDuration) return; // Ne pas rogner la totalité
    if (trimTimelineSelection(name, leftSeconds, rightSeconds)) {
      closeModal();
    }
  };

  actions.append(cancelBtn, confirmBtn);

  headerDiv.append(eyebrow, title, description);
  dialogTop.append(headerDiv, closeBtn);
  dialog.append(dialogTop, content, actions);
  modal.append(backdrop, dialog);
  document.body.append(modal);

  requestAnimationFrame(() => {
    modal.classList.add('is-open');
  });

  const onEscape = e => { if (e.key === 'Escape') closeModal(); };
  document.addEventListener('keydown', onEscape);

  backdrop.addEventListener('click', closeModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  closeBtn.addEventListener('click', closeModal);

  leftInput.focus();
  leftInput.select();
}

/**
 * Ouvre un modal de confirmation pour la suppression avec décalage (ripple)
 * de la région sélectionnée. Affiche une prévisualisation du décalage avant
 * confirmation. Reprend le style des modals d'interaction existants.
 * @param {string} name - Nom de la piste dont la sélection est supprimée
 */
function openRippleDeleteModal(name) {
  const existing = document.querySelector('.ripple-delete-modal');
  if (existing) existing.remove();

  const selection = timelineSelections.get(name);
  if (!selection) return;
  const deletedDuration = selection.endSeconds - selection.startSeconds;
  const trackTitle = t(stemInfo[name]?.titleKey || 'stem.accompaniment');

  const modal = document.createElement('div');
  modal.className = 'changelog-modal ripple-delete-modal';
  modal.setAttribute('aria-hidden', 'false');

  const backdrop = document.createElement('div');
  backdrop.className = 'changelog-backdrop';
  backdrop.setAttribute('data-interaction-cancel', '');

  const dialog = document.createElement('section');
  dialog.className = 'changelog-dialog ripple-delete-dialog app-modal-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'rippleDeleteModalTitle');
  dialog.setAttribute('aria-describedby', 'rippleDeleteModalDescription');

  const dialogTop = document.createElement('header');
  dialogTop.className = 'changelog-header';

  const headerDiv = document.createElement('div');

  const eyebrow = document.createElement('p');
  eyebrow.className = 'eyebrow';
  eyebrow.textContent = t('timeline.rippleDeleteConfirm');

  const title = document.createElement('h2');
  title.id = 'rippleDeleteModalTitle';
  title.textContent = t('timeline.rippleDelete', { track: trackTitle });

  const description = document.createElement('p');
  description.id = 'rippleDeleteModalDescription';
  description.textContent = t('timeline.ripplePreview', {
    track: trackTitle,
    delta: formatTimelineTick(deletedDuration, 0.000001),
    start: formatTimelineTick(selection.startSeconds, 0.000001),
    end: formatTimelineTick(selection.endSeconds, 0.000001),
  });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'changelog-close';
  closeBtn.setAttribute('data-button-variant', 'modal');
  closeBtn.setAttribute('data-modal-close', '');
  closeBtn.setAttribute('aria-label', t('interaction.close'));
  closeBtn.title = t('interaction.close');
  closeBtn.innerHTML = lucideIcon('x');

  const content = document.createElement('div');
  content.className = 'interaction-content';
  content.append(description);

  // Prévisualisation des pistes dont la sélection sera décalée par le ripple.
  const entries = [...timelineSelections.entries()];
  const selectionsOnly = entries.map(([, sel]) => sel);
  const rippled = rippleTimelineSelections(selectionsOnly, deletedStart, deletedEnd);
  const shifted = [];
  let r = 0;
  for (let i = 0; i < entries.length; i++) {
    const [trackName, sel] = entries[i];
    if (sel.endSeconds <= deletedStart || sel.startSeconds >= deletedEnd) continue;
    const rippledSel = rippled[r];
    r += 1;
    if (!rippledSel) continue; // sélection supprimée par le ripple, non décalée
    if (rippledSel.startSeconds !== sel.startSeconds || rippledSel.endSeconds !== sel.endSeconds) {
      shifted.push({ name: trackName, from: sel, to: rippledSel });
    }
  }
  if (shifted.length) {
    const hint = document.createElement('p');
    hint.className = 'interaction-hint';
    hint.textContent = t('timeline.ripplePreviewTracks', {
      count: shifted.length,
      delta: formatTimelineTick(deletedDuration, 0.000001),
    });
    content.append(hint);
    const list = document.createElement('ul');
    list.className = 'interaction-list';
    for (const { name, from, to } of shifted) {
      const item = document.createElement('li');
      const trackTitle = t(stemInfo[name]?.titleKey || name);
      item.textContent = t('timeline.ripplePreviewTrack', {
        track: trackTitle,
        from: formatTimelineTick(from.startSeconds, 0.000001),
        to: formatTimelineTick(to.startSeconds, 0.000001),
      });
      list.append(item);
    }
    content.append(list);
  }

  const actions = document.createElement('footer');
  actions.className = 'interaction-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.setAttribute('data-button-variant', 'modal');
  cancelBtn.id = 'rippleDeleteCancel';
  cancelBtn.textContent = t('interaction.cancel');

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.setAttribute('data-button-variant', 'primary');
  confirmBtn.id = 'rippleDeleteAccept';
  confirmBtn.textContent = t('interaction.confirm');

  let closed = false;
  const closeModal = () => {
    if (closed) return;
    closed = true;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    document.removeEventListener('keydown', onEscape);
    setTimeout(() => modal.remove(), 240);
  };

  cancelBtn.onclick = closeModal;
  confirmBtn.onclick = () => {
    if (rippleDeleteTimelineSelection(name)) {
      closeModal();
    }
  };

  actions.append(cancelBtn, confirmBtn);

  headerDiv.append(eyebrow, title, description);
  dialogTop.append(headerDiv, closeBtn);
  dialog.append(dialogTop, content, actions);
  modal.append(backdrop, dialog);
  document.body.append(modal);

  requestAnimationFrame(() => {
    modal.classList.add('is-open');
  });

  const onEscape = e => { if (e.key === 'Escape') closeModal(); };
  document.addEventListener('keydown', onEscape);

  backdrop.addEventListener('click', closeModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  closeBtn.addEventListener('click', closeModal);

  confirmBtn.focus();
}
