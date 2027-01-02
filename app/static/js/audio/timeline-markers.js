// Marqueurs nommés et marqueurs de boucle pour la timeline.
//
// Marqueur nommé : { id, label, timeSeconds, color? }
// Marqueur de boucle : { id, label, startSeconds, endSeconds, active, color? }
import { tracks, markProjectDirty } from '../audio-engine.js';
import { createInteractionModal } from '../modal-manager.js';
import { t } from '../i18n.js';
import { formatTimelineTick } from '../timeline-units.mjs';

const MARKER_PREFIX = 'marker-';
const LOOP_PREFIX = 'loop-';
let _nextNamedMarkerEditId = 1;
let _nextLoopEditId = 1;

// Stores parallèles aux Maps existantes de timeline-state.js.
export const timelineNamedMarkers = new Map(); // name -> Map<id, marker>
export const timelineLoopMarkers = new Map();  // name -> Map<id, loop>

export function nextNamedMarkerEditId() { return _nextNamedMarkerEditId++; }
export function nextLoopEditId() { return _nextLoopEditId++; }

// Rétrocompatibilité : nextMarkerEditId reste disponible (alias du compteur nommé).
export function nextMarkerEditId() { return nextNamedMarkerEditId(); }

// ---------------------------------------------------------------------------
// Helpers internes
// ---------------------------------------------------------------------------

function sanitizeLabel(label = '') {
  const cleaned = String(label).trim().slice(0, 60);
  return cleaned.length > 0 ? cleaned : null;
}

function isFiniteTime(value) {
  return Number.isFinite(value) && value >= 0;
}

function getMarkersMap(name, kind) {
  return kind === 'loop' ? timelineLoopMarkers : timelineNamedMarkers;
}

export function getNamedMarkers(name) {
  return [...(timelineNamedMarkers.get(name)?.values() || [])];
}

export function getLoopMarkers(name) {
  return [...(timelineLoopMarkers.get(name)?.values() || [])];
}

// ---------------------------------------------------------------------------
// Marqueurs nommés
// ---------------------------------------------------------------------------

export function addNamedMarker(name, timeSeconds, label = '', color = '') {
  const buffer = tracks[name];
  if (!buffer) {
    console.warn(`[timeline-markers] addNamedMarker: aucun buffer pour la piste "${name}"`);
    return null;
  }
  if (!isFiniteTime(timeSeconds)) {
    console.warn(`[timeline-markers] addNamedMarker: timeSeconds invalide (${timeSeconds}) pour la piste "${name}"`);
    return null;
  }
  if (timeSeconds > buffer.duration) {
    console.warn(`[timeline-markers] addNamedMarker: timeSeconds (${timeSeconds}) dépasse la durée du buffer (${buffer.duration}) pour la piste "${name}"`);
    return null;
  }
  const idNum = nextNamedMarkerEditId();
  const cleanLabel = sanitizeLabel(label) || `Marker ${idNum}`;
  const id = `${MARKER_PREFIX}${idNum}`;
  const marker = Object.freeze({ id, label: cleanLabel, timeSeconds, color: color || '' });
  let map = timelineNamedMarkers.get(name);
  if (!map) { map = new Map(); timelineNamedMarkers.set(name, map); }
  map.set(id, marker);
  return { ...marker };
}

export function removeNamedMarker(name, id) {
  const map = timelineNamedMarkers.get(name);
  if (!map || !map.has(id)) return false;
  map.delete(id);
  return true;
}

export function updateNamedMarker(name, id, patch = {}) {
  const map = timelineNamedMarkers.get(name);
  if (!map || !map.has(id)) return null;
  const marker = { ...map.get(id) };
  if (patch.label !== undefined) {
    const clean = sanitizeLabel(patch.label);
    if (clean === null) return null;
    marker.label = clean;
  }
  if (patch.timeSeconds !== undefined) {
    const buffer = tracks[name];
    if (!buffer || !isFiniteTime(patch.timeSeconds) || patch.timeSeconds > buffer.duration) return null;
    marker.timeSeconds = patch.timeSeconds;
  }
  if (patch.color !== undefined) marker.color = String(patch.color || '');
  map.set(id, Object.freeze(marker));
  return { ...marker };
}

// ---------------------------------------------------------------------------
// Marqueurs de boucle
// ---------------------------------------------------------------------------

