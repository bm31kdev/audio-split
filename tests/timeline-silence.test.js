const assert = require('node:assert/strict');
const test = require('node:test');
const { applyTimelineSilenceRanges, getSilenceEnvelopeAt } = require('../app/static/js/timeline-units.mjs');

test('getSilenceEnvelopeAt returns 1 when no ranges', () => {
  assert.equal(getSilenceEnvelopeAt([], 5), 1);
  assert.equal(getSilenceEnvelopeAt(null, 5), 1);
  assert.equal(getSilenceEnvelopeAt(undefined, 5), 1);
});

test('getSilenceEnvelopeAt returns 1 outside all silence ranges', () => {
  const ranges = [{ startSeconds: 2, endSeconds: 4 }, { startSeconds: 6, endSeconds: 8 }];
  assert.equal(getSilenceEnvelopeAt(ranges, 0), 1);
  assert.equal(getSilenceEnvelopeAt(ranges, 1.9), 1);
  assert.equal(getSilenceEnvelopeAt(ranges, 4), 1);
  assert.equal(getSilenceEnvelopeAt(ranges, 5), 1);
  assert.equal(getSilenceEnvelopeAt(ranges, 8), 1);
  assert.equal(getSilenceEnvelopeAt(ranges, 10), 1);
});

test('getSilenceEnvelopeAt returns 0 inside silence ranges', () => {
  const ranges = [{ startSeconds: 2, endSeconds: 4 }, { startSeconds: 6, endSeconds: 8 }];
  assert.equal(getSilenceEnvelopeAt(ranges, 2), 0);
  assert.equal(getSilenceEnvelopeAt(ranges, 2.5), 0);
  assert.equal(getSilenceEnvelopeAt(ranges, 3.999), 0);
  assert.equal(getSilenceEnvelopeAt(ranges, 6), 0);
  assert.equal(getSilenceEnvelopeAt(ranges, 7), 0);
  assert.equal(getSilenceEnvelopeAt(ranges, 7.999), 0);
});

test('getSilenceEnvelopeAt handles malformed ranges gracefully', () => {
  const ranges = [
    { startSeconds: 'bad', endSeconds: 4 },
    { startSeconds: 2, endSeconds: 'bad' },
    { startSeconds: 2, endSeconds: 4 },
  ];
  assert.equal(getSilenceEnvelopeAt(ranges, 3), 0);
  assert.equal(getSilenceEnvelopeAt(ranges, 5), 1);
});

test('silence playback edits apply to a derived copy and preserve source samples', () => {
  const source = Float32Array.from([0.25, 0.5, 0.75, 1]);
  const sourceBefore = source.slice();
  const playbackCopy = source.slice();

  applyTimelineSilenceRanges(playbackCopy, 2, [{ startSeconds: 0.5, endSeconds: 1.5 }]);

  assert.deepEqual([...source], [...sourceBefore]);
  assert.deepEqual([...playbackCopy], [0.25, 0, 0, 1]);
});
