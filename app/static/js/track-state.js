import { $, tracks, trackOffsets, automationByTrack, automationLanesForTrack, effectDefaults, effectsByTrack, stemInfo, icon, speakerIcon, updateOutputs, markProjectDirty, status, updateLiveMix, bindAutomation, bindPlayheadSeeking, bindFxButtons, bindTrackTimelineZoom, getTimelineFades, getTimelineSilenceRanges, resetTimelineTrackEdits, setTrackTargets, refreshAutomation, setTrackOffset, getTrackOffset, restoreTimelineOffsets, drawWaveform } from './audio-engine.js';
import { t } from './i18n.js';
import { lucideIcon } from './lucide.js';
import { formatTimelineTick } from './timeline-units.mjs';
import { hasSpatialStyle, MAX_SPATIAL_WAYPOINTS, spatialIntensity, spatialSpeed, spatialStyle } from './spatial/spatial-audio.js';
import { getSmoothingOptions } from './features/smoothing-state.js';

export function snapshotTrackControls(names) {
  return Object.fromEntries(names.map((name) => {
    const volume = document.querySelector(`[data-control="${name}"][data-param="volume"]`);
    const pan = document.querySelector(`[data-control="${name}"][data-param="pan"]`);
    const mute = document.querySelector(`[data-mute="${name}"]`);
    const solo = document.querySelector(`[data-solo="${name}"]`);
    return [name, volume && pan && mute ? { volume: volume.value, pan: pan.value, muted: mute.getAttribute('aria-pressed') === 'true', solo: solo?.getAttribute('aria-pressed') === 'true' } : {}];
  }));
}

// Keep spatial settings serializable even while a point is being edited.
// The server requires one bend per waypoint; stale UI arrays must never make
// an otherwise valid project impossible to save.
function normalizedSpatialSettings(spatial) {
  if (!spatial?.enabled || !Array.isArray(spatial.waypoints)) return null;
  const waypoints = spatial.waypoints.slice(0, MAX_SPATIAL_WAYPOINTS).map(point => ({
    x: Math.max(-1, Math.min(1, Number.isFinite(Number(point?.x)) ? Number(point.x) : 0)),
    y: Math.max(-1, Math.min(1, Number.isFinite(Number(point?.y)) ? Number(point.y) : 0)),
    z: Math.max(-1, Math.min(1, Number.isFinite(Number(point?.z)) ? Number(point.z) : 0)),
  }));
  if (!waypoints.length) return null;
  const sourceBends = Array.isArray(spatial.bends) ? spatial.bends : [];
  const bends = waypoints.map((_, index) => {
    const bend = sourceBends[index] || {};
    return {
      x: Math.max(-0.7, Math.min(0.7, Number.isFinite(Number(bend.x)) ? Number(bend.x) : 0)),
      y: Math.max(-0.7, Math.min(0.7, Number.isFinite(Number(bend.y)) ? Number(bend.y) : 0)),
      z: Math.max(-0.7, Math.min(0.7, Number.isFinite(Number(bend.z)) ? Number(bend.z) : 0)),
    };
  });
  const result = {
    enabled: true,
    phase: Math.max(0, Math.min(1, Number(spatial.phase) || 0)),
    waypoints,
    bends,
  };
  if (Number.isFinite(spatial.speed)) result.speed = spatialSpeed(spatial.speed);
  if (Number.isFinite(spatial.intensity)) result.intensity = spatialIntensity(spatial.intensity);
  if (hasSpatialStyle(spatial)) Object.assign(result, spatialStyle(spatial));
  return result;
}

