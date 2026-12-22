const assert = require('node:assert/strict');
const test = require('node:test');

// --- Logique sous test (copie du cœur de timeline-visuals.js, testée isolément) ---

function computeStates(name, ctx = {}) {
  const t = ctx.tracks;
  const selections = ctx.selections;
  const silences = ctx.silences;
  const fades = ctx.fades;
  const bases = ctx.bases;

  const buffer = t[name];
  if (!buffer) {
    return { selected: false, silent: false, trimmed: false, faded: false };
  }

  const selection = selections.get(name);
  const selected = Boolean(selection);

  const silenceRanges = silences.get(name) || [];
  const silent = Boolean(silenceRanges.length > 0);

  const baseBuffer = bases.get(name);
  const baseDuration = baseBuffer && Number.isFinite(baseBuffer.duration) ? baseBuffer.duration : 0;
  const baseSampleRate = baseBuffer && Number.isFinite(baseBuffer.sampleRate) ? baseBuffer.sampleRate : (buffer.sampleRate || 44100);
  const epsilon = baseSampleRate > 0 ? 1 / baseSampleRate : 0.001;

  const isTrimmedByBuffer = baseBuffer && baseBuffer !== buffer && Number.isFinite(baseBuffer.duration)
    && Math.abs(baseBuffer.duration - buffer.duration) > 1 / buffer.sampleRate;
  const isTrimmedBySelection = selection && baseDuration > 0
    && (selection.startSeconds > epsilon || selection.endSeconds < baseDuration - epsilon);
  const trimmed = Boolean(isTrimmedByBuffer || isTrimmedBySelection);

  const fadeList = fades.get(name) || [];
  const faded = Boolean(fadeList.length > 0);

  return { selected, silent, trimmed, faded };
}

function computeGeometry(name, ctx = {}) {
  const t = ctx.tracks;
  const selections = ctx.selections;

  const buffer = t[name];
  if (!buffer || buffer.duration <= 0) return null;
  const selection = selections.get(name);
  if (selection) {
    const startRatio = Math.max(0, Math.min(1, selection.startSeconds / buffer.duration));
    const endRatio = Math.max(0, Math.min(1, selection.endSeconds / buffer.duration));
    return { left: startRatio * 100, width: Math.max(0, (endRatio - startRatio) * 100) };
  }
  return { left: 0, width: 100 };
}

// --- Données de test ---

const NAME = 'test-track';

function makeCtx(overrides = {}) {
  const tracks = {};
  tracks[NAME] = { duration: 10, sampleRate: 44100 };
  const selections = new Map();
  const silences = new Map();
  const fades = new Map();
  const bases = new Map();
  return { tracks, selections, silences, fades, bases, ...overrides };
}

test('computeStates returns all false when no state is active', () => {
  const ctx = makeCtx();
  const states = computeStates(NAME, ctx);
  assert.equal(states.selected, false);
  assert.equal(states.silent, false);
  assert.equal(states.trimmed, false);
  assert.equal(states.faded, false);
});

test('computeStates handles missing selection without error', () => {
  // Un buffer existe, d'autres états sont actifs, mais aucune sélection n'est définie.
  // Auparavant, l'accès à selection.startSeconds levait ReferenceError.
  const ctx = makeCtx();
  ctx.silences.set(NAME, [{ startSeconds: 1, endSeconds: 3 }]);
  ctx.fades.set(NAME, [{ startSeconds: 0, endSeconds: 2, fadeInSeconds: 1, fadeOutSeconds: 0 }]);
  const states = computeStates(NAME, ctx);
  assert.equal(states.selected, false);
  assert.equal(states.silent, true);
  assert.equal(states.trimmed, false);
  assert.equal(states.faded, true);
});

test('computeStates detects selection', () => {
  const ctx = makeCtx();
  ctx.selections.set(NAME, { startSeconds: 2, endSeconds: 5 });
  const states = computeStates(NAME, ctx);
  assert.equal(states.selected, true);
  assert.equal(states.silent, false);
  assert.equal(states.trimmed, false);
  assert.equal(states.faded, false);
});

test('computeStates detects silence ranges', () => {
  const ctx = makeCtx();
  ctx.silences.set(NAME, [{ startSeconds: 1, endSeconds: 3 }]);
  const states = computeStates(NAME, ctx);
  assert.equal(states.silent, true);
  assert.equal(states.selected, false);
  assert.equal(states.trimmed, false);
  assert.equal(states.faded, false);
});

test('computeStates detects trimmed track when buffer duration changed', () => {
  const ctx = makeCtx();
  ctx.bases.set(NAME, { duration: 10 });
  ctx.tracks[NAME] = { duration: 7, sampleRate: 44100 };
  const states = computeStates(NAME, ctx);
  assert.equal(states.trimmed, true);
  assert.equal(states.selected, false);
  assert.equal(states.silent, false);
  assert.equal(states.faded, false);
});