export function addLoopMarker(name, startSeconds, endSeconds, label = '', color = '', active = true) {
  const buffer = tracks[name];
  if (!buffer) {
    console.warn(`[timeline-markers] addLoopMarker: aucun buffer pour la piste "${name}"`);
    return null;
  }
  if (!isFiniteTime(startSeconds) || !isFiniteTime(endSeconds)) {
    console.warn(`[timeline-markers] addLoopMarker: startSeconds (${startSeconds}) ou endSeconds (${endSeconds}) invalide pour la piste "${name}"`);
    return null;
  }
  if (startSeconds < 0 || endSeconds > buffer.duration) {
    console.warn(`[timeline-markers] addLoopMarker: bornes hors de la durée du buffer (${buffer.duration}) pour la piste "${name}": [${startSeconds}, ${endSeconds}]`);
    return null;
  }
  if (endSeconds - startSeconds < 1 / buffer.sampleRate) {
    console.warn(`[timeline-markers] addLoopMarker: boucle trop courte (${endSeconds - startSeconds}s) pour la piste "${name}"`);
    return null;
  }
  const idNum = nextLoopEditId();
  const cleanLabel = sanitizeLabel(label) || `Loop ${idNum}`;
  const id = `${LOOP_PREFIX}${idNum}`;
  const loop = Object.freeze({ id, label: cleanLabel, startSeconds, endSeconds, active: Boolean(active), color: color || '' });
  let map = timelineLoopMarkers.get(name);
  if (!map) { map = new Map(); timelineLoopMarkers.set(name, map); }
  map.set(id, loop);
  return { ...loop };
}

export function removeLoopMarker(name, id) {
  const map = timelineLoopMarkers.get(name);
  if (!map || !map.has(id)) return false;
  map.delete(id);
  return true;
}

export function updateLoopMarker(name, id, patch = {}) {
  const map = timelineLoopMarkers.get(name);
  if (!map || !map.has(id)) return null;
  const loop = { ...map.get(id) };
  if (patch.label !== undefined) {
    const clean = sanitizeLabel(patch.label);
    if (clean === null) return null;
    loop.label = clean;
  }
  if (patch.startSeconds !== undefined || patch.endSeconds !== undefined) {
    const buffer = tracks[name];
    if (!buffer) return null;
    const start = patch.startSeconds !== undefined ? patch.startSeconds : loop.startSeconds;
    const end = patch.endSeconds !== undefined ? patch.endSeconds : loop.endSeconds;
    if (!isFiniteTime(start) || !isFiniteTime(end)) return null;
    if (start < 0 || end > buffer.duration) return null;
    if (end - start < 1 / buffer.sampleRate) return null;
    loop.startSeconds = start;
    loop.endSeconds = end;
  }
  if (patch.active !== undefined) loop.active = Boolean(patch.active);
  if (patch.color !== undefined) loop.color = String(patch.color || '');
  map.set(id, Object.freeze(loop));
  return { ...loop };
}

// ---------------------------------------------------------------------------
// Aides boucle active (utilisé par audio-engine.js pendant la lecture)
// ---------------------------------------------------------------------------

export function getActiveLoop(name) {
  const map = timelineLoopMarkers.get(name);
  if (!map) return null;
  for (const loop of map.values()) {
    if (loop.active) return { ...loop };
  }
  return null;
}

export function setLoopActive(name, id, active) {
  const map = timelineLoopMarkers.get(name);
  if (!map || !map.has(id)) return false;
  const loop = { ...map.get(id), active: Boolean(active) };
  map.set(id, Object.freeze(loop));
  return true;
}

export function clearMarkersForTrack(name) {
  timelineNamedMarkers.delete(name);
  timelineLoopMarkers.delete(name);
}

export function clearAllTimelineMarkers() {
  timelineNamedMarkers.clear();
  timelineLoopMarkers.clear();
  document.querySelectorAll('[data-timeline-markers]').forEach(layer => layer.remove());
}

/**
 * Met à l'échelle proportionnellement les marqueurs nommés et boucles d'une piste
 * après un changement de durée du buffer (changement de tempo).
 * Recalcule timeSeconds / startSeconds / endSeconds = valeur × scale, clampé dans
 * [0, buffer.duration]. Les boucles conservent startSeconds < endSeconds.
 * Non destructif : seuls les métadonnées en secondes sont modifiées, le buffer
 * audio n'est jamais touché.
 * @param {string} name - Nom de la piste
 * @param {number} scale - Facteur de mise à l'échelle (newDuration / oldDuration)
 * @returns {boolean} True si au moins un marqueur ou une boucle a été modifié
 */