export function savePayload() {
  const names = Object.keys(tracks);
  const automation = Object.fromEntries(names.map(name => {
    const state = automationByTrack[name] || {};
    const points = Array.isArray(state.points)
      ? state.points.map(point => ({ time: Number(point.time), pan: Number(point.pan) }))
      : [];
    const lanes = Object.fromEntries(Object.entries(state.lanes || {}).map(([parameter, lanePoints]) => [
      parameter,
      Array.isArray(lanePoints)
        ? lanePoints.map(point => ({ time: Number(point.time), value: Number(point.value) }))
        : [],
    ]));
    const selected = Number.isInteger(state.selected) && state.selected >= 0 && state.selected < points.length
      ? state.selected
      : 0;
    const spatial3d = normalizedSpatialSettings(state.spatial3d);
    return [name, {
      points,
      selected,
      lanes,
      activeLane: typeof state.activeLane === 'string' ? state.activeLane : 'pan',
      activeEffects: Array.isArray(state.activeEffects) ? [...new Set(state.activeEffects.filter(value => typeof value === 'string'))] : [],
      ...(spatial3d ? { spatial3d } : {}),
    }];
  }));
  return {
    settings: snapshotTrackControls(names),
    effects: Object.fromEntries(names.map(name => [name, effectsByTrack[name] || { ...effectDefaults }])),
    automation,
    smoothing: getSmoothingOptions(),
    timelineFades: getTimelineFades(),
    timelineSilenceRanges: getTimelineSilenceRanges(),
    timelineOffsets: Object.fromEntries([...trackOffsets]),
  };
}
function syncSoloTrackStyles() {
  const soloTracks = new Set([...document.querySelectorAll('[data-solo][aria-pressed="true"]')].map(button => button.dataset.solo));
  document.querySelectorAll('[data-track]').forEach(track => {
    const isSolo = soloTracks.has(track.dataset.track);
    track.classList.toggle('is-solo-active', isSolo);
    track.classList.toggle('is-solo-muted', soloTracks.size > 0 && !isSolo);
  });
}

export function resetTrackCurves(name, lane) {
  const state = automationByTrack[name];
  const duration = tracks[name]?.duration;
  const all = lane === null;
  if (!state || !duration || (!all && !automationLanesForTrack(name).includes(lane))) return false;

  if (all || lane === 'pan') {
    document.querySelector(`[data-control="${name}"][data-param="pan"]`).value = '0';
    state.points = [{ time: 0, pan: 0 }, { time: duration, pan: 0 }];
  }
  if (all || lane === 'volume') {
    document.querySelector(`[data-control="${name}"][data-param="volume"]`).value = '100';
  }
  if (all) {
    state.lanes = {};
    state.activeLane = 'pan';
    state.activeEffects = [];
    effectsByTrack[name] = { ...effectDefaults };
    resetTimelineTrackEdits(name);
  } else {
    if (state.lanes) delete state.lanes[lane];
    if (Object.hasOwn(effectDefaults, lane)) effectsByTrack[name][lane] = effectDefaults[lane];
    state.activeLane = lane;
  }
  state.selected = 0;
  updateOutputs();
  refreshAutomation(name);
  markProjectDirty();
  return true;
}