test('computeStates does not detect trim when durations match', () => {
  const ctx = makeCtx();
  ctx.bases.set(NAME, { duration: 10 });
  ctx.tracks[NAME] = { duration: 10, sampleRate: 44100 };
  const states = computeStates(NAME, ctx);
  assert.equal(states.trimmed, false);
});

test('computeStates detects trimmed when selection starts after buffer start (left trim)', () => {
  const ctx = makeCtx();
  ctx.bases.set(NAME, { duration: 10, sampleRate: 44100 });
  ctx.tracks[NAME] = { duration: 10, sampleRate: 44100 };
  ctx.selections.set(NAME, { startSeconds: 2, endSeconds: 10 });
  const states = computeStates(NAME, ctx);
  assert.equal(states.trimmed, true);
});

test('computeStates detects trimmed when selection ends before buffer end (right trim)', () => {
  const ctx = makeCtx();
  ctx.bases.set(NAME, { duration: 10, sampleRate: 44100 });
  ctx.tracks[NAME] = { duration: 10, sampleRate: 44100 };
  ctx.selections.set(NAME, { startSeconds: 0, endSeconds: 7 });
  const states = computeStates(NAME, ctx);
  assert.equal(states.trimmed, true);
});

test('computeStates does not detect trim when selection covers full base buffer', () => {
  const ctx = makeCtx();
  ctx.bases.set(NAME, { duration: 10, sampleRate: 44100 });
  ctx.tracks[NAME] = { duration: 10, sampleRate: 44100 };
  ctx.selections.set(NAME, { startSeconds: 0, endSeconds: 10 });
  const states = computeStates(NAME, ctx);
  assert.equal(states.trimmed, false);
});

test('computeStates detects fades', () => {
  const ctx = makeCtx();
  ctx.fades.set(NAME, [{ startSeconds: 0, endSeconds: 2, fadeInSeconds: 1, fadeOutSeconds: 0 }]);
  const states = computeStates(NAME, ctx);
  assert.equal(states.faded, true);
  assert.equal(states.selected, false);
  assert.equal(states.silent, false);
  assert.equal(states.trimmed, false);
});

test('computeStates stacks multiple active states', () => {
  const ctx = makeCtx();
  ctx.selections.set(NAME, { startSeconds: 2, endSeconds: 5 });
  ctx.silences.set(NAME, [{ startSeconds: 1, endSeconds: 3 }]);
  ctx.bases.set(NAME, { duration: 10 });
  ctx.tracks[NAME] = { duration: 8, sampleRate: 44100 };
  ctx.fades.set(NAME, [{ startSeconds: 0, endSeconds: 2, fadeInSeconds: 1, fadeOutSeconds: 0 }]);
  const states = computeStates(NAME, ctx);
  assert.equal(states.selected, true);
  assert.equal(states.silent, true);
  assert.equal(states.trimmed, true);
  assert.equal(states.faded, true);
});

test('computeStates returns all false for unknown track', () => {
  const ctx = makeCtx();
  const states = computeStates('unknown-track', ctx);
  assert.equal(states.selected, false);
  assert.equal(states.silent, false);
  assert.equal(states.trimmed, false);
  assert.equal(states.faded, false);
});

test('computeStates returns all false when no track data', () => {
  const states = computeStates(NAME, { tracks: {} });
  assert.equal(states.selected, false);
  assert.equal(states.silent, false);
  assert.equal(states.trimmed, false);
  assert.equal(states.faded, false);
});

test('computeGeometry returns null when no buffer', () => {
  const ctx = makeCtx();
  delete ctx.tracks[NAME];
  assert.equal(computeGeometry(NAME, ctx), null);
});

test('computeGeometry returns null when buffer duration is 0', () => {
  const ctx = makeCtx();
  ctx.tracks[NAME] = { duration: 0, sampleRate: 44100 };
  assert.equal(computeGeometry(NAME, ctx), null);
});

test('computeGeometry returns full width when no selection', () => {
  const ctx = makeCtx();
  const geo = computeGeometry(NAME, ctx);
  assert.equal(geo.left, 0);
  assert.equal(geo.width, 100);
});

test('computeGeometry covers the selection when active', () => {
  const ctx = makeCtx();
  ctx.selections.set(NAME, { startSeconds: 2, endSeconds: 5 });
  const geo = computeGeometry(NAME, ctx);
  assert.equal(geo.left, 20); // 2/10 * 100
  assert.equal(geo.width, 30); // (5-2)/10 * 100
});

test('computeGeometry clamps selection to buffer bounds', () => {
  const ctx = makeCtx();
  ctx.selections.set(NAME, { startSeconds: -1, endSeconds: 20 });
  const geo = computeGeometry(NAME, ctx);
  assert.equal(geo.left, 0);
  assert.equal(geo.width, 100);
});
