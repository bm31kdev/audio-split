import './_setup-mock.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tracks, playheadOffset } from '../app/static/js/audio-engine.js';
import { timelineSelections } from '../app/static/js/audio/timeline-state.js';
import {
  setTimelineSelection,
  seekToSelectionStart,
  seekToSelectionEnd,
} from '../app/static/js/audio/timeline-edits.js';
import { getShortcutBindings } from '../app/static/js/keyboard-shortcuts.js';

// Nettoie l'état global partagé entre les tests.
function clearAll() {
  for (const name of Object.keys(tracks)) delete tracks[name];
  timelineSelections.clear();
}

test('seekToSelectionStart returns false when no track or no selection', () => {
  clearAll();
  tracks['vocals'] = { duration: 100 };
  assert.strictEqual(seekToSelectionStart('vocals'), false);
  assert.strictEqual(seekToSelectionStart('inconnu'), false);
});

test('seekToSelectionEnd returns false when no track or no selection', () => {
  clearAll();
  tracks['vocals'] = { duration: 100 };
  assert.strictEqual(seekToSelectionEnd('vocals'), false);
  assert.strictEqual(seekToSelectionEnd('inconnu'), false);
});

test('seekToSelectionStart jumps to the start of an active selection', () => {
  clearAll();
  tracks['vocals'] = { duration: 100 };
  setTimelineSelection('vocals', 10, 50);
  assert.strictEqual(seekToSelectionStart('vocals'), true);
  assert.strictEqual(playheadOffset, 10);
});

test('seekToSelectionEnd jumps to the end of an active selection', () => {
  clearAll();
  tracks['vocals'] = { duration: 100 };
  setTimelineSelection('vocals', 10, 50);
  assert.strictEqual(seekToSelectionEnd('vocals'), true);
  assert.strictEqual(playheadOffset, 50);
});

test('seekToSelectionStart clamps within track bounds', () => {
  clearAll();
  tracks['vocals'] = { duration: 100 };
  setTimelineSelection('vocals', 90, 100);
  assert.strictEqual(seekToSelectionEnd('vocals'), true);
  // 100 est clampé à 100 - 0.02 = 99.98 par seekMix.
  assert.ok(playheadOffset >= 99 && playheadOffset <= 100);
});

test('Home/End shortcuts are bound to goToStart/goToEnd', () => {
  clearAll();
  const bindings = getShortcutBindings();
  assert.strictEqual(bindings.goToStart, 'Home');
  assert.strictEqual(bindings.goToEnd, 'End');
});