export function scaleTimelineMarkers(name, scale) {
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError('scale must be greater than zero.');
  const buffer = tracks[name];
  if (!buffer) return false;
  const newDuration = buffer.duration;
  const sample = 1 / buffer.sampleRate;
  let changed = false;

  // Marqueurs nommés : timeSeconds = valeur × scale, clampé dans [0, newDuration].
  const namedMap = timelineNamedMarkers.get(name);
  if (namedMap) {
    for (const [id, marker] of namedMap) {
      const nextTime = Math.max(0, Math.min(newDuration, marker.timeSeconds * scale));
      if (nextTime !== marker.timeSeconds) {
        if (updateNamedMarker(name, id, { timeSeconds: nextTime })) changed = true;
      }
    }
  }

  // Boucles : startSeconds / endSeconds = valeur × scale, clampé, avec start < end.
  const loopMap = timelineLoopMarkers.get(name);
  if (loopMap) {
    for (const [id, loop] of loopMap) {
      let start = Math.max(0, Math.min(newDuration, loop.startSeconds * scale));
      let end = Math.max(0, Math.min(newDuration, loop.endSeconds * scale));
      if (end - start < sample) {
        if (end <= 0) {
          if (removeLoopMarker(name, id)) changed = true;
          continue;
        }
        start = Math.max(0, end - sample);
      }
      if (start !== loop.startSeconds || end !== loop.endSeconds) {
        if (updateLoopMarker(name, id, { startSeconds: start, endSeconds: end })) changed = true;
      }
    }
  }

  return changed;
}

// ---------------------------------------------------------------------------
// Normalisation du payload sauvegardé (rétrocompatible).
// Accepte : undefined/null, un objet { name: [markers] }, ou un tableau
// d'entrées { name, markers }. Retourne toujours [{ name, markers }].
// ---------------------------------------------------------------------------
export function normalizeMarkersPayload(value) {
  if (value == null || typeof value !== 'object') return [];
  if (Array.isArray(value)) {
    return value
      .filter(item => item && typeof item === 'object' && !Array.isArray(item) && item.name !== undefined)
      .map(item => ({
        name: item.name,
        markers: Array.isArray(item.markers) ? item.markers : [],
      }));
  }
  return Object.entries(value).map(([name, markers]) => ({
    name,
    markers: Array.isArray(markers) ? markers : [],
  }));
}

// ---------------------------------------------------------------------------
// Visual rendering of markers and loop regions on the waveform canvas stage.
// ---------------------------------------------------------------------------

