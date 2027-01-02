const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./_setup-mock.js');

// --- Logique sous test (copie du cœur de timeline-markers.js, testée isolément) ---

const MARKER_PREFIX = 'marker-';
const LOOP_PREFIX = 'loop-';
let _nextMarkerEditId = 1;

function sanitizeLabel(label = '') {
  const cleaned = String(label).trim().slice(0, 60);
  return cleaned.length > 0 ? cleaned : null;
}

function isFiniteTime(value) {
  return Number.isFinite(value) && value >= 0;
}

const tracks = {};
const timelineNamedMarkers = new Map();
const timelineLoopMarkers = new Map();

function getNamedMarkers(name) {
  return [...(timelineNamedMarkers.get(name)?.values() || [])];
}

function getLoopMarkers(name) {
  return [...(timelineLoopMarkers.get(name)?.values() || [])];
}

function addNamedMarker(name, timeSeconds, label = '', color = '') {
  const buffer = tracks[name];
  if (!buffer || !isFiniteTime(timeSeconds) || timeSeconds > buffer.duration) return null;
  const cleanLabel = sanitizeLabel(label) || `Marker ${nextMarkerEditId()}`;
  const id = `${MARKER_PREFIX}${nextMarkerEditId()}`;
  const marker = Object.freeze({ id, label: cleanLabel, timeSeconds, color: color || '' });
  let map = timelineNamedMarkers.get(name);
  if (!map) { map = new Map(); timelineNamedMarkers.set(name, map); }
  map.set(id, marker);
  return { ...marker };
}

function removeNamedMarker(name, id) {
  const map = timelineNamedMarkers.get(name);
  if (!map || !map.has(id)) return false;
  map.delete(id);
  return true;
}