export function renderTracks(names, savedControls = {}) {
  // Detailed splits expose a bass stem; simple splits use accompaniment as the bass source.
  setTrackTargets(names.includes('bass'), names.includes('other'));
  names.forEach(name => { effectsByTrack[name] ??= { ...effectDefaults }; });
  $('#tracks').innerHTML = names.map((name) => {
    const info = stemInfo[name], trackTitle = t(info.titleKey), trackDetail = t(info.detailKey), saved = savedControls[name] || {};
    const volume = saved.volume ?? 100, pan = saved.pan ?? 0, muted = saved.muted ?? false, solo = saved.solo ?? false;
    const soloLabel = t(solo ? 'control.unsolo' : 'control.solo', { track: trackTitle });
    const muteLabel = t(muted ? 'control.unmute' : 'control.mute', { track: trackTitle });
    const automation = `
      <div class="automation-tools">
        <div class="automation-primary-row">
          <div class="automation-lanes" data-automation-lanes="${name}"></div>
          <span class="automation-time" data-automation-time="${name}">0:00</span>
          <div class="timeline-zoom-controls" role="group" aria-label="${t('timeline.zoomControls')}">
            <button type="button" class="audio-button timeline-zoom-button" data-button-size="tiny-icon" data-timeline-zoom-out="${name}" aria-label="${t('timeline.zoomOut')}" title="${t('timeline.zoomOut')}">${lucideIcon('minus', { size: 13 })}</button>
            <button type="button" class="audio-button timeline-zoom-button" data-button-size="tiny-icon" data-timeline-zoom-in="${name}" aria-label="${t('timeline.zoomIn')}" title="${t('timeline.zoomIn')}">${lucideIcon('plus', { size: 13 })}</button>
          </div>
          <button type="button" class="audio-button remove-point" data-button-size="tiny-icon" data-automation-remove="${name}" title="${t('automation.remove')}" aria-label="${t('automation.remove')}">${lucideIcon('x', { size: 13 })}</button>
        </div>
        <div class="automation-selection-row">
          <div class="timeline-selection-actions" role="group" aria-label="${t('timeline.selectionActions')}">
            <button type="button" class="audio-button" data-button-size="compact" data-selection-all="${name}" aria-label="${t('timeline.selectAll', { track: trackTitle })}" title="${t('timeline.selectAll', { track: trackTitle })}">${t('timeline.selectAllShort')}</button>
            <button type="button" class="audio-button" data-button-size="compact" data-selection-clear="${name}" aria-label="${t('timeline.clearSelection', { track: trackTitle })}" title="${t('timeline.clearSelection', { track: trackTitle })}">${t('timeline.clearSelectionShort')}</button>
            <button type="button" class="audio-button" data-button-size="compact" data-selection-sync="${name}" aria-label="${t('timeline.syncSelection')}" title="${t('timeline.syncSelectionShort')}" disabled>${t('timeline.syncSelectionShort')}</button>
            <button type="button" class="audio-button" data-button-size="compact" data-selection-silence="${name}" aria-label="${t('timeline.silenceSelectionTitle')}" title="${t('timeline.silenceSelectionTitle')}" disabled>${t('timeline.silenceSelectionShort')}</button>
            <button type="button" class="audio-button" data-button-size="compact" data-cut-marker-add="${name}" aria-label="${t('timeline.addCutMarker')}" title="${t('timeline.addCutMarker')}">${t('timeline.cutMarkerShort')}</button>
            <button type="button" class="audio-button" data-button-size="compact" data-region-split="${name}" aria-label="${t('timeline.splitRegionAtPlayhead')}" title="${t('timeline.splitRegionAtPlayhead')}">${t('timeline.splitRegionShort')}</button>
            <button type="button" class="audio-button" data-button-size="compact" data-region-trim="${name}" aria-label="${t('timeline.trimRegion', { track: trackTitle })}" title="${t('timeline.trimRegion', { track: trackTitle })}" disabled>${t('timeline.trimRegionShort')}</button>
            <button type="button" class="audio-button" data-button-size="compact" data-region-ripple-delete="${name}" aria-label="${t('timeline.rippleDelete', { track: trackTitle })}" title="${t('timeline.rippleDelete', { track: trackTitle })}" disabled>${t('timeline.rippleDeleteShort')}</button>
          </div>
          <div class="timeline-selection-time-controls" data-selection-time-controls="${name}" role="group" aria-label="${t('timeline.selectionTimes')}" hidden>
            <label><span>${t('timeline.selectionStartShort')}</span><input type="number" min="0" step="any" inputmode="decimal" data-selection-time-boundary="start" aria-label="${t('timeline.selectionStartTime')}" required></label>
            <label><span>${t('timeline.selectionEndShort')}</span><input type="number" min="0" step="any" inputmode="decimal" data-selection-time-boundary="end" aria-label="${t('timeline.selectionEndTime')}" required></label>
            <label><span>${t('timeline.selectionDurationShort')}</span><output data-selection-duration="${name}" aria-label="${t('timeline.selectionDurationLabel')}"></output></label>
          </div>
        </div>
      </div>`;
    return `<article class="track ${name}" data-track="${name}" draggable="true">
      <div class="track-heading">
        <div class="track-identity">
          <div class="track-icon">${icon(info.icon)}</div>
          <div class="track-title">
            <h3>${trackTitle}</h3><p>${trackDetail}</p>
            <div class="track-meter" data-track-meter="${name}" role="meter" aria-label="${t('control.level', { track: trackTitle })}" aria-valuemin="-60" aria-valuemax="6" aria-valuenow="-60" aria-valuetext="−∞">
              <span class="track-meter-label">${t('control.levelShort')}</span><span class="track-meter-bar"><i data-track-meter-bar="${name}"></i></span><output data-track-meter-value="${name}">−∞</output>
            </div>
          </div>
        </div>
        <div class="track-actions" role="group" aria-label="${trackTitle}">
          <button type="button" class="audio-button track-drag-handle" data-button-variant="primary" data-button-size="small-icon" data-track-drag-handle="${name}" aria-label="${t('timeline.trackReorderHandle', { track: trackTitle })}" title="${t('timeline.trackReorderHandle', { track: trackTitle })}" tabindex="0" aria-keyshortcuts="ArrowUp ArrowDown">${lucideIcon('grip-vertical', { size: 16 })}</button>
          <div class="track-primary-actions">
            <button type="button" class="track-solo" data-button-variant="primary" data-button-size="compact" data-solo="${name}" aria-pressed="${solo}" aria-label="${soloLabel}" title="${soloLabel}">${t('control.soloShort')}</button>
            <button type="button" class="track-reset" data-button-variant="primary" data-button-size="small-icon" data-track-reset="${name}" aria-label="${t('control.reset', { track: trackTitle })}" title="${t('control.reset', { track: trackTitle })}">${lucideIcon('rotate-ccw', { size: 17 })}</button>
            <button type="button" class="fx-button" data-button-variant="primary" data-button-size="fx" data-fx="${name}" aria-label="${t('fx.open', { track: trackTitle })}" title="${t('fx.open', { track: trackTitle })}">Fx</button>
          <button type="button" class="track-move" data-button-variant="primary" data-button-size="small-icon" data-track-move="${name}" aria-label="${t('timeline.moveTrack', { track: trackTitle })}" title="${t('timeline.moveTrack', { track: trackTitle })}">${lucideIcon('sliders-horizontal', { size: 17 })}</button>
          </div>
          <div class="track-quick-controls">
            <button class="mute" data-button-variant="primary" data-button-size="mute" data-mute="${name}" aria-pressed="${muted}" aria-label="${muteLabel}" title="${muteLabel}">${speakerIcon(muted)}</button>
            <button type="button" class="mute pan-curves-trigger" data-button-variant="primary" data-button-size="mute" data-pan-curves="${name}" aria-label="${t('panCurves.open')}" title="${t('panCurves.open')}" hidden><svg class="lucide" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17c4 0 4-10 9-10s5 10 9 10"/><path d="M3 12h18" opacity=".35"/></svg></button>
          </div>
        </div>
      </div>
      <div class="wave-area" title="${t('timeline.zoomHint')}"><div class="wave-content" data-wave-content="${name}"><div class="waveform-stage"><canvas class="waveform" data-waveform="${name}" aria-label="${trackTitle}"></canvas><div class="region-selection" data-region-selection="${name}" role="group" aria-label="${t('timeline.regionSelection')}" hidden><span class="region-selection-bound region-selection-left" aria-hidden="true"></span><div class="region-selection-handle region-selection-handle-left" data-region-selection-handle="start" role="slider" tabindex="0" aria-label="${t('timeline.selectionStart')}" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"></div><span class="region-selection-label" data-region-selection-label="${name}"></span><div class="region-selection-handle region-selection-handle-right" data-region-selection-handle="end" role="slider" tabindex="0" aria-label="${t('timeline.selectionEnd')}" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"></div><span class="region-selection-bound region-selection-right" aria-hidden="true"></span></div><span class="playhead" data-playhead="${name}" role="slider" tabindex="0" aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight" aria-label="${t('playhead.label', { track: trackTitle })}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="0:00"></span></div>${automation}</div></div>
      <div class="track-state-inputs" hidden><input aria-label="${t('control.volume', { track: trackTitle })}" data-control="${name}" data-param="volume" type="range" min="0" max="150" value="${volume}"><output id="${name}VolumeOut">${volume}</output><input aria-label="${t('control.pan', { track: trackTitle })}" data-control="${name}" data-param="pan" type="range" min="-100" max="100" value="${pan}"><output id="${name}PanOut">${pan}</output></div>
    </article>`;
  }).join('');
  document.querySelectorAll('[data-control]').forEach(el => el.oninput = () => { updateOutputs(); markProjectDirty(); });
  document.querySelectorAll('[data-mute]').forEach(button => button.onclick = () => {
    const muted = button.getAttribute('aria-pressed') === 'true', nextMuted = !muted, name = button.dataset.mute;
    const label = t(nextMuted ? 'control.unmute' : 'control.mute', { track: t(stemInfo[name].titleKey) });
    button.setAttribute('aria-pressed', String(nextMuted)); button.setAttribute('aria-label', label); button.title = label; button.innerHTML = speakerIcon(nextMuted); updateLiveMix(); markProjectDirty();
  });
  document.querySelectorAll('[data-solo]').forEach(button => button.onclick = () => {
    const solo = button.getAttribute('aria-pressed') !== 'true', name = button.dataset.solo;
    const label = t(solo ? 'control.unsolo' : 'control.solo', { track: t(stemInfo[name].titleKey) });
    button.setAttribute('aria-pressed', String(solo)); button.setAttribute('aria-label', label); button.title = label; syncSoloTrackStyles(); updateLiveMix(); markProjectDirty();
  });
  bindAutomation();
  names.forEach(refreshAutomation);
  bindPlayheadSeeking();
  bindTrackTimelineZoom();
  bindFxButtons();

  /**
   * Ouvre un modal intégré pour saisir l'offset horizontal d'une piste.
   * Reprend exactement la structure et les styles du modal de suppression
   * de projet (interaction-modal.html : changelog-modal, changelog-dialog,
   * changelog-header, interaction-content, interaction-input-group,
   * interaction-actions).
   * @param {string} name - Nom de la piste
   */
  function openTrackOffsetModal(name) {
    // Ferme tout modal de ce type déjà ouvert
    const existing = document.querySelector('.track-offset-modal');
    if (existing) existing.remove();

    const buffer = tracks[name];
    if (!buffer) return;
    const current = getTrackOffset(name) || 0;
    const trackTitle = t(stemInfo[name]?.titleKey || 'stem.accompaniment');

    const modal = document.createElement('div');
    modal.className = 'changelog-modal track-offset-modal';
    modal.setAttribute('aria-hidden', 'false');

    const backdrop = document.createElement('div');
    backdrop.className = 'changelog-backdrop';
    backdrop.setAttribute('data-interaction-cancel', '');

    const dialog = document.createElement('section');
    dialog.className = 'changelog-dialog track-offset-dialog app-modal-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'trackOffsetModalTitle');
    dialog.setAttribute('aria-describedby', 'trackOffsetDescription');

    const dialogTop = document.createElement('header');
    dialogTop.className = 'changelog-header';

    const headerDiv = document.createElement('div');

    const eyebrow = document.createElement('p');
    eyebrow.className = 'eyebrow';
    eyebrow.textContent = t('timeline.moveTrackEyebrow');

    const title = document.createElement('h2');
    title.id = 'trackOffsetModalTitle';
    title.textContent = t('timeline.moveTrack');

    const description = document.createElement('p');
    description.id = 'trackOffsetDescription';
    description.textContent = t('timeline.moveTrackPrompt', {
      track: trackTitle,
      current: formatTimelineTick(current, 0.01),
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'changelog-close';
    closeBtn.setAttribute('data-button-variant', 'modal');
    closeBtn.setAttribute('data-modal-close', '');
    closeBtn.setAttribute('aria-label', 'Fermer');
    closeBtn.setAttribute('title', 'Fermer');
    closeBtn.innerHTML = '<svg class="lucide" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg>';

    const content = document.createElement('div');
    content.className = 'interaction-content';

    const inputGroup = document.createElement('label');
    inputGroup.id = 'trackOffsetInputGroup';
    inputGroup.className = 'interaction-input-group';

    const inputLabel = document.createElement('span');
    inputLabel.id = 'trackOffsetInputLabel';
    inputLabel.textContent = t('timeline.moveTrackInput');

    const input = document.createElement('input');
    input.id = 'trackOffsetInput';
    input.type = 'text';
    input.autocomplete = 'off';
    input.maxLength = 120;
    input.value = String(current);

    inputGroup.append(inputLabel, input);
    content.append(inputGroup);

    const actions = document.createElement('footer');
    actions.className = 'interaction-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.setAttribute('data-button-variant', 'modal');
    cancelBtn.id = 'trackOffsetCancel';
    cancelBtn.textContent = t('interaction.cancel');

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.setAttribute('data-button-variant', 'primary');
    confirmBtn.id = 'trackOffsetAccept';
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
      const value = Number(input.value);
      if (!Number.isFinite(value) || value < 0) return;
      if (setTrackOffset(name, value)) {
        markProjectDirty();
        drawWaveform(name, buffer);
        status(t('timeline.trackOffsetChanged', {
          track: trackTitle,
          offset: formatTimelineTick(getTrackOffset(name) || 0, 0.01),
        }));
      }
      closeModal();
    };

    actions.append(cancelBtn, confirmBtn);

    headerDiv.append(eyebrow, title, description);
    dialogTop.append(headerDiv, closeBtn);
    dialog.append(dialogTop, content, actions);
    modal.append(backdrop, dialog);
    document.body.append(modal);

    // Animate open
    requestAnimationFrame(() => {
      modal.classList.add('is-open');
    });

    const onEscape = e => { if (e.key === 'Escape') closeModal(); };
    document.addEventListener('keydown', onEscape);

    backdrop.addEventListener('click', closeModal);
    modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
    closeBtn.addEventListener('click', closeModal);

    input.focus();
    input.select();
  }

  document.querySelectorAll('[data-track-move]').forEach(button => {
    button.onclick = () => {
      const name = button.dataset.trackMove;
      openTrackOffsetModal(name);
    };
  });
  bindTrackReorder();
  updateOutputs();
  syncSoloTrackStyles();
}

// Drop indicator line reused across renders (stored at module scope so drag
// event closures always see the current DOM node).
let dragLine = null;

// Drag state shared between per-track events (re-bound each render) and
// parent-level dragover/drop events (bound once), so re-renders don't break
// the closures.
let draggedName = null;
let dragIndex = -1;

/**
 * Reorder the displayed tracks to the given array of track names.
 * Preserves per-track state (controls, offsets, fades, selections, automation)
 * because everything is keyed by track name, not by display order.
 * @param {string[]} newNames - Track names in the new display order
 * @param {string} [movedTrackName] - Name of the track that was moved (for announcements)
 * @returns {boolean} True if the order actually changed
 */
export function reorderTracks(newNames, movedTrackName = null) {
  if (!Array.isArray(newNames) || newNames.length < 2) return false;
  const currentNames = Object.keys(tracks);
  if (currentNames.length !== newNames.length) return false;
  if (JSON.stringify(currentNames) === JSON.stringify(newNames)) return false;

  // Validate that every name refers to a loaded track.
  if (!newNames.every((name) => Object.prototype.hasOwnProperty.call(tracks, name))) return false;

  // Determine which track moved and its previous/new positions.
  let movedTrack = movedTrackName;
  let fromIndex = -1;
  let toIndex = -1;

  if (!movedTrack) {
    for (let i = 0; i < currentNames.length; i += 1) {
      if (currentNames[i] !== newNames[i]) {
        fromIndex = i;
        movedTrack = currentNames[i];
        break;
      }
    }
    for (let i = 0; i < newNames.length; i += 1) {
      if (newNames[i] === movedTrack) {
        toIndex = i;
        break;
      }
    }
  } else {
    fromIndex = currentNames.indexOf(movedTrack);
    toIndex = newNames.indexOf(movedTrack);
  }

  // Snapshot per-track controls before re-render so volume/pan/mute/solo travel with the track.
  const savedControls = snapshotTrackControls(currentNames);

  // Rebuild the tracks object in the new order (same object reference, new key order).
  const orderedTracks = {};
  for (const name of newNames) {
    orderedTracks[name] = tracks[name];
  }
  Object.keys(tracks).forEach((key) => { delete tracks[key]; });
  Object.assign(tracks, orderedTracks);

  // Re-render the track list with preserved controls and re-bind everything.
  renderTracks(newNames, savedControls);

  markProjectDirty();

  // Accessible announcement for keyboard / screen readers.
  if (movedTrack && fromIndex >= 0 && toIndex >= 0 && fromIndex !== toIndex) {
    const trackTitle = t(stemInfo[movedTrack]?.titleKey || movedTrack);
    status(t('timeline.trackMovedFromTo', {
      track: trackTitle,
      from: fromIndex + 1,
      to: toIndex + 1,
    }));
  }

  return true;
}

/**
 * Bind drag-and-drop reordering and keyboard move controls on track rows.
 * Called at the end of renderTracks so it always targets the live DOM.
 */
function bindTrackReorder() {
  const tracksRoot = $('#tracks');
  if (!tracksRoot) return;

  // Create (or reuse) the drop indicator line at module scope so drag
  // event closures always see the current DOM node.
  if (!dragLine || !dragLine.isConnected) {
    dragLine = document.createElement('div');
    dragLine.className = 'track-drop-line';
    dragLine.hidden = true;
    tracksRoot.append(dragLine);
  }

  // Per-track drag events: re-bound on every render because track rows are recreated.
  tracksRoot.querySelectorAll('[data-track]').forEach((track, index) => {
    const name = track.dataset.track;
    track.draggable = true;

    track.addEventListener('dragstart', (event) => {
      draggedName = name;
      dragIndex = index;
      track.classList.add('is-dragging');
      event.dataTransfer.setData('text/plain', name);
      event.dataTransfer.effectAllowed = 'move';
    });

    track.addEventListener('dragend', () => {
      track.classList.remove('is-dragging');
      dragLine.hidden = true;
      draggedName = null;
      dragIndex = -1;
    });
  });

  // Parent-level drag events: bound only once (they survive re-renders).
  if (tracksRoot._reorderBound) {
    // Still (re)bind keyboard handlers on drag handles, as they are recreated.
    bindTrackReorderKeyboard(tracksRoot);
    return;
  }
  tracksRoot._reorderBound = true;

  tracksRoot.addEventListener('dragover', (event) => {
    if (!draggedName) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';

    const target = event.target.closest('[data-track]');
    if (!target || target.dataset.track === draggedName) {
      dragLine.hidden = true;
      return;
    }

    const rect = target.getBoundingClientRect();
    const isUpperHalf = event.clientY < rect.top + rect.height / 2;
    const currentOrder = [...tracksRoot.querySelectorAll('[data-track]')].map((t) => t.dataset.track);
    const targetIndex = currentOrder.indexOf(target.dataset.track);
    const insertIndex = isUpperHalf ? targetIndex : targetIndex + 1;

    const targetEl = tracksRoot.children[insertIndex] || null;
    if (targetEl) {
      tracksRoot.insertBefore(dragLine, targetEl);
    } else {
      tracksRoot.appendChild(dragLine);
    }
    dragLine.hidden = false;
  });

  tracksRoot.addEventListener('drop', (event) => {
    event.preventDefault();
    if (!draggedName) return;
    dragLine.hidden = true;

    const currentOrder = [...tracksRoot.querySelectorAll('[data-track]')].map((t) => t.dataset.track);
    let insertIndex = currentOrder.indexOf(draggedName);

    const target = event.target.closest('[data-track]');
    if (target && target.dataset.track !== draggedName) {
      const rect = target.getBoundingClientRect();
      const isUpperHalf = event.clientY < rect.top + rect.height / 2;
      const targetIndex = currentOrder.indexOf(target.dataset.track);
      insertIndex = isUpperHalf ? targetIndex : targetIndex + 1;
    }

    // Build the new order: remove the dragged track, insert at the target position.
    const newOrder = [...currentOrder];
    newOrder.splice(dragIndex, 1);
    newOrder.splice(insertIndex, 0, draggedName);

    reorderTracks(newOrder, draggedName);
  });

  bindTrackReorderKeyboard(tracksRoot);
}

/**
 * Bind keyboard move (ArrowUp/ArrowDown) on drag handles.
 * Re-bound on every render because drag handles are recreated.
 */
function bindTrackReorderKeyboard(tracksRoot) {
  tracksRoot.querySelectorAll('[data-track-drag-handle]').forEach((handle) => {
    handle.addEventListener('keydown', (event) => {
      if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();

      const track = handle.closest('[data-track]');
      if (!track) return;
      const name = track.dataset.track;
      const currentOrder = Object.keys(tracks);
      const index = currentOrder.indexOf(name);
      if (index < 0) return;

      const newIndex = event.key === 'ArrowUp' ? index - 1 : index + 1;
      if (newIndex < 0 || newIndex >= currentOrder.length) return;

      const newOrder = [...currentOrder];
      newOrder.splice(index, 1);
      newOrder.splice(newIndex, 0, name);

      reorderTracks(newOrder, name);
    });
  });
}

// Stop all live nodes together because every stem starts at the same audio clock time.