export function renderTrackMarkers(name) {
  const buffer = tracks[name];
  if (!buffer) return;

  const waveform = document.querySelector(`[data-waveform="${name}"]`);
  const stage = waveform?.closest('.waveform-stage');
  if (!stage) return;

  let layer = stage.querySelector('[data-timeline-markers]');
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'timeline-markers';
    layer.dataset.timelineMarkers = name;
    layer.setAttribute('role', 'group');
    stage.append(layer);
  }
  layer.replaceChildren();

  const pxPerSecond = 100 / buffer.duration;

  // Named markers
  const named = getNamedMarkers(name);
  for (const marker of named) {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'timeline-named-marker';
    control.dataset.markerId = marker.id;
    control.style.left = `${marker.timeSeconds * pxPerSecond}%`;
    control.style.color = marker.color || '#d7ff54';
    control.setAttribute('role', 'button');
    control.setAttribute('tabindex', '0');
    control.setAttribute('aria-label', marker.label || 'Marker');
    control.title = marker.label || 'Marker';
    const label = document.createElement('span');
    label.className = 'timeline-marker-label';
    label.textContent = marker.label || 'M';
    control.append(label);
    bindMarkerDrag(name, marker, control);
    layer.append(control);
  }

  // Loop regions
  const loops = getLoopMarkers(name);
  for (const loop of loops) {
    if (!loop.active) continue;
    const widthPct = ((loop.endSeconds - loop.startSeconds) / buffer.duration) * 100;
    const leftPct = (loop.startSeconds / buffer.duration) * 100;

    const region = document.createElement('div');
    region.className = 'timeline-loop-region';
    region.dataset.loopId = loop.id;
    region.setAttribute('role', 'button');
    region.setAttribute('tabindex', '0');
    region.setAttribute('aria-label', loop.label || 'Boucle');
    region.style.left = `${leftPct}%`;
    region.style.width = `${widthPct}%`;
    region.style.backgroundColor = loop.color || 'rgba(120, 200, 255, 0.18)';
    region.style.border = '1px dashed rgba(100, 180, 220, 0.75)';
    region.style.borderRadius = '6px';

    const loopLabel = document.createElement('span');
    loopLabel.className = 'timeline-loop-label';
    loopLabel.textContent = loop.label || 'Boucle';
    region.append(loopLabel);

    const leftHandle = document.createElement('button');
    leftHandle.type = 'button';
    leftHandle.className = 'timeline-loop-handle timeline-loop-handle-left';
    leftHandle.style.backgroundColor = loop.color || '#77dce8';
    leftHandle.title = t('timeline.loopStartHandle', { label: loop.label });
    leftHandle.setAttribute('aria-label', leftHandle.title);
    leftHandle.setAttribute('role', 'slider');
    leftHandle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowDown ArrowUp Shift+ArrowLeft Shift+ArrowRight Home End');
    leftHandle.setAttribute('aria-valuemin', '0');
    leftHandle.setAttribute('aria-valuemax', String(Math.max(0, loop.endSeconds - 1 / buffer.sampleRate)));
    leftHandle.setAttribute('aria-valuenow', String(loop.startSeconds));
    leftHandle.setAttribute('aria-valuetext', t('timeline.loopBoundaryValue', { time: formatTimelineTick(loop.startSeconds, 0.001) }));
    region.append(leftHandle);

    const rightHandle = document.createElement('button');
    rightHandle.type = 'button';
    rightHandle.className = 'timeline-loop-handle timeline-loop-handle-right';
    rightHandle.style.backgroundColor = loop.color || '#77dce8';
    rightHandle.title = t('timeline.loopEndHandle', { label: loop.label });
    rightHandle.setAttribute('aria-label', rightHandle.title);
    rightHandle.setAttribute('role', 'slider');
    rightHandle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowDown ArrowUp Shift+ArrowLeft Shift+ArrowRight Home End');
    rightHandle.setAttribute('aria-valuemin', String(Math.min(buffer.duration, loop.startSeconds + 1 / buffer.sampleRate)));
    rightHandle.setAttribute('aria-valuemax', String(buffer.duration));
    rightHandle.setAttribute('aria-valuenow', String(loop.endSeconds));
    rightHandle.setAttribute('aria-valuetext', t('timeline.loopBoundaryValue', { time: formatTimelineTick(loop.endSeconds, 0.001) }));
    region.append(rightHandle);

    bindLoopHandleDrag(name, loop, region, leftHandle, rightHandle);

    layer.append(region);
  }
}

/**
 * Bind pointer drag on loop handles to resize a loop region.
 * Updates startSeconds/endSeconds through updateLoopMarker (non-destructive:
 * only metadata changes, the audio buffer is never touched).
 * @param {string} name - Track name
 * @param {Object} loop - Loop record { id, startSeconds, endSeconds, ... }
 * @param {HTMLElement} region - The loop region element
 * @param {HTMLElement} leftHandle - Left resize handle
 * @param {HTMLElement} rightHandle - Right resize handle
 */
