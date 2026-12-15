import { getLanguage, onLanguageChange, setLanguage, t } from '../i18n.js';
import { effectCatalog, effectIsAvailable } from '../effects/catalog.js';
import { AUTOMATION_CURVE_PRESETS, generateCurveTemplatePoints } from '../pan-curves.js';
import { assignShortcut, formatShortcut, getShortcutBindings, getShortcutVolumeTargets, resetShortcuts, setShortcutVolumeTarget, shortcutFromEvent } from '../keyboard-shortcuts.js';

import { createAnimatedModal } from './modal-core.js';

export function createMusicAnalysisModal({ validate = () => true } = {}) {
  const modal = document.querySelector('#musicAnalysisModal');
  const animated = createAnimatedModal(modal, '.music-analysis-close');
  const acceptButton = modal.querySelector('#acceptAnalysisButton');
  let resolveReview = null;

  const finish = accepted => {
    if (!resolveReview) return;
    const resolve = resolveReview;
    resolveReview = null;
    animated.close();
    resolve(accepted);
  };
  acceptButton.onclick = () => {
    if (validate() !== false) finish(true);
  };
  modal.addEventListener('click', event => {
    if (event.target.closest('[data-modal-close]')) finish(false);
  });

  const open = () => new Promise(resolve => {
    if (resolveReview) finish(false);
    resolveReview = resolve;
    animated.show();
  });
  return { open, close: () => finish(false) };
}

/** Create the compact language picker controlled by the globe button. */
export function createLanguageModal(trigger) {
  const modal = document.querySelector('#languageModal');
  const animated = createAnimatedModal(modal, '.language-close', trigger);
  const refresh = () => modal.querySelectorAll('[data-language-choice]').forEach((button) => {
    button.classList.toggle('active', button.dataset.languageChoice === getLanguage());
  });
  trigger.onclick = () => { refresh(); animated.show(); };
  modal.querySelectorAll('[data-language-choice]').forEach((button) => {
    button.onclick = () => { setLanguage(button.dataset.languageChoice); refresh(); animated.close(); };
  });
  return { close: animated.close };
}

/** Show the keyboard shortcut reference from the application header. */
export function createShortcutsModal(trigger) {
  const modal = document.querySelector('#shortcutsModal');
  const animated = createAnimatedModal(modal, '.shortcuts-close', trigger);
  const feedback = modal.querySelector('[data-shortcuts-feedback]');
  let listeningAction = null;
  const renderVolumeTargets = () => {
    const targets = getShortcutVolumeTargets();
    modal.querySelectorAll('[data-shortcut-volume-target]').forEach(input => {
      const action = input.dataset.shortcutVolumeTarget;
      const value = targets[action];
      input.value = value;
      modal.querySelector(`[data-shortcut-volume-output="${action}"]`).textContent = `${value}%`;
    });
  };
  const renderBindings = () => {
    const language = getLanguage();
    const bindings = getShortcutBindings();
    modal.querySelectorAll('[data-shortcut-bind]').forEach(button => {
      const action = button.dataset.shortcutBind;
      const label = formatShortcut(bindings[action], language);
      button.querySelector('[data-shortcut-value]').textContent = label;
      button.classList.toggle('is-listening', action === listeningAction);
      button.querySelector('span').textContent = action === listeningAction ? t('shortcuts.listening') : t('shortcuts.change');
      button.setAttribute('aria-label', `${t('shortcuts.change')}: ${label}`);
    });
  };
  modal.querySelectorAll('[data-shortcut-bind]').forEach(button => {
    button.onclick = () => {
      listeningAction = button.dataset.shortcutBind;
      feedback.textContent = t('shortcuts.listeningHint');
      renderBindings();
    };
  });
  modal.querySelectorAll('[data-shortcut-volume-target]').forEach(input => {
    input.addEventListener('input', () => {
      setShortcutVolumeTarget(input.dataset.shortcutVolumeTarget, Number(input.value));
      renderVolumeTargets();
    });
  });
  modal.addEventListener('keydown', event => {
    if (!listeningAction) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'Escape') {
      listeningAction = null;
      feedback.textContent = t('shortcuts.cancelled');
      renderBindings();
      return;
    }
    const binding = shortcutFromEvent(event);
    if (!binding || event.repeat) return;
    const result = assignShortcut(listeningAction, binding);
    if (!result.ok) {
      feedback.textContent = result.reason === 'duplicate' ? t('shortcuts.duplicate') : t('shortcuts.invalidKey');
      return;
    }
    listeningAction = null;
    feedback.textContent = t('shortcuts.saved');
    renderBindings();
  }, true);
  modal.querySelector('[data-shortcuts-reset]').onclick = () => {
    listeningAction = null;
    resetShortcuts();
    feedback.textContent = t('shortcuts.resetDone');
    renderBindings();
    renderVolumeTargets();
  };
  onLanguageChange(renderBindings);
  renderBindings();
  renderVolumeTargets();
  trigger.onclick = animated.show;
  return { close: animated.close };
}

/** Open the complete 1.6.0 notes from Settings. */
export function createReleaseDetailsModal(trigger) {
  const modal = document.querySelector('#releaseDetailsModal');
  const animated = createAnimatedModal(modal, '.release-details-close', trigger);
  trigger.onclick = animated.show;
  return { open: animated.show, close: animated.close };
}