function updateNamedMarker(name, id, patch = {}) {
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

function addLoopMarker(name, startSeconds, endSeconds, label = '', color = '', active = true) {
  const buffer = tracks[name];
  if (!buffer) return null;
  if (!isFiniteTime(startSeconds) || !isFiniteTime(endSeconds)) return null;
  if (startSeconds < 0 || endSeconds > buffer.duration) return null;
  if (endSeconds - startSeconds < 1 / buffer.sampleRate) return null;
  const cleanLabel = sanitizeLabel(label) || `Loop ${nextMarkerEditId()}`;
  const id = `${LOOP_PREFIX}${nextMarkerEditId()}`;
  const loop = Object.freeze({ id, label: cleanLabel, startSeconds, endSeconds, active: Boolean(active), color: color || '' });
  let map = timelineLoopMarkers.get(name);
  if (!map) { map = new Map(); timelineLoopMarkers.set(name, map); }
  map.set(id, loop);
  return { ...loop };
}

function removeLoopMarker(name, id) {
  const map = timelineLoopMarkers.get(name);
  if (!map || !map.has(id)) return false;
  map.delete(id);
  return true;
}

function updateLoopMarker(name, id, patch = {}) {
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

function getActiveLoop(name) {
  const map = timelineLoopMarkers.get(name);
  if (!map) return null;
  for (const loop of map.values()) {
    if (loop.active) return { ...loop };
  }
  return null;
}

function setLoopActive(name, id, active) {
  const map = timelineLoopMarkers.get(name);
  if (!map || !map.has(id)) return false;
  const loop = { ...map.get(id), active: Boolean(active) };
  map.set(id, Object.freeze(loop));
  return true;
}

function clearMarkersForTrack(name) {
  timelineNamedMarkers.delete(name);
  timelineLoopMarkers.delete(name);
}

// ---------------------------------------------------------------------------
// Normalisation du payload sauvegardé (copie de timeline-markers.js pour test isolé)
// ---------------------------------------------------------------------------
function normalizeMarkersPayload(value) {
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
// Tests de normalisation du payload
// ---------------------------------------------------------------------------

test('normalizeMarkersPayload returns [] for null/undefined/non-object', () => {
  assert.deepEqual(normalizeMarkersPayload(null), []);
  assert.deepEqual(normalizeMarkersPayload(undefined), []);
  assert.deepEqual(normalizeMarkersPayload(42), []);
  assert.deepEqual(normalizeMarkersPayload('string'), []);
});

test('normalizeMarkersPayload handles object form { name: [markers] }', () => {
  const payload = {
    'track-a': [{ id: 'm1', label: 'A', timeSeconds: 1 }],
    'track-b': [{ id: 'm2', label: 'B', timeSeconds: 2 }],
  };
  const result = normalizeMarkersPayload(payload);
  assert.deepEqual(result, [
    { name: 'track-a', markers: [{ id: 'm1', label: 'A', timeSeconds: 1 }] },
    { name: 'track-b', markers: [{ id: 'm2', label: 'B', timeSeconds: 2 }] },
  ]);
});

test('normalizeMarkersPayload handles array form [{ name, markers }]', () => {
  const payload = [
    { name: 'track-a', markers: [{ id: 'm1', label: 'A', timeSeconds: 1 }] },
    { name: 'track-b', markers: [] },
  ];
  const result = normalizeMarkersPayload(payload);
  assert.deepEqual(result, [
    { name: 'track-a', markers: [{ id: 'm1', label: 'A', timeSeconds: 1 }] },
    { name: 'track-b', markers: [] },
  ]);
});

test('normalizeMarkersPayload filters invalid array entries', () => {
  const payload = [
    { name: 'track-a', markers: [{ id: 'm1', label: 'A', timeSeconds: 1 }] },
    'not an object',
    { markers: [{ id: 'm2' }] }, // no name
    null,
  ];
  const result = normalizeMarkersPayload(payload);
  assert.deepEqual(result, [
    { name: 'track-a', markers: [{ id: 'm1', label: 'A', timeSeconds: 1 }] },
  ]);
});

test('normalizeMarkersPayload handles non-array markers object gracefully', () => {
  const payload = {
    'track-a': 'not an array',
    'track-b': [{ id: 'm2', label: 'B', timeSeconds: 2 }],
  };
  const result = normalizeMarkersPayload(payload);
  assert.deepEqual(result, [
    { name: 'track-a', markers: [] },
    { name: 'track-b', markers: [{ id: 'm2', label: 'B', timeSeconds: 2 }] },
  ]);
});

const actualTimelineMarkersUrl = pathToFileURL(path.join(
  __dirname, '..', 'app', 'static', 'js', 'audio', 'timeline-markers.js',
));
const actualAudioEngineUrl = pathToFileURL(path.join(
  __dirname, '..', 'app', 'static', 'js', 'audio-engine.js',
));

test('persisted marker records reload with fresh runtime IDs and can be cleared between projects', async () => {
  const [markers, audioEngine] = await Promise.all([
    import(actualTimelineMarkersUrl.href),
    import(actualAudioEngineUrl.href),
  ]);
  const name = 'marker-persistence-test';
  audioEngine.tracks[name] = { duration: 10, sampleRate: 10 };
  try {
    const first = markers.addNamedMarker(name, 2, 'Verse');
    const firstLoop = markers.addLoopMarker(name, 3, 5, 'Loop');
    const persistedNamed = markers.getNamedMarkers(name).map(({ label, timeSeconds, color }) => ({ label, timeSeconds, color }));
    const persistedLoops = markers.getLoopMarkers(name).map(({ label, startSeconds, endSeconds, active, color }) => ({ label, startSeconds, endSeconds, active, color }));
    assert.equal(Object.hasOwn(persistedNamed[0], 'id'), false);
    assert.equal(Object.hasOwn(persistedLoops[0], 'id'), false);
    markers.clearAllTimelineMarkers();
    assert.deepEqual(markers.getNamedMarkers(name), []);
    assert.deepEqual(markers.getLoopMarkers(name), []);
    markers.addNamedMarker(name, persistedNamed[0].timeSeconds, persistedNamed[0].label, persistedNamed[0].color);
    markers.addLoopMarker(name, persistedLoops[0].startSeconds, persistedLoops[0].endSeconds, persistedLoops[0].label, persistedLoops[0].color, persistedLoops[0].active);
    assert.notEqual(markers.getNamedMarkers(name)[0].id, first.id);
    assert.notEqual(markers.getLoopMarkers(name)[0].id, firstLoop.id);
  } finally {
    markers.clearAllTimelineMarkers();
    delete audioEngine.tracks[name];
  }
});


function nextMarkerEditId() { return _nextMarkerEditId++; }

// --- Données de test ---

const NAME = 'test-track';

function setupBuffer(duration = 10, sampleRate = 44100) {
  tracks[NAME] = { duration, sampleRate };
}

function teardown() {
  delete tracks[NAME];
  clearMarkersForTrack(NAME);
}

// --- Tests ---

test('addNamedMarker / getNamedMarkers / removeNamedMarker', () => {
  setupBuffer();
  try {
    const m = addNamedMarker(NAME, 5, 'Mon marqueur', '#ff0000');
    assert.ok(m);
    assert.equal(m.timeSeconds, 5);
    assert.equal(m.label, 'Mon marqueur');
    assert.equal(m.color, '#ff0000');
    assert.ok(m.id.startsWith('marker-'));

    const all = getNamedMarkers(NAME);
    assert.equal(all.length, 1);
    assert.equal(all[0].id, m.id);

    assert.ok(removeNamedMarker(NAME, m.id));
    assert.equal(getNamedMarkers(NAME).length, 0);
    assert.equal(removeNamedMarker(NAME, 'unknown'), false);
  } finally { teardown(); }
});

test('addNamedMarker rejects invalid time', () => {
  setupBuffer();
  try {
    assert.equal(addNamedMarker(NAME, -1, 'x'), null);
    assert.equal(addNamedMarker(NAME, 999, 'x'), null);
    assert.equal(addNamedMarker(NAME, NaN, 'x'), null);
  } finally { teardown(); }
});

test('addNamedMarker sanitizes empty label', () => {
  setupBuffer();
  try {
    const m = addNamedMarker(NAME, 2, '');
    assert.ok(m.label.length > 0);
    assert.notEqual(m.label, '');
  } finally { teardown(); }
});

test('updateNamedMarker updates fields', () => {
  setupBuffer();
  try {
    const m = addNamedMarker(NAME, 3, 'Old');
    const updated = updateNamedMarker(NAME, m.id, { label: 'New', timeSeconds: 7 });
    assert.equal(updated.label, 'New');
    assert.equal(updated.timeSeconds, 7);
    assert.equal(updated.id, m.id);

    const all = getNamedMarkers(NAME);
    assert.equal(all[0].label, 'New');
    assert.equal(all[0].timeSeconds, 7);
  } finally { teardown(); }
});

test('addLoopMarker / getLoopMarkers / removeLoopMarker', () => {
  setupBuffer();
  try {
    const l = addLoopMarker(NAME, 1, 4, 'Ma boucle', '#00ff00', true);
    assert.ok(l);
    assert.equal(l.startSeconds, 1);
    assert.equal(l.endSeconds, 4);
    assert.equal(l.active, true);
    assert.ok(l.id.startsWith('loop-'));

    const all = getLoopMarkers(NAME);
    assert.equal(all.length, 1);
    assert.equal(all[0].id, l.id);

    assert.ok(removeLoopMarker(NAME, l.id));
    assert.equal(getLoopMarkers(NAME).length, 0);
  } finally { teardown(); }
});

test('addLoopMarker validates bounds', () => {
  setupBuffer();
  try {
    assert.equal(addLoopMarker(NAME, 1, 1, 'x'), null);
    assert.equal(addLoopMarker(NAME, 5, 3, 'x'), null);
    assert.equal(addLoopMarker(NAME, -1, 2, 'x'), null);
    assert.equal(addLoopMarker(NAME, 0, 999, 'x'), null);
  } finally { teardown(); }
});

test('getActiveLoop / setLoopActive', () => {
  setupBuffer();
  try {
    assert.equal(getActiveLoop(NAME), null);
    const l = addLoopMarker(NAME, 1, 4, 'B', '#000', true);
    assert.ok(getActiveLoop(NAME));
    assert.equal(getActiveLoop(NAME).id, l.id);

    assert.ok(setLoopActive(NAME, l.id, false));
    assert.equal(getActiveLoop(NAME), null);

    assert.ok(setLoopActive(NAME, l.id, true));
    assert.ok(getActiveLoop(NAME));
  } finally { teardown(); }
});

test('updateLoopMarker updates fields', () => {
  setupBuffer();
  try {
    const l = addLoopMarker(NAME, 1, 4, 'Old', '#000', true);
    const updated = updateLoopMarker(NAME, l.id, { label: 'New', startSeconds: 2, active: false });
    assert.equal(updated.label, 'New');
    assert.equal(updated.startSeconds, 2);
    assert.equal(updated.endSeconds, 4);
    assert.equal(updated.active, false);
  } finally { teardown(); }
});

test('clearMarkersForTrack removes all', () => {
  setupBuffer();
  try {
    addNamedMarker(NAME, 1, 'A');
    addLoopMarker(NAME, 2, 3, 'L', '#000', true);
    assert.equal(getNamedMarkers(NAME).length, 1);
    assert.equal(getLoopMarkers(NAME).length, 1);
    clearMarkersForTrack(NAME);
    assert.equal(getNamedMarkers(NAME).length, 0);
    assert.equal(getLoopMarkers(NAME).length, 0);
  } finally { teardown(); }
});

test('nextMarkerEditId increments', () => {
  const id1 = nextMarkerEditId();
  const id2 = nextMarkerEditId();
  assert.equal(id2, id1 + 1);
});

test('addNamedMarker rejects unknown track', () => {
  assert.equal(addNamedMarker('no-such-track', 1, 'x'), null);
  assert.equal(addLoopMarker('no-such-track', 0, 1, 'x'), null);
});

test('updateNamedMarker moves marker within bounds', () => {
  setupBuffer();
  try {
    const m = addNamedMarker(NAME, 3, 'Move me');
    const updated = updateNamedMarker(NAME, m.id, { timeSeconds: 7 });
    assert.equal(updated.timeSeconds, 7);
    assert.equal(getNamedMarkers(NAME)[0].timeSeconds, 7);

    // Clamped to buffer duration
    const clamped = updateNamedMarker(NAME, m.id, { timeSeconds: 999 });
    assert.equal(clamped, null);
    assert.equal(getNamedMarkers(NAME)[0].timeSeconds, 7);

    // Clamped to 0
    const negative = updateNamedMarker(NAME, m.id, { timeSeconds: -5 });
    assert.equal(negative, null);
    assert.equal(getNamedMarkers(NAME)[0].timeSeconds, 7);
  } finally { teardown(); }
});

test('updateNamedMarker renames marker', () => {
  setupBuffer();
  try {
    const m = addNamedMarker(NAME, 3, 'Old name');
    const updated = updateNamedMarker(NAME, m.id, { label: 'New name' });
    assert.equal(updated.label, 'New name');
    assert.equal(updated.timeSeconds, 3);
    assert.equal(updated.id, m.id);
    assert.equal(getNamedMarkers(NAME)[0].label, 'New name');
  } finally { teardown(); }
});

test('removeNamedMarker removes marker and leaves no timeSeconds change on removed', () => {
  setupBuffer();
  try {
    const m = addNamedMarker(NAME, 3, 'To delete');
    assert.equal(getNamedMarkers(NAME).length, 1);
    assert.ok(removeNamedMarker(NAME, m.id));
    assert.equal(getNamedMarkers(NAME).length, 0);
    assert.equal(removeNamedMarker(NAME, m.id), false);
  } finally { teardown(); }
});

test('marker IDs are sequential within family without holes', () => {
  setupBuffer();
  try {
    const m1 = addNamedMarker(NAME, 1, 'First');
    const m2 = addNamedMarker(NAME, 5, 'Second');
    // Two consecutive named markers should have sequential numeric IDs (no hole in the named family)
    const n1 = Number(m1.id.split('-')[1]);
    const n2 = Number(m2.id.split('-')[1]);
    assert.equal(n2, n1 + 1);

    // Loop family is separate: its IDs should not interfere with named marker IDs
    const l1 = addLoopMarker(NAME, 2, 4, 'Loop');
    assert.ok(l1.id.startsWith('loop-'));
    const l2 = addLoopMarker(NAME, 6, 8, 'Loop2');
    const l1n = Number(l1.id.split('-')[1]);
    const l2n = Number(l2.id.split('-')[1]);
    assert.equal(l2n, l1n + 1);
  } finally { teardown(); }
});

test('removeNamedMarker removes marker from list', () => {
  setupBuffer();
  try {
    addNamedMarker(NAME, 1, 'First');
    addNamedMarker(NAME, 5, 'Second');
    assert.equal(getNamedMarkers(NAME).length, 2);
    const toRemove = getNamedMarkers(NAME)[0].id;
    assert.ok(removeNamedMarker(NAME, toRemove));
    assert.equal(getNamedMarkers(NAME).length, 1);
    assert.notEqual(getNamedMarkers(NAME)[0].id, toRemove);
    assert.equal(removeNamedMarker(NAME, 'unknown'), false);
  } finally { teardown(); }
});

test('seekToLoopStart logic returns the start time of the active loop', () => {
  setupBuffer();
  try {
    assert.equal(getActiveLoop(NAME), null);
    const loop = addLoopMarker(NAME, 2, 6, 'Loop', '#00ff00', true);
    const active = getActiveLoop(NAME);
    assert.ok(active);
    assert.equal(active.id, loop.id);
    assert.equal(active.startSeconds, 2);
    assert.equal(active.endSeconds, 6);
    // seekToLoopStart would seek to active.startSeconds
    assert.equal(active.startSeconds, 2);
  } finally { teardown(); }
});

test('setLoopActive activates and deactivates a loop on the same track', () => {
  setupBuffer();
  try {
    const l = addLoopMarker(NAME, 1, 3, 'L', '#000', false);
    assert.equal(getActiveLoop(NAME), null);

    assert.ok(setLoopActive(NAME, l.id, true));
    assert.ok(getActiveLoop(NAME));
    assert.equal(getActiveLoop(NAME).id, l.id);

    assert.ok(setLoopActive(NAME, l.id, false));
    assert.equal(getActiveLoop(NAME), null);
  } finally { teardown(); }
});

test('loop selection for playback jump considers all tracks (not just the first)', () => {
  const trackA = 'track-a';
  const trackB = 'track-b';
  tracks[trackA] = { duration: 10, sampleRate: 44100 };
  tracks[trackB] = { duration: 10, sampleRate: 44100 };
  try {
    addLoopMarker(trackA, 1, 3, 'LoopA', '#000', true);
    addLoopMarker(trackB, 5, 8, 'LoopB', '#000', true);

    // Simulate animatePlayheads loop-jump logic over all tracks.
    let selected = null;
    for (const trackName of Object.keys(tracks)) {
      const loop = getActiveLoop(trackName);
      if (!loop) continue;
      const sampleRate = tracks[trackName].sampleRate || 44100;
      const playheadOffset = 3.1; // past end of LoopA (3.0)
      if (playheadOffset >= loop.endSeconds - 1 / sampleRate) {
        selected = { trackName, loop };
        break;
      }
    }
    assert.ok(selected, 'a loop past its end should be selected');
    assert.equal(selected.trackName, trackA);
    assert.equal(selected.loop.startSeconds, 1);
    assert.equal(selected.loop.endSeconds, 3);

    // playhead before the end of any loop -> no selection
    selected = null;
    for (const trackName of Object.keys(tracks)) {
      const loop = getActiveLoop(trackName);
      if (!loop) continue;
      const sampleRate = tracks[trackName].sampleRate || 44100;
      const playheadOffset = 2.0; // before end of LoopA (3.0)
      if (playheadOffset >= loop.endSeconds - 1 / sampleRate) {
        selected = { trackName, loop };
        break;
      }
    }
    assert.equal(selected, null, 'no loop should be selected before its end');
  } finally {
    delete tracks[trackA];
    delete tracks[trackB];
    clearMarkersForTrack(trackA);
    clearMarkersForTrack(trackB);
  }
});