function bindLoopHandleDrag(name, loop, region, leftHandle, rightHandle) {
  const buffer = tracks[name];
  if (!buffer) return;

  const sample = 1 / buffer.sampleRate;

  const updateRegionGeometry = () => {
    const current = timelineLoopMarkers.get(name)?.get(loop.id);
    if (!current) return;
    region.style.left = `${(current.startSeconds / buffer.duration) * 100}%`;
    region.style.width = `${((current.endSeconds - current.startSeconds) / buffer.duration) * 100}%`;
    leftHandle.setAttribute('aria-valuemax', String(Math.max(0, current.endSeconds - sample)));
    leftHandle.setAttribute('aria-valuenow', String(current.startSeconds));
    leftHandle.setAttribute('aria-valuetext', t('timeline.loopBoundaryValue', { time: formatTimelineTick(current.startSeconds, 0.001) }));
    rightHandle.setAttribute('aria-valuemin', String(Math.min(buffer.duration, current.startSeconds + sample)));
    rightHandle.setAttribute('aria-valuenow', String(current.endSeconds));
    rightHandle.setAttribute('aria-valuetext', t('timeline.loopBoundaryValue', { time: formatTimelineTick(current.endSeconds, 0.001) }));
  };

  const moveTo = (clientX) => {
    const rect = region.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const seconds = ratio * buffer.duration;

    const current = timelineLoopMarkers.get(name)?.get(loop.id);
    if (!current) return;

    if (dragState.side === 'left') {
      const newStart = Math.max(0, Math.min(seconds, current.endSeconds - sample));
      updateLoopMarker(name, loop.id, { startSeconds: newStart });
    } else {
      const newEnd = Math.min(buffer.duration, Math.max(seconds, current.startSeconds + sample));
      updateLoopMarker(name, loop.id, { endSeconds: newEnd });
    }
    updateRegionGeometry();
  };

  let dragState = null; // { side: 'left'|'right', handle: HTMLElement, pointerId: number, startSeconds: number, endSeconds: number }

  const startDrag = (event, side) => {
    if (event.button !== 0 || dragState) return;
    event.preventDefault();
    event.stopPropagation();
    dragState = { side, handle: event.currentTarget, pointerId: event.pointerId,
      startSeconds: timelineLoopMarkers.get(name)?.get(loop.id)?.startSeconds,
      endSeconds: timelineLoopMarkers.get(name)?.get(loop.id)?.endSeconds };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {}
  };

  const moveDrag = (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    moveTo(event.clientX);
  };

  const endDrag = (event, cancelled = false) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const initial = dragState;
    dragState = null;
    try { initial.handle.releasePointerCapture(event.pointerId); } catch {}
    if (cancelled) {
      updateLoopMarker(name, loop.id, { startSeconds: initial.startSeconds, endSeconds: initial.endSeconds });
      updateRegionGeometry();
      return;
    }
    const current = timelineLoopMarkers.get(name)?.get(loop.id);
    if (current && (initial.startSeconds !== current.startSeconds || initial.endSeconds !== current.endSeconds)) markProjectDirty();
  };

  leftHandle.addEventListener('pointerdown', event => startDrag(event, 'left'));
  rightHandle.addEventListener('pointerdown', event => startDrag(event, 'right'));
  leftHandle.addEventListener('pointermove', moveDrag);
  rightHandle.addEventListener('pointermove', moveDrag);
  leftHandle.addEventListener('pointerup', endDrag);
  rightHandle.addEventListener('pointerup', endDrag);
  leftHandle.addEventListener('pointercancel', event => endDrag(event, true));
  rightHandle.addEventListener('pointercancel', event => endDrag(event, true));
  leftHandle.addEventListener('lostpointercapture', event => endDrag(event, true));
  rightHandle.addEventListener('lostpointercapture', event => endDrag(event, true));

  const adjustBoundaryByKeyboard = (event, side) => {
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    const current = timelineLoopMarkers.get(name)?.get(loop.id);
    if (!current) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 0.01 : 0.1;
    const currentValue = side === 'left' ? current.startSeconds : current.endSeconds;
    const lower = side === 'left' ? 0 : current.startSeconds + sample;
    const upper = side === 'left' ? current.endSeconds - sample : buffer.duration;
    let next = currentValue;
    if (key === 'Home') next = lower;
    else if (key === 'End') next = upper;
    else if (key === 'ArrowLeft' || key === 'ArrowDown') next -= step;
    else next += step;
    next = Math.max(lower, Math.min(upper, next));
    const patch = side === 'left' ? { startSeconds: next } : { endSeconds: next };
    if (next === currentValue || !updateLoopMarker(name, loop.id, patch)) return;
    updateRegionGeometry();
    markProjectDirty();
  };
  leftHandle.addEventListener('keydown', event => adjustBoundaryByKeyboard(event, 'left'));
  rightHandle.addEventListener('keydown', event => adjustBoundaryByKeyboard(event, 'right'));
}

/**
 * Bind pointer drag on a named marker to move it along the timeline.
 * Updates timeSeconds through updateNamedMarker (non-destructive: only
 * metadata changes, the audio buffer is never touched). Position is bounded
 * to [0, buffer.duration].
 * @param {string} name - Track name
 * @param {Object} marker - Marker record { id, label, timeSeconds, ... }
 * @param {HTMLElement} control - The marker button element
 */
