// Rendu visuel des états de région sur la timeline :
// sélection, silence, rognage (trim), fade et mute.

import { tracks } from '../audio-engine.js';
import {
  timelineSelections,
  timelineSilenceRanges,
  timelineFades,
  timelineBaseBuffers,
} from './timeline-state.js';

const OVERLAY_CLASS = 'region-states';

const STATE_CLASSES = Object.freeze({
  selected: 'region-state--selected',
  silent: 'region-state--silent',
  trimmed: 'region-state--trimmed',
  faded: 'region-state--faded',
  muted: 'region-state--muted',
});

/**
 * Retourne ou crée l'overlay d'état visuel pour une piste.
 * @param {string} name - Nom de la piste
 * @returns {HTMLElement|null}
 */
function getOrCreateOverlay(name) {
  if (typeof document === 'undefined') return null;

  const existing = document.querySelector(`[data-region-states="${name}"]`);
  if (existing) return existing;

  const waveform = document.querySelector(`[data-waveform="${name}"]`);
  const stage = waveform?.closest('.waveform-stage');
  if (!stage) return null;

  const overlay = document.createElement('div');
  overlay.className = OVERLAY_CLASS;
  overlay.dataset.regionStates = name;
  overlay.setAttribute('aria-hidden', 'true');
  overlay.hidden = true;

  stage.append(overlay);
  return overlay;
}

/**
 * Vérifie si le buffer courant diffère sensiblement du buffer de base (rognage / trim).
 * @param {Object|null|undefined} currentBuffer
 * @param {Object|null|undefined} baseBuffer
 * @returns {boolean}
 */
function hasTrimmedBuffer(currentBuffer, baseBuffer) {
  if (!currentBuffer || !baseBuffer) return false;
  if (currentBuffer === baseBuffer) return false;
  if (!Number.isFinite(currentBuffer.duration) || !Number.isFinite(baseBuffer.duration)) {
    return false;
  }
  const sampleRate = currentBuffer.sampleRate || baseBuffer.sampleRate || 44100;
  const epsilon = sampleRate > 0 ? 1 / sampleRate : 0.001;
  return Math.abs(baseBuffer.duration - currentBuffer.duration) > epsilon;
}

function isTrackMutedDom(name) {
  if (typeof document === 'undefined') return false;
  return document.querySelector(`[data-mute="${name}"]`)?.getAttribute('aria-pressed') === 'true';
}

/**
 * Calcule les états visuels actifs pour une piste.
 * @param {string} name - Nom de la piste
 * @param {Object} [ctx] - Contexte optionnel pour les tests unitaires
 * @returns {{selected: boolean, silent: boolean, trimmed: boolean, faded: boolean, muted: boolean}}
 */
export function computeStates(name, ctx = {}) {
  const trackMap = ctx.tracks || tracks;
  const selections = ctx.selections || timelineSelections;
  const silences = ctx.silences || timelineSilenceRanges;
  const fades = ctx.fades || timelineFades;
  const bases = ctx.bases || timelineBaseBuffers;

  const buffer = trackMap?.[name];
  if (!buffer) {
    return { selected: false, silent: false, trimmed: false, faded: false, muted: false };
  }

  const selection = selections?.get?.(name);
  const selected = Boolean(selection);

  const silenceRanges = silences?.get?.(name);
  const silent = Array.isArray(silenceRanges) && silenceRanges.length > 0;

  const baseBuffer = bases?.get?.(name);
  const trimmed = Boolean(hasTrimmedBuffer(buffer, baseBuffer));

  const fadeList = fades?.get?.(name);
  const faded = Array.isArray(fadeList) && fadeList.length > 0;

  const muted = Boolean(ctx.muted ?? isTrackMutedDom(name));

  return { selected, silent, trimmed, faded, muted };
}

/**
 * Calcule la position et la largeur en pourcentage de l'overlay.
 * @param {string} name - Nom de la piste
 * @param {Object} [ctx] - Contexte optionnel pour les tests unitaires
 * @returns {{left: number, width: number}|null}
 */
export function computeGeometry(name, ctx = {}) {
  const trackMap = ctx.tracks || tracks;
  const selections = ctx.selections || timelineSelections;

  const buffer = trackMap?.[name];
  if (!buffer || !Number.isFinite(buffer.duration) || buffer.duration <= 0) {
    return null;
  }

  const selection = selections?.get?.(name);
  if (!selection) {
    return { left: 0, width: 100 };
  }

  const startRatio = Math.max(0, Math.min(1, selection.startSeconds / buffer.duration));
  const endRatio = Math.max(startRatio, Math.min(1, selection.endSeconds / buffer.duration));

  return {
    left: startRatio * 100,
    width: Math.max(0, (endRatio - startRatio) * 100),
  };
}

/**
 * Met à jour l'affichage des états visuels d'une piste dans le DOM.
 * @param {string} name - Nom de la piste
 */
export function renderRegionVisuals(name) {
  const overlay = getOrCreateOverlay(name);
  if (!overlay) return;

  const geometry = computeGeometry(name);
  const states = computeStates(name);
  const hasAnyState = states.selected || states.silent || states.trimmed || states.faded || states.muted;

  if (!hasAnyState || !geometry) {
    overlay.hidden = true;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.classList.remove(
      STATE_CLASSES.selected,
      STATE_CLASSES.silent,
      STATE_CLASSES.trimmed,
      STATE_CLASSES.faded,
      STATE_CLASSES.muted,
    );
    return;
  }

  overlay.style.left = `${geometry.left}%`;
  overlay.style.width = `${geometry.width}%`;

  overlay.classList.toggle(STATE_CLASSES.selected, states.selected);
  overlay.classList.toggle(STATE_CLASSES.silent, states.silent);
  overlay.classList.toggle(STATE_CLASSES.trimmed, states.trimmed);
  overlay.classList.toggle(STATE_CLASSES.faded, states.faded);
  overlay.classList.toggle(STATE_CLASSES.muted, states.muted);

  overlay.hidden = false;
  overlay.setAttribute('aria-hidden', 'false');
}

/**
 * Supprime l'overlay d'état visuel d'une piste.
 * @param {string} name - Nom de la piste
 */
export function clearRegionVisuals(name) {
  if (typeof document === 'undefined') return;
  const overlay = document.querySelector(`[data-region-states="${name}"]`);
  if (overlay) overlay.remove();
}