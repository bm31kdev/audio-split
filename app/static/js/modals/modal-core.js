import { getLanguage, onLanguageChange, setLanguage, t } from '../i18n.js';
import { effectCatalog, effectIsAvailable } from '../effects/catalog.js';
import { AUTOMATION_CURVE_PRESETS, generateCurveTemplatePoints } from '../pan-curves.js';
import { assignShortcut, formatShortcut, getShortcutBindings, getShortcutVolumeTargets, resetShortcuts, setShortcutVolumeTarget, shortcutFromEvent } from '../keyboard-shortcuts.js';

// Modal markup is stored as HTML components. Settings is mounted as a routed page.

// Modal fragments share the module cache version so page updates also refresh them.
const componentPath = (name) => {
  const url = new URL(`../../components/${name}`, import.meta.url);
  url.search = new URL(import.meta.url).search;
  return url;
};

/** Load a static HTML component and fail early if a resource is missing. */
export async function loadComponent(name) {
  const response = await fetch(componentPath(name), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Unable to load ${name}.`);
  return response.text();
}

/** Mount modal fragments and the separately routed Settings page. */
export async function mountModalComponents(root) {
  const [fxModal, languageModal, libraryModal, interactionModal, keyModal, panCurvesModal, automationEffectModal, musicAnalysisModal, shortcutsModal, spatialModal, refineModal, smoothTracksModal, curveResetModal, settingsPage] = await Promise.all([
    loadComponent('fx-modal.html'),
    loadComponent('language-modal.html'),
    loadComponent('library-modal.html'),
    loadComponent('interaction-modal.html'),
    loadComponent('key-modal.html'),
    loadComponent('pan-curves-modal.html'),
    loadComponent('automation-effect-modal.html'),
    loadComponent('music-analysis-modal.html'),
    loadComponent('shortcuts-modal.html'),
    loadComponent('spatial-modal.html'),
    loadComponent('refine-modal.html'),
    loadComponent('smooth-tracks-modal.html'),
    loadComponent('curve-reset-modal.html'),
    loadComponent('settings-page.html'),
  ]);
  document.querySelector('#settingsPageContent').innerHTML = settingsPage;
  root.innerHTML = `${fxModal}${languageModal}${libraryModal}${interactionModal}${keyModal}${panCurvesModal}${automationEffectModal}${musicAnalysisModal}${shortcutsModal}${spatialModal}${refineModal}${smoothTracksModal}${curveResetModal}`;
}

/**
 * Reusable modal animation helper. It keeps the dialog visible during its
 * closing transition instead of immediately removing it from the page.
 */
export function createAnimatedModal(modal, closeSelector, returnFocus, beforeClose = () => true) {
  let closeTimer;
  let focusReturnTarget = returnFocus;

  const close = () => {
    if (modal.getAttribute('aria-hidden') === 'true' || !beforeClose()) return;
    modal.classList.remove('is-open');
    closeTimer = setTimeout(() => {
      try {
        if (modal.contains(document.activeElement)) {
          if (focusReturnTarget && focusReturnTarget.isConnected && !modal.contains(focusReturnTarget)) {
            focusReturnTarget.focus();
          } else {
            document.activeElement.blur();
          }
        } else if (document.activeElement === document.body && focusReturnTarget?.isConnected) {
          focusReturnTarget.focus();
        }
      } catch {
        // Un élément cible de retour de focus a été retiré du DOM : on ignore
        // l'erreur et on laisse le focus où il se trouve.
      }
      modal.setAttribute('aria-hidden', 'true');
    }, 240);
  };

  const show = ({ focusFrom } = {}) => {
    focusReturnTarget = focusFrom || returnFocus || document.activeElement;
    clearTimeout(closeTimer);
    modal.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => modal.classList.add('is-open'));
    const closeButton = modal.querySelector(closeSelector);
    if (closeButton?.isConnected) {
      try { closeButton.focus(); } catch {}
    }
  };

  modal.querySelectorAll('[data-modal-close]').forEach(button => { button.onclick = close; });
  bindModalFocusTrap(modal);
  return { close, show };
}

function bindModalFocusTrap(modal) {
  modal.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const focusable = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')]
      .filter(element => element.getClientRects().length > 0);
    if (!focusable.length) { event.preventDefault(); return; }
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
      event.preventDefault(); first.focus();
    }
  });
}

/** Open the tempo and key controls in a focused, keyboard-accessible modal. */
export function createTransformModal(trigger) {
  const modal = document.querySelector('#transformModal');
  const animated = createAnimatedModal(modal, '.transform-close', trigger);
  trigger.onclick = animated.show;
  return { close: animated.close };
}

export function bindModalAccessibility(modal) { bindModalFocusTrap(modal); }

/** Create a reusable, localized replacement for native confirm and prompt dialogs. */
export function createInteractionModal() {
  const modal = document.querySelector('#interactionModal');
  const animated = createAnimatedModal(modal, '.interaction-close');
  const title = modal.querySelector('#interactionTitle');
  const description = modal.querySelector('#interactionDescription');
  const message = modal.querySelector('#interactionMessage');
  const inputGroup = modal.querySelector('#interactionInputGroup');
  const inputLabel = modal.querySelector('#interactionInputLabel');
  const input = modal.querySelector('#interactionInput');
  const exactHint = modal.querySelector('#interactionExactHint');
  const cancelButton = modal.querySelector('#interactionCancel');
  const acceptButton = modal.querySelector('#interactionAccept');
  let pendingResolve = null;
  let mode = 'confirm';
  let expectedValue = null;

  const finish = (value) => {
    if (!pendingResolve) return;
    const resolve = pendingResolve;
    pendingResolve = null;
    animated.close();
    resolve(value);
  };
  const updateInputState = () => {
    const value = input.value.trim();
    const exactMatch = expectedValue === null || value === expectedValue;
    acceptButton.disabled = mode === 'prompt' && (!value || !exactMatch);
    exactHint.classList.toggle('hidden', expectedValue === null || exactMatch);
  };

  const show = (options = {}) => new Promise(resolve => {
    if (pendingResolve) finish(mode === 'confirm' ? false : null);
    pendingResolve = resolve;
    mode = options.mode || 'confirm';
    expectedValue = typeof options.expectedValue === 'string' ? options.expectedValue : null;
    title.textContent = options.title || (getLanguage() === 'en' ? 'Confirm action' : 'Confirmer l’action');
    description.textContent = options.description || '';
    message.textContent = options.message || '';
    message.classList.toggle('hidden', !options.message);
    message.classList.toggle('has-preserved-lines', Boolean(options.preserveLines));
    inputGroup.classList.toggle('hidden', mode !== 'prompt');
    inputLabel.textContent = options.inputLabel || '';
    input.value = options.value || '';
    input.placeholder = options.placeholder || '';
    input.maxLength = Number(options.maxLength) || 120;
    exactHint.textContent = options.exactHint || t('interaction.exactHint');
    exactHint.classList.toggle('hidden', expectedValue === null);
    cancelButton.textContent = options.cancelLabel || t('interaction.cancel');
    cancelButton.classList.toggle('hidden', mode === 'alert');
    acceptButton.textContent = options.acceptLabel || (mode === 'alert' ? t('interaction.close') : t('interaction.confirm'));
    acceptButton.dataset.buttonVariant = options.danger ? 'danger' : 'primary';
    expectedValue = typeof options.expectedValue === 'string' ? options.expectedValue : null;
    acceptButton.onclick = () => finish(mode === 'prompt' ? input.value.trim() : true);
    cancelButton.onclick = () => finish(mode === 'confirm' ? false : null);
    updateInputState();
    input.oninput = updateInputState;
    animated.show();
    if (mode === 'prompt') requestAnimationFrame(() => { input.focus(); input.select(); });
  });

  modal.querySelectorAll('[data-interaction-cancel], .interaction-close').forEach(button => {
    button.onclick = () => finish(mode === 'confirm' ? false : null);
  });
  modal.addEventListener('keydown', event => {
    if (event.key === 'Escape' && pendingResolve) {
      event.preventDefault();
      finish(mode === 'confirm' ? false : null);
    } else if (event.key === 'Enter' && mode === 'prompt' && !acceptButton.disabled && document.activeElement === input) {
      event.preventDefault();
      finish(input.value.trim());
    }
  });

  return {
    confirm: options => show({ ...options, mode: 'confirm' }).then(value => value === true),
    prompt: options => show({ ...options, mode: 'prompt' }).then(value => typeof value === 'string' ? value : null),
    alert: options => show({ ...options, mode: 'alert' }).then(() => undefined),
    close: () => finish(mode === 'confirm' ? false : null),
  };
}

/** Edit a track's saved volume/effect points at the shared transport playhead. */