function bindMarkerDrag(name, marker, control) {
  const buffer = tracks[name];
  if (!buffer) return;

  const stage = control.closest('.waveform-stage');
  if (!stage) return;

  const pxPerSecond = 100 / buffer.duration;

  let dragState = null; // { markerId: string, pointerId: number, initialTime: number }

  const startDrag = (event) => {
    if (event.button !== 0 || dragState) return;
    event.stopPropagation();
    control.focus({ preventScroll: true });
    dragState = { markerId: marker.id, pointerId: event.pointerId, initialTime: marker.timeSeconds };
    try {
      control.setPointerCapture(event.pointerId);
    } catch {}
  };

  const moveDrag = (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const rect = stage.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const seconds = Math.max(0, Math.min(buffer.duration, ratio * buffer.duration));
    const updated = updateNamedMarker(name, marker.id, { timeSeconds: seconds });
    if (updated) {
      control.style.left = `${updated.timeSeconds * pxPerSecond}%`;
    }
  };

  const endDrag = (event, cancelled = false) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const initialTime = dragState.initialTime;
    dragState = null;
    try { control.releasePointerCapture(event.pointerId); } catch {}
    if (cancelled) {
      updateNamedMarker(name, marker.id, { timeSeconds: initialTime });
      renderTrackMarkers(name);
      return;
    }
    const current = timelineNamedMarkers.get(name)?.get(marker.id);
    if (current && initialTime !== current.timeSeconds) markProjectDirty();
  };

  control.addEventListener('pointerdown', startDrag);
  control.addEventListener('pointermove', moveDrag);
  control.addEventListener('pointerup', endDrag);
  control.addEventListener('pointercancel', event => endDrag(event, true));
  control.addEventListener('lostpointercapture', event => endDrag(event, true));
}

/**
 * Bind click/keyboard interactions for marker and loop elements.
 * @param {string} name - Track name
 * @param {Function} onMarkerClick - (markerId) => void
 * @param {Function} onLoopClick - (loopId) => void
 */
export function bindMarkerInteractions(name, onMarkerClick, onLoopClick) {
  const waveform = document.querySelector(`[data-waveform="${name}"]`);
  const stage = waveform?.closest('.waveform-stage');
  if (!stage) return;

  const layer = stage.querySelector('[data-timeline-markers]');
  if (!layer) return;

  layer.querySelectorAll('[data-marker-id]').forEach(btn => {
    if (btn.dataset.listenersBound === 'true') return;
    const id = btn.dataset.markerId;
    const jump = () => { if (typeof onMarkerClick === 'function') onMarkerClick(id); };
    btn.addEventListener('click', () => {
      btn.focus({ preventScroll: true });
      jump();
    });
    btn.addEventListener('keydown', async (event) => {
      if (['Enter', ' '].includes(event.key)) { event.preventDefault(); jump(); }
      else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        event.stopPropagation();
        removeNamedMarker(name, id);
        markProjectDirty();
        renderTrackMarkers(name);
        // Restaurer le focus sur le bouton « Tout » de la piste après suppression
        const allBtn = document.querySelector(`[data-selection-all="${name}"]`);
        if (allBtn) allBtn.focus();
      }
      else if (event.key === 'F2') {
        event.preventDefault();
        event.stopPropagation();
        const current = getNamedMarkers(name).find(m => m.id === id);
        const dialogs = createInteractionModal();
        const newLabel = await dialogs.prompt({
          title: t('timeline.renameMarker'),
          inputLabel: t('timeline.markerLabel'),
          value: current ? current.label : '',
          maxLength: 60,
        });
        if (newLabel !== null) {
          const updated = updateNamedMarker(name, id, { label: newLabel });
          if (updated) {
            markProjectDirty();
            // Mise à jour visuelle immédiate sans re-rendu complet (perdrait le focus)
            const ctrl = document.querySelector(`[data-marker-id="${id}"]`);
            if (ctrl) {
              const labelEl = ctrl.querySelector('.timeline-marker-label');
              if (labelEl) labelEl.textContent = updated.label;
              ctrl.setAttribute('aria-label', updated.label);
              ctrl.title = updated.label;
            }
          }
        }
      }
    });
    btn.dataset.listenersBound = 'true';
  });

  layer.querySelectorAll('[data-loop-id]').forEach(region => {
    if (region.dataset.listenersBound === 'true') return;
    const id = region.dataset.loopId;
    const jump = () => { if (typeof onLoopClick === 'function') onLoopClick(id); };
    region.addEventListener('click', jump);
    region.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); jump(); } });
    region.dataset.listenersBound = 'true';
  });
}
