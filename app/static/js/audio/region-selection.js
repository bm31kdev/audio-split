import { $, tracks, timelineDuration, markProjectDirty, updatePlayheads } from '../audio-engine.js';
import { timelineSelections, timelineBaseBuffers } from './timeline-state.js';
import { formatTimelineTick, timelineSelectionBounds } from '../timeline-units.mjs';
import { t } from '../i18n.js';
import { getShortcutBindings } from '../keyboard-shortcuts.js';
function ariaShortcut(binding) {
  if (typeof binding !== 'string') return '';
  const shifted = binding.startsWith('Shift+');
  const code = shifted ? binding.slice(6) : binding;
  const key = code.startsWith('Key') ? code.slice(3)
    : code.startsWith('Digit') ? code.slice(5)
      : code.startsWith('Numpad') ? code.slice(6)
        : code;
  return shifted ? 'Shift+' + key : key;
}

function selectionShortcutKeys() {
  const bindings = getShortcutBindings();
  return [bindings.goToStart, bindings.goToEnd].map(ariaShortcut).filter(Boolean).join(' ');
}

const documentRoot = typeof document !== 'undefined' ? document.documentElement : null;
if (documentRoot && typeof window !== 'undefined' && typeof window.addEventListener === 'function'
  && !documentRoot.dataset.selectionShortcutAnnouncementsBound) {
  documentRoot.dataset.selectionShortcutAnnouncementsBound = 'true';
  window.addEventListener('audiosplit:shortcuts-updated', () => {
    document.querySelectorAll('[data-region-selection]').forEach(region => {
      region.setAttribute('aria-keyshortcuts', selectionShortcutKeys());
    });
  });
}

export function updateRegionSelection(name) {
  const canSynchronize = timelineSelections.has(name) && Object.keys(tracks).length > 1;
  document.querySelectorAll('[data-selection-sync]').forEach(button => { button.disabled = !canSynchronize; });
  document.querySelectorAll('[data-selection-silence]').forEach(button => {
    button.disabled = !timelineSelections.has(button.dataset.selectionSilence)
      || !timelineBaseBuffers.has(button.dataset.selectionSilence);
  });
  const region = document.querySelector(`[data-region-selection="${name}"]`);
  if (!region) return;
  const buffer = tracks[name];
  const selection = timelineSelections.get(name);
  if (!buffer || !selection) {
    region.hidden = true;
    region.removeAttribute('aria-label');
    region.removeAttribute('aria-keyshortcuts');
    const timeControls = document.querySelector(`[data-selection-time-controls="${name}"]`);
    if (timeControls) timeControls.hidden = true;
    document.querySelectorAll(`[data-region-trim="${name}"]`).forEach(button => { button.disabled = true; });
    document.querySelectorAll(`[data-region-ripple-delete="${name}"]`).forEach(button => { button.disabled = true; });
    return;
  }
  const { startRatio, endRatio } = timelineSelectionBounds(selection, buffer.duration);
  const left = `${startRatio * 100}%`;
  const width = `${Math.max(0, (endRatio - startRatio) * 100)}%`;
  region.style.left = left;
  region.style.width = width;
  region.hidden = false;
  region.setAttribute('aria-keyshortcuts', selectionShortcutKeys());
  const startLabel = formatTimelineTick(selection.startSeconds, 0.000001);
  const endLabel = formatTimelineTick(selection.endSeconds, 0.000001);
  const durationSeconds = selection.endSeconds - selection.startSeconds;
  const durationLabel = durationSeconds.toFixed(6);
  region.setAttribute('aria-label', t('timeline.regionSelectionExactBounds', {
    start: startLabel,
    end: endLabel,
    duration: durationLabel,
  }));
  const label = region.querySelector('[data-region-selection-label]');
  if (label) label.textContent = `${startLabel} — ${endLabel}`;
  const startHandle = region.querySelector('[data-region-selection-handle="start"]');
  const endHandle = region.querySelector('[data-region-selection-handle="end"]');
  const timeControls = document.querySelector(`[data-selection-time-controls="${name}"]`);
  const startInput = timeControls?.querySelector('[data-selection-time-boundary="start"]');
  const endInput = timeControls?.querySelector('[data-selection-time-boundary="end"]');
  const durationOutput = timeControls?.querySelector('[data-selection-duration]');
  if (timeControls) timeControls.hidden = false;
  document.querySelectorAll(`[data-region-trim="${name}"]`).forEach(button => { button.disabled = false; });
  document.querySelectorAll(`[data-region-ripple-delete="${name}"]`).forEach(button => { button.disabled = false; });
  if (startInput) {
    startInput.max = String(Math.max(0, selection.endSeconds - 1 / buffer.sampleRate));
    if (document.activeElement !== startInput) startInput.value = selection.startSeconds.toFixed(6);
  }
  if (endInput) {
    endInput.min = String(Math.min(buffer.duration, selection.startSeconds + 1 / buffer.sampleRate));
    endInput.max = String(buffer.duration);
    if (document.activeElement !== endInput) endInput.value = selection.endSeconds.toFixed(6);
  }
  if (durationOutput) durationOutput.textContent = `${durationLabel} s`;
  if (startHandle) {
    startHandle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End');
    startHandle.setAttribute('aria-valuemax', String(Math.max(0, selection.endSeconds - 1 / buffer.sampleRate)));
    startHandle.setAttribute('aria-valuenow', String(selection.startSeconds));
    startHandle.setAttribute('aria-valuetext', startLabel);
  }
  if (endHandle) {
    endHandle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End');
    endHandle.setAttribute('aria-valuemin', String(Math.min(buffer.duration, selection.startSeconds + 1 / buffer.sampleRate)));
    endHandle.setAttribute('aria-valuemax', String(buffer.duration));
    endHandle.setAttribute('aria-valuenow', String(selection.endSeconds));
    endHandle.setAttribute('aria-valuetext', endLabel);
  }
}
