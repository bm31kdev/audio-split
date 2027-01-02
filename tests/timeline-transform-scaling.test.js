import './_setup-mock.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tracks } from '../app/static/js/audio-engine.js';
import {
  scaleTimelineMarkers,
  addNamedMarker,
  addLoopMarker,
  getNamedMarkers,
  getLoopMarkers,
  timelineNamedMarkers,
  timelineLoopMarkers,
} from '../app/static/js/audio/timeline-markers.js';
import {
  scaleTimelineSelection,
  setTimelineSelection,
  getTimelineSelection,
  clearTimelineSelection,
} from '../app/static/js/audio/timeline-edits.js';
import { timelineSelections } from '../app/static/js/audio/timeline-state.js';

// État global partagé par les modules de timeline : nettoyé entre chaque test.
function clearAll() {
  for (const name of Object.keys(tracks)) delete tracks[name];
  timelineSelections.clear();
  timelineNamedMarkers.clear();
  timelineLoopMarkers.clear();
}

function mockBuffer(name, duration, sampleRate = 44100) {
  tracks[name] = { duration, sampleRate };
}

test('scaleTimelineMarkers rejects invalid scale or missing track', () => {
  clearAll();
  assert.throws(() => scaleTimelineMarkers('t', 0), RangeError);
  assert.throws(() => scaleTimelineMarkers('t', -1), RangeError);
  assert.throws(() => scaleTimelineMarkers('t', NaN), RangeError);
  assert.strictEqual(scaleTimelineMarkers('inconnu', 0.5), false);
});

test('scaleTimelineMarkers scales named markers proportionally', () => {
  clearAll();
  mockBuffer('t', 100);
  addNamedMarker('t', 25, 'M1');
  addNamedMarker('t', 75, 'M2');
  // scale 0.5 : durée 100 -> 50.
  assert.ok(scaleTimelineMarkers('t', 0.5));
  const marks = getNamedMarkers('t');
  assert.strictEqual(marks.length, 2);
  const byId = Object.fromEntries(marks.map(m => [m.id, m]));
  assert.strictEqual(byId['marker-1'].timeSeconds, 12.5);
  assert.strictEqual(byId['marker-2'].timeSeconds, 37.5);
});

test('scaleTimelineMarkers clamps named markers to [0, newDuration]', () => {
  clearAll();
  mockBuffer('t', 100);
  addNamedMarker('t', 80, 'M');
  // scale arbitraire > 1 : 80 * 2 = 160, clampé à newDuration (100).
  assert.ok(scaleTimelineMarkers('t', 2));
  assert.strictEqual(getNamedMarkers('t')[0].timeSeconds, 100);

  clearAll();
  mockBuffer('t', 100);
  addNamedMarker('t', 5, 'M');
  // scale très petit : 5 * 0.0001 = 0.0005, reste proche de 0 (clamp à 0 ne s'applique qu'en dessous de 0).
  assert.ok(scaleTimelineMarkers('t', 0.0001));
  assert.ok(getNamedMarkers('t')[0].timeSeconds < 0.001);
});

test('scaleTimelineMarkers scales loops and preserves start < end', () => {
  clearAll();
  mockBuffer('t', 100);
  addLoopMarker('t', 10, 30, 'L');
  assert.ok(scaleTimelineMarkers('t', 0.5));
  const loops = getLoopMarkers('t');
  assert.strictEqual(loops.length, 1);
  assert.strictEqual(loops[0].startSeconds, 5);
  assert.strictEqual(loops[0].endSeconds, 15);
  assert.ok(loops[0].startSeconds < loops[0].endSeconds);
});

test('scaleTimelineMarkers clamps loops to [0, newDuration]', () => {
  clearAll();
  mockBuffer('t', 100);
  addLoopMarker('t', 40, 60, 'L');
  // scale 2 : [80, 120] clampé à [80, 100], largeur 20 > sample, conservé.
  assert.ok(scaleTimelineMarkers('t', 2));
  const loops = getLoopMarkers('t');
  assert.strictEqual(loops.length, 1);
  assert.strictEqual(loops[0].startSeconds, 80);
  assert.strictEqual(loops[0].endSeconds, 100);
  assert.ok(loops[0].startSeconds < loops[0].endSeconds);
});

test('scaleTimelineMarkers adjusts a loop that would overlap after scaling', () => {
  clearAll();
  mockBuffer('t', 100, 44100);
  addLoopMarker('t', 90, 100, 'L');
  // scale 1.1 : [99, 110] clampé à [99, 100], largeur 10 > sample, conservé.
  assert.ok(scaleTimelineMarkers('t', 1.1));
  const loops = getLoopMarkers('t');
  assert.strictEqual(loops.length, 1);
  assert.ok(Math.abs(loops[0].startSeconds - 99) < 0.001);
  assert.strictEqual(loops[0].endSeconds, 100);
  assert.ok(loops[0].startSeconds < loops[0].endSeconds);
});

test('scaleTimelineSelection scales the active selection proportionally', () => {
  clearAll();
  mockBuffer('t', 100);
  setTimelineSelection('t', 20, 40);
  assert.ok(scaleTimelineSelection('t', 0.5));
  const sel = getTimelineSelection('t');
  assert.ok(sel);
  assert.strictEqual(sel.startSeconds, 10);
  assert.strictEqual(sel.endSeconds, 20);
});

test('scaleTimelineSelection clamps to [0, newDuration]', () => {
  clearAll();
  mockBuffer('t', 100);
  setTimelineSelection('t', 80, 100);
  // scale 1.1 : [88, 110] clampé à [88, 100].
  assert.ok(scaleTimelineSelection('t', 1.1));
  const sel = getTimelineSelection('t');
  assert.ok(sel);
  assert.strictEqual(sel.startSeconds, 88);
  assert.strictEqual(sel.endSeconds, 100);
});

test('scaleTimelineSelection removes selection that becomes too short', () => {
  clearAll();
  mockBuffer('t', 100, 44100);
  setTimelineSelection('t', 99, 100);
  // scale 2 : [198, 200] clampé à [100, 100], largeur 0 < sample -> retirée.
  assert.ok(scaleTimelineSelection('t', 2));
  assert.strictEqual(getTimelineSelection('t'), null);
});

test('scaleTimelineSelection returns false when no track or no selection', () => {
  clearAll();
  mockBuffer('t', 100);
  assert.strictEqual(scaleTimelineSelection('t', 0.5), false);
  assert.strictEqual(scaleTimelineSelection('inconnu', 0.5), false);
});

test('scaleTimelineSelection rejects invalid scale', () => {
  clearAll();
  mockBuffer('t', 100);
  setTimelineSelection('t', 20, 40);
  assert.throws(() => scaleTimelineSelection('t', 0), RangeError);
  assert.throws(() => scaleTimelineSelection('t', -1), RangeError);
});
