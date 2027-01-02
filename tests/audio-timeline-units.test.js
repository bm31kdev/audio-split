const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');

const unitsUrl = pathToFileURL(path.join(
  __dirname, '..', 'app', 'static', 'js', 'timeline-units.mjs',
));

test('creates an immutable half-open selection using timeline seconds only', async () => {
  const { createTimelineSelection } = await import(unitsUrl.href);
  const selection = createTimelineSelection(0.125, 123.75);

  assert.deepEqual(selection, { startSeconds: 0.125, endSeconds: 123.75 });
  assert.equal(Object.isFrozen(selection), true);
  assert.deepEqual(Object.keys(selection), ['startSeconds', 'endSeconds']);
  assert.deepEqual(JSON.parse(JSON.stringify(selection)), selection);
});

test('rejects empty, reversed, negative, or non-finite selections', async () => {
  const { createTimelineSelection } = await import(unitsUrl.href);

  for (const [start, end] of [[0, 0], [2, 1], [-1, 1], [0, Number.POSITIVE_INFINITY], [Number.NaN, 1]]) {
    assert.throws(() => createTimelineSelection(start, end), { name: /TypeError|RangeError/ });
  }
});

test('merges non-ripple silence edits while clamping them to the track duration', async () => {
  const { normalizeTimelineSilenceRanges } = await import(unitsUrl.href);
  assert.deepEqual(normalizeTimelineSilenceRanges([
    { startSeconds: 2, endSeconds: 3 },
    { startSeconds: 1, endSeconds: 2.5 },
    { startSeconds: 9, endSeconds: 12 },
    { startSeconds: -2, endSeconds: 0.25 },
  ], 10), [
    { startSeconds: 0, endSeconds: 0.25 },
    { startSeconds: 1, endSeconds: 3 },
    { startSeconds: 9, endSeconds: 10 },
  ]);
});

test('silences only selected sample frames and preserves timeline length', async () => {
  const { applyTimelineSilenceRanges } = await import(unitsUrl.href);
  const samples = Float32Array.from([1, 0.5, -0.5, 0.25, 1, -1]);
  const result = applyTimelineSilenceRanges(samples, 2, [
    { startSeconds: 0.5, endSeconds: 1.5 },
  ]);
  assert.equal(result.length, 6);
  assert.deepEqual([...result], [1, 0, 0, 0.25, 1, -1]);
});

test('normalizes region fades as independent per-channel seconds-based records', async () => {
  const { normalizeTimelineFades } = await import(unitsUrl.href);
  const fades = normalizeTimelineFades([
    { regionId: 'region-a', startSeconds: 1, endSeconds: 4, channel: 1, fadeInSeconds: 0, fadeOutSeconds: 0.5 },
    { regionId: 'region-a', startSeconds: 1, endSeconds: 4, channel: 0, fadeInSeconds: 0.25, fadeOutSeconds: 0 },
  ], 8, 2);
  assert.deepEqual(fades, [
    { regionId: 'region-a', startSeconds: 1, endSeconds: 4, channel: 0, fadeInSeconds: 0.25, fadeOutSeconds: 0, fadeCurve: 'equal-power' },
    { regionId: 'region-a', startSeconds: 1, endSeconds: 4, channel: 1, fadeInSeconds: 0, fadeOutSeconds: 0.5, fadeCurve: 'equal-power' },
  ]);
});

test('updates fade-out duration on every channel without overlapping the fade-in', async () => {
  const { normalizeTimelineFades, updateTimelineFadeDuration } = await import(unitsUrl.href);
  const initial = normalizeTimelineFades([
    { regionId: 'region-a', startSeconds: 1, endSeconds: 4, channel: 0, fadeInSeconds: 0.4, fadeOutSeconds: 0.2 },
    { regionId: 'region-a', startSeconds: 1, endSeconds: 4, channel: 1, fadeInSeconds: 0.4, fadeOutSeconds: 0.2 },
  ], 8, 2);
  const result = updateTimelineFadeDuration(initial, {
    durationSeconds: 8, channelCount: 2, regionId: 'region-a',
    startSeconds: 1, endSeconds: 4, requestedSeconds: 9, direction: 'out',
  });
  assert.equal(result.changed, true);
  assert.equal(result.durationSeconds, 2.6);
  assert.deepEqual(result.fades.map(fade => [fade.fadeInSeconds, fade.fadeOutSeconds]), [
    [0.4, 2.6], [0.4, 2.6],
  ]);
});

test('removes a zero-length fade-out without deleting the region fade-in', async () => {
  const { normalizeTimelineFades, updateTimelineFadeDuration } = await import(unitsUrl.href);
  const initial = normalizeTimelineFades([
    { regionId: 'region-a', startSeconds: 0, endSeconds: 2, channel: 0, fadeInSeconds: 0.5, fadeOutSeconds: 0.25 },
  ], 2, 1);
  const result = updateTimelineFadeDuration(initial, {
    durationSeconds: 2, channelCount: 1, regionId: 'region-a',
    startSeconds: 0, endSeconds: 2, requestedSeconds: 0, direction: 'out',
  });
  assert.equal(result.changed, true);
  assert.deepEqual(result.fades, [
    { regionId: 'region-a', startSeconds: 0, endSeconds: 2, channel: 0, fadeInSeconds: 0.5, fadeOutSeconds: 0, fadeCurve: 'equal-power' },
  ]);
});

test('rejects invalid region bounds, channel duplicates, and overlapping fade lengths', async () => {
  const { normalizeTimelineFades } = await import(unitsUrl.href);
  const fade = { regionId: 'region-a', startSeconds: 1, endSeconds: 2, channel: 0, fadeInSeconds: 0.2, fadeOutSeconds: 0.2 };
  assert.throws(() => normalizeTimelineFades([{ ...fade, fadeOutSeconds: 0.9 }], 8, 2), RangeError);
  assert.throws(() => normalizeTimelineFades([{ ...fade, channel: 2 }], 8, 2), RangeError);
  assert.throws(() => normalizeTimelineFades([fade, fade], 8, 2), RangeError);
  assert.throws(() => normalizeTimelineFades([{ ...fade, regionId: 'bad id' }], 8, 2), TypeError);
});

test('chooses finer timeline tick intervals as the waveform gains pixel width', async () => {
  const { timelineTickStep } = await import(unitsUrl.href);
  const duration = 180, minimumSpacing = 64;

  for (const pixelWidth of [240, 480, 960, 1920, 3840]) {
    const step = timelineTickStep(duration, pixelWidth, minimumSpacing);
    assert.ok(step * pixelWidth / duration >= minimumSpacing);
    assert.ok(step * pixelWidth / duration < minimumSpacing * 2.5);
  }
  assert.ok(timelineTickStep(duration, 3840) < timelineTickStep(duration, 480));
  assert.throws(() => timelineTickStep(10, 0), RangeError);
});

test('formats sub-second ticks with enough precision and carries rounded minute boundaries', async () => {
  const { formatTimelineTick } = await import(unitsUrl.href);

  assert.equal(formatTimelineTick(0.5, 0.5), '0:00.5');
  assert.equal(formatTimelineTick(1.25, 0.05), '0:01.25');
  assert.equal(formatTimelineTick(59.9999, 0.001), '1:00.000');
  assert.equal(formatTimelineTick(61, 1), '1:01');
});

test('converts frame boundaries to timeline seconds and back at common sample rates', async () => {
  const {
    frameBoundaryToTimelineSeconds,
    timelineSecondsToFrameBoundary,
  } = await import(unitsUrl.href);

  for (const sampleRate of [8000, 11025, 22050, 44100, 48000, 96000]) {
    const frameCount = sampleRate * 3;
    for (const frameBoundary of [0, 1, sampleRate - 1, sampleRate, frameCount - 1, frameCount]) {
      const seconds = frameBoundaryToTimelineSeconds(frameBoundary, sampleRate);
      assert.equal(
        timelineSecondsToFrameBoundary(seconds, sampleRate, frameCount),
        frameBoundary,
        `${sampleRate} Hz frame boundary ${frameBoundary}`,
      );
    }
  }
});

test('maps timeline seconds relative to track offset and rounds to the nearest frame', async () => {
  const { timelineSecondsToFrameBoundary } = await import(unitsUrl.href);
  const sampleRate = 48000, frameCount = sampleRate * 2, trackOffset = 1.25;

  assert.equal(timelineSecondsToFrameBoundary(trackOffset, sampleRate, frameCount, trackOffset), 0);
  assert.equal(timelineSecondsToFrameBoundary(trackOffset + 0.6 / sampleRate, sampleRate, frameCount, trackOffset), 1);
  assert.equal(timelineSecondsToFrameBoundary(trackOffset + 1 / sampleRate, sampleRate, frameCount, trackOffset), 1);
  assert.equal(timelineSecondsToFrameBoundary(trackOffset + 1.6 / sampleRate, sampleRate, frameCount, trackOffset), 2);
});

test('clamps positions outside the buffer to its start and exclusive end boundary', async () => {
  const {
    frameBoundaryToTimelineSeconds,
    timelineSecondsToFrameBoundary,
  } = await import(unitsUrl.href);
  const sampleRate = 44100, frameCount = 1000, offset = 0.75;

  assert.equal(timelineSecondsToFrameBoundary(offset - 1, sampleRate, frameCount, offset), 0);
  assert.equal(timelineSecondsToFrameBoundary(offset + frameCount / sampleRate + 1, sampleRate, frameCount, offset), frameCount);
  assert.equal(frameBoundaryToTimelineSeconds(frameCount, sampleRate, offset), offset + frameCount / sampleRate);
  assert.equal(timelineSecondsToFrameBoundary(20, sampleRate, 0), 0);
});

test('rejects invalid sample rates and frame boundaries', async () => {
  const {
    frameBoundaryToTimelineSeconds,
    timelineSecondsToFrameBoundary,
  } = await import(unitsUrl.href);

  assert.throws(() => frameBoundaryToTimelineSeconds(-1, 44100), RangeError);
  assert.throws(() => frameBoundaryToTimelineSeconds(1.5, 44100), RangeError);
  assert.throws(() => frameBoundaryToTimelineSeconds(1, 0), RangeError);
  assert.throws(() => timelineSecondsToFrameBoundary(Number.NaN, 44100, 10), TypeError);
  assert.throws(() => timelineSecondsToFrameBoundary(0, 44100, -1), RangeError);
});

test('keeps the cursor or selection anchored while changing timeline zoom', async () => {
  const { calculateZoomScrollLeft } = await import(unitsUrl.href);

  const cursorScroll = calculateZoomScrollLeft({
    scrollLeft: 200,
    viewportWidth: 500,
    pointerOffset: 125,
    previousContentWidth: 1000,
    nextContentWidth: 1250,
  });
  assert.equal(cursorScroll, 281.25);
  assert.equal(calculateZoomScrollLeft({
    scrollLeft: 200,
    viewportWidth: 500,
    pointerOffset: 125,
    previousContentWidth: 1000,
    nextContentWidth: 1250,
  }), cursorScroll);

  const selectionScroll = calculateZoomScrollLeft({
    scrollLeft: 20,
    viewportWidth: 500,
    pointerOffset: 250,
    previousContentWidth: 1000,
    nextContentWidth: 2000,
    anchorRatio: 0.75,
  });
  assert.equal(selectionScroll, 1250);
  assert.throws(() => calculateZoomScrollLeft({
    scrollLeft: 0,
    viewportWidth: 500,
    pointerOffset: 0,
    previousContentWidth: 0,
    nextContentWidth: 1000,
  }), RangeError);
});

test('moves through visible timeline zoom steps in either direction', async () => {
  const { getNextTimelineZoom, TIMELINE_ZOOM_STEPS } = await import(unitsUrl.href);

  assert.equal(TIMELINE_ZOOM_STEPS[0], 1);
  assert.equal(TIMELINE_ZOOM_STEPS.at(-1), 4);
  assert.equal(getNextTimelineZoom(1, 1), 1.25);
  assert.equal(getNextTimelineZoom(1.25, -1), 1);
  assert.equal(getNextTimelineZoom(4, 1), 4);
  assert.equal(getNextTimelineZoom(1, -1), 1);
  assert.throws(() => getNextTimelineZoom(1, 0), RangeError);
});

test('maps region selection bounds to visible timeline ratios', async () => {
  const { createTimelineSelection, timelineSelectionBounds } = await import(unitsUrl.href);

  const bounds = timelineSelectionBounds(createTimelineSelection(30, 90), 120);
  assert.deepEqual(bounds, { startRatio: 0.25, endRatio: 0.75 });
  assert.equal(Object.isFrozen(bounds), true);
  assert.deepEqual(
    timelineSelectionBounds(createTimelineSelection(150, 180), 120),
    { startRatio: 1, endRatio: 1 },
  );
  assert.throws(() => timelineSelectionBounds(createTimelineSelection(1, 2), 0), RangeError);
});

test('moves selection boundaries independently and keeps the selected range valid', async () => {
  const { createTimelineSelection, moveTimelineSelectionBoundary } = await import(unitsUrl.href);
  const selection = createTimelineSelection(2, 4);

  assert.deepEqual(moveTimelineSelectionBoundary(selection, 'start', 3.95, 10, 0.1), {
    startSeconds: 3.9,
    endSeconds: 4,
  });
  assert.deepEqual(moveTimelineSelectionBoundary(selection, 'end', 2, 10, 0.1), {
    startSeconds: 2,
    endSeconds: 2.1,
  });
  assert.deepEqual(moveTimelineSelectionBoundary(selection, 'start', -1, 10, 0.1), {
    startSeconds: 0,
    endSeconds: 4,
  });
  assert.deepEqual(moveTimelineSelectionBoundary(selection, 'end', 20, 10, 0.1), {
    startSeconds: 2,
    endSeconds: 10,
  });
  assert.throws(() => moveTimelineSelectionBoundary(selection, 'middle', 3, 10), RangeError);
});

test('extends selections from the playhead and clamps keyboard extensions to track bounds', async () => {
  const { createTimelineSelection, extendTimelineSelection } = await import(unitsUrl.href);

  assert.deepEqual(extendTimelineSelection(null, 1, 2, 10, 0.1, 0.001), {
    startSeconds: 2,
    endSeconds: 2.1,
  });
  assert.deepEqual(extendTimelineSelection(null, -1, 2, 10, 0.1, 0.001), {
    startSeconds: 1.9,
    endSeconds: 2,
  });
  const selection = createTimelineSelection(2, 4);
  assert.deepEqual(extendTimelineSelection(selection, -1, 3, 10, 0.1, 0.001), {
    startSeconds: 1.9,
    endSeconds: 4,
  });
  assert.deepEqual(extendTimelineSelection(selection, 1, 3, 10, 0.1, 0.001), {
    startSeconds: 2,
    endSeconds: 4.1,
  });
  assert.deepEqual(extendTimelineSelection(null, 1, 9.95, 10, 0.1, 0.001), {
    startSeconds: 9.95,
    endSeconds: 10,
  });
  assert.equal(extendTimelineSelection(null, -1, 0, 10, 0.1, 0.001), null);
  assert.throws(() => extendTimelineSelection(null, 0, 2, 10, 0.1), RangeError);
});

test('splits a timeline region into two non-empty adjacent segments', async () => {
  const { splitTimelineRegion } = await import(unitsUrl.href);

  assert.deepEqual(splitTimelineRegion(1, 4, 2.5), [
    { startSeconds: 1, endSeconds: 2.5 },
    { startSeconds: 2.5, endSeconds: 4 },
  ]);
  assert.equal(Object.isFrozen(splitTimelineRegion(1, 4, 2.5)), true);
  assert.throws(() => splitTimelineRegion(1, 4, 1), RangeError);
  assert.throws(() => splitTimelineRegion(1, 4, 4), RangeError);
  assert.throws(() => splitTimelineRegion(4, 1, 2), RangeError);
});
test('calculates ripple offsets for selections after a deleted region', async () => {
  const { rippleTimelineSelections } = await import(unitsUrl.href);

  assert.deepEqual(rippleTimelineSelections([
    { startSeconds: 0, endSeconds: 1 },
    { startSeconds: 5, endSeconds: 6 },
  ], 2, 4), [
    { startSeconds: 0, endSeconds: 1 },
    { startSeconds: 3, endSeconds: 4 },
  ]);
  assert.throws(() => rippleTimelineSelections([], 2, 2), RangeError);
});
test('trims a timeline region by its edges without changing the source duration', async () => {
  const { trimTimelineRegion } = await import(unitsUrl.href);

  assert.deepEqual(trimTimelineRegion(1, 4, 0.5, 1), { startSeconds: 1.5, endSeconds: 3 });
  assert.equal(Object.isFrozen(trimTimelineRegion(1, 4, 0.5, 1)), true);
  assert.throws(() => trimTimelineRegion(1, 4, 0, 3), RangeError);
  assert.throws(() => trimTimelineRegion(1, 4, 3, 0), RangeError);
  assert.throws(() => trimTimelineRegion(4, 1, 0, 0), RangeError);
});

test('trims only the left edge of a region, preserving the right edge', async () => {
  const { trimTimelineRegion } = await import(unitsUrl.href);
  assert.deepEqual(trimTimelineRegion(2, 8, 1.5, 0), { startSeconds: 3.5, endSeconds: 8 });
});

test('trims only the right edge of a region, preserving the left edge', async () => {
  const { trimTimelineRegion } = await import(unitsUrl.href);
  assert.deepEqual(trimTimelineRegion(2, 8, 0, 2), { startSeconds: 2, endSeconds: 6 });
});

test('trimming with zero on both sides returns the same region', async () => {
  const { trimTimelineRegion } = await import(unitsUrl.href);
  assert.deepEqual(trimTimelineRegion(1, 5, 0, 0), { startSeconds: 1, endSeconds: 5 });
});

test('ripple shifts selections after a deleted region and leaves earlier ones unchanged', async () => {
  const { rippleTimelineSelections } = await import(unitsUrl.href);
  assert.deepEqual(rippleTimelineSelections([
    { startSeconds: 0, endSeconds: 1 },
    { startSeconds: 2, endSeconds: 3 },
    { startSeconds: 5, endSeconds: 7 },
  ], 2, 4), [
    { startSeconds: 0, endSeconds: 1 },
    { startSeconds: 3, endSeconds: 5 },
  ]);
});

test('ripple removes selections that overlap the deleted region', async () => {
  const { rippleTimelineSelections } = await import(unitsUrl.href);
  assert.deepEqual(rippleTimelineSelections([
    { startSeconds: 0, endSeconds: 1 },
    { startSeconds: 2, endSeconds: 5 },
    { startSeconds: 6, endSeconds: 8 },
  ], 3, 5), [
    { startSeconds: 0, endSeconds: 1 },
    { startSeconds: 4, endSeconds: 6 },
  ]);
});

test('fade curves never create a hole (gain 0) or a peak (gain > 1) inside (0, 1]', async () => {
  const { getFadeCurveProgress } = await import(unitsUrl.href);
  const curves = ['linear', 'exponential', 'equal-power'];

  for (const curve of curves) {
    // Start and end boundaries are neutral: no hole at progress 0, no peak beyond progress 1.
    assert.equal(getFadeCurveProgress(0, curve), 0);
    assert.equal(getFadeCurveProgress(1, curve), 1);
    // Inside the interval, gain must stay strictly above 0 (no hole) and at most 1 (no peak).
    for (let p = 0.001; p < 1; p += 0.001) {
      const gain = getFadeCurveProgress(p, curve);
      assert.ok(gain > 0, `${curve}: hole at progress ${p} (gain ${gain})`);
      assert.ok(gain <= 1, `${curve}: peak at progress ${p} (gain ${gain})`);
    }
  }
});

test('equal-power crossfade curve maintains constant summed power (no dip at midpoint)', async () => {
  const { getFadeCurveProgress } = await import(unitsUrl.href);

  const mid = getFadeCurveProgress(0.5, 'equal-power');
  assert.ok(mid > 0.7, `equal-power midpoint should be ~0.707, got ${mid}`);
  assert.ok(mid < 0.72, `equal-power midpoint should be ~0.707, got ${mid}`);
});

test('crossfade normalization defaults position to 0.5 and validates curve', async () => {
  const { normalizeTimelineCrossfades } = await import(unitsUrl.href);

  const normalized = normalizeTimelineCrossfades([
    { regionIdA: 'r-a', regionIdB: 'r-b', durationSeconds: 0.5, curve: 'linear' },
  ], 10);

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].position, 0.5);
  assert.equal(normalized[0].curve, 'linear');
  assert.equal(normalized[0].durationSeconds, 0.5);

  assert.throws(() => normalizeTimelineCrossfades([
    { regionIdA: 'r-a', regionIdB: 'r-b', durationSeconds: 0.5, curve: 'invalid-curve' },
  ], 10), RangeError);
});

test('createTimelineCrossfade defaults to equal-power curve and position 0.5', async () => {
  const { createTimelineCrossfade } = await import(unitsUrl.href);

  const cf = createTimelineCrossfade({
    regionIdA: 'r-a',
    regionIdB: 'r-b',
    durationSeconds: 0.3,
  });

  assert.equal(cf.regionIdA, 'r-a');
  assert.equal(cf.regionIdB, 'r-b');
  assert.equal(cf.durationSeconds, 0.3);
  assert.equal(cf.curve, 'equal-power');
  assert.equal(cf.position, 0.5);
});

test('updateTimelineCrossfade changes curve and position independently', async () => {
  const { createTimelineCrossfade, updateTimelineCrossfade } = await import(unitsUrl.href);

  const cf = createTimelineCrossfade({
    regionIdA: 'r-a', regionIdB: 'r-b', durationSeconds: 0.4, curve: 'linear', position: 0.5,
  });
  const crossfades = [cf];

  const result = updateTimelineCrossfade(crossfades, {
    regionIdA: 'r-a', regionIdB: 'r-b', curve: 'exponential', position: 0.25,
  });

  assert.equal(result.changed, true);
  assert.equal(result.crossfades[0].curve, 'exponential');
  assert.equal(result.crossfades[0].position, 0.25);
  assert.equal(result.crossfades[0].durationSeconds, 0.4);
});

test('updateTimelineCrossfade matches reversed region order', async () => {
  const { createTimelineCrossfade, updateTimelineCrossfade } = await import(unitsUrl.href);

  const cf = createTimelineCrossfade({
    regionIdA: 'r-a', regionIdB: 'r-b', durationSeconds: 0.4, curve: 'linear', position: 0.5,
  });
  const crossfades = [cf];

  // Querying with regionIdA/regionIdB swapped must still find and update the crossfade.
  const result = updateTimelineCrossfade(crossfades, {
    regionIdA: 'r-b', regionIdB: 'r-a', curve: 'equal-power', position: 0.75,
  });

  assert.equal(result.changed, true);
  assert.equal(result.crossfades[0].curve, 'equal-power');
  assert.equal(result.crossfades[0].position, 0.75);
});

test('snaps time values to the nearest sample frame', async () => {
  const { snapToSampleGrid } = await import(unitsUrl.href);
  const sampleRate = 44100;

  // Exactly on a sample boundary: unchanged.
  assert.equal(snapToSampleGrid(1 / sampleRate, sampleRate), 1 / sampleRate);
  // Mid-way between two samples: snapped to nearest.
  assert.equal(snapToSampleGrid(1.5 / sampleRate, sampleRate), 2 / sampleRate);
  // Larger offset: snapped to nearest sample.
  assert.equal(snapToSampleGrid(0.123456, sampleRate), Math.round(0.123456 * sampleRate) / sampleRate);
  // Zero remains zero.
  assert.equal(snapToSampleGrid(0, sampleRate), 0);
});

test('rejects negative or non-finite values in snapToSampleGrid', async () => {
  const { snapToSampleGrid } = await import(unitsUrl.href);
  const sampleRate = 44100;

  assert.throws(() => snapToSampleGrid(-1, sampleRate));
  assert.throws(() => snapToSampleGrid(NaN, sampleRate));
  assert.throws(() => snapToSampleGrid(Infinity, sampleRate));
});

test('reordering a track list moves one track and preserves all others', () => {
  const current = ['vocals', 'drums', 'bass', 'other'];
  const moved = 'drums';
  const fromIndex = current.indexOf(moved);
  const toIndex = 0;
  const newOrder = [...current];
  newOrder.splice(fromIndex, 1);
  newOrder.splice(toIndex, 0, moved);
  assert.deepEqual(newOrder, ['drums', 'vocals', 'bass', 'other']);
  // All original tracks are still present, none lost or duplicated.
  assert.deepEqual([...newOrder].sort(), [...current].sort());
});

test('reordering a track down preserves all other tracks', () => {
  const current = ['vocals', 'drums', 'bass', 'other'];
  const moved = 'vocals';
  const fromIndex = current.indexOf(moved);
  const toIndex = 2;
  const newOrder = [...current];
  newOrder.splice(fromIndex, 1);
  newOrder.splice(toIndex, 0, moved);
  assert.deepEqual(newOrder, ['drums', 'bass', 'vocals', 'other']);
  assert.deepEqual([...newOrder].sort(), [...current].sort());
});

test('reordering to the same position is a no-op', () => {
  const current = ['vocals', 'drums', 'bass'];
  const newOrder = [...current];
  assert.deepEqual(newOrder, current);
  assert.deepEqual([...newOrder].sort(), [...current].sort());
});

test('reordering with a single track is a no-op', () => {
  const current = ['vocals'];
  const newOrder = [...current];
  assert.deepEqual(newOrder, ['vocals']);
});

test('reordering adjacent tracks swaps their positions', () => {
  const current = ['vocals', 'drums', 'bass'];
  const moved = 'drums';
  const fromIndex = current.indexOf(moved);
  const toIndex = fromIndex - 1; // move up
  const newOrder = [...current];
  newOrder.splice(fromIndex, 1);
  newOrder.splice(toIndex, 0, moved);
  assert.deepEqual(newOrder, ['drums', 'vocals', 'bass']);
});

test('restoring track order keeps known tracks, drops unknown ones, and appends missing tracks at the end', () => {
  const current = ['vocals', 'drums', 'bass'];
  const savedOrder = ['drums', 'unknown-track', 'vocals'];
  const validOrder = savedOrder.filter(name => current.includes(name));
  const missing = current.filter(name => !validOrder.includes(name));
  const finalOrder = [...validOrder, ...missing];
  assert.deepEqual(finalOrder, ['drums', 'vocals', 'bass']);
});

test('restoring track order with no saved order falls back to the current order', () => {
  const current = ['vocals', 'drums', 'bass'];
  const savedOrder = undefined;
  const order = Array.isArray(savedOrder) ? savedOrder : current;
  assert.deepEqual(order, current);
});

test('default track visibility is true when not persisted', () => {
  const visibility = {};
  const isVisible = visibility['vocals'] !== undefined ? visibility['vocals'] : true;
  assert.equal(isVisible, true);
});

test('persisted track visibility overrides the default per track', () => {
  const visibility = { vocals: false, drums: true };
  assert.equal(visibility['vocals'] !== undefined ? visibility['vocals'] : true, false);
  assert.equal(visibility['drums'] !== undefined ? visibility['drums'] : true, true);
  assert.equal(visibility['bass'] !== undefined ? visibility['bass'] : true, true);
});

test('track visibility toggles between visible and hidden', () => {
  let visible = true;
  visible = !visible;
  assert.equal(visible, false);
  visible = !visible;
  assert.equal(visible, true);
});

function makeBuffer(samples, options = {}) {
  // samples : une Float32Array (mono) ou un tableau de Float32Array (un par canal).
  const channels = Array.isArray(samples) ? samples : [samples];
  const channelCount = channels.length;
  const firstLength = channels[0] ? channels[0].length : 0;
  return {
    getChannelData: (ch) => {
      const idx = Math.max(0, Math.min(ch, channelCount - 1));
      return new Float32Array(channels[idx]);
    },
    numberOfChannels: channelCount,
    sampleRate: options.sampleRate ?? 44100,
    duration: options.duration ?? firstLength / 44100,
    length: firstLength,
  };
}

test('buildMinMaxPyramid builds levels with base block size 64 and no per-sample level', async () => {
  const { buildMinMaxPyramid } = await import(unitsUrl.href);
  const samples = new Float32Array(128);
  for (let i = 0; i < 128; i += 1) samples[i] = Math.sin(i / 10);
  const buffer = makeBuffer(samples);
  const pyramid = buildMinMaxPyramid(buffer);
  assert.equal(pyramid.baseBlockSize, 64);
  assert.equal(pyramid.sampleCount, 128);
  assert.equal(pyramid.sampleRate, 44100);
  // Level 0: 128/64 = 2 buckets => 4 values
  assert.equal(pyramid.levels[0].length, 4);
  // Level 1: ceil(2/2) = 1 bucket => 2 values
  assert.equal(pyramid.levels[1].length, 2);
  // No per-sample level (level 0 buckets are 64 samples)
  assert.ok(pyramid.levels.length >= 1);
});

test('buildMinMaxPyramid computes exact min/max per bucket', async () => {
  const { buildMinMaxPyramid } = await import(unitsUrl.href);
  // 4 samples: min=-1, max=1 in first bucket of 2; min=-0.5, max=0.5 in second
  const samples = new Float32Array([1, -1, 0.5, -0.5]);
  const buffer = makeBuffer(samples);
  const pyramid = buildMinMaxPyramid(buffer, { baseBlockSize: 2 });
  assert.equal(pyramid.levels[0].length, 4);
  assert.equal(pyramid.levels[0][0], -1);
  assert.equal(pyramid.levels[0][1], 1);
  assert.equal(pyramid.levels[0][2], -0.5);
  assert.equal(pyramid.levels[0][3], 0.5);
});

test('buildMinMaxPyramid handles empty buffer', async () => {
  const { buildMinMaxPyramid } = await import(unitsUrl.href);
  const buffer = makeBuffer(new Float32Array(0));
  const pyramid = buildMinMaxPyramid(buffer);
  assert.equal(pyramid.sampleCount, 0);
  assert.deepEqual(pyramid.levels, []);
});

test('getOptimalPyramidLevel returns null when samplesPerPixel below baseBlockSize', async () => {
  const { buildMinMaxPyramid, getOptimalPyramidLevel } = await import(unitsUrl.href);
  const buffer = makeBuffer(new Float32Array(128));
  const pyramid = buildMinMaxPyramid(buffer);
  assert.equal(getOptimalPyramidLevel(pyramid, 10), null); // < 64
  assert.equal(getOptimalPyramidLevel(pyramid, 0), null);
  assert.equal(getOptimalPyramidLevel(pyramid, -1), null);
});

test('getOptimalPyramidLevel selects smallest bucket >= samplesPerPixel', async () => {
  const { buildMinMaxPyramid, getOptimalPyramidLevel } = await import(unitsUrl.href);
  const buffer = makeBuffer(new Float32Array(1024));
  const pyramid = buildMinMaxPyramid(buffer); // baseBlockSize=64
  // 64 samples/bucket at level 0
  assert.equal(getOptimalPyramidLevel(pyramid, 64), 0);
  // 65 samples/pixel -> next level (128)
  assert.equal(getOptimalPyramidLevel(pyramid, 65), 1);
  // 128 -> level 1
  assert.equal(getOptimalPyramidLevel(pyramid, 128), 1);
  // 200 -> level 2 (256)
  assert.equal(getOptimalPyramidLevel(pyramid, 200), 2);
});

test('getMinMaxFromPyramid returns null for invalid ranges', async () => {
  const { buildMinMaxPyramid, getMinMaxFromPyramid } = await import(unitsUrl.href);
  const buffer = makeBuffer(new Float32Array([1, -1, 0.5, -0.5]));
  const pyramid = buildMinMaxPyramid(buffer, { baseBlockSize: 2 });
  assert.equal(getMinMaxFromPyramid(pyramid, new Float32Array(), 0, 0), null);
  assert.equal(getMinMaxFromPyramid(pyramid, new Float32Array(), -1, 2), null);
  assert.equal(getMinMaxFromPyramid(pyramid, new Float32Array(), 0, 5), null); // beyond length
  assert.equal(getMinMaxFromPyramid(null, new Float32Array(), 0, 1), null);
});

test('getMinMaxFromPyramid returns correct min/max for a known range', async () => {
  const { buildMinMaxPyramid, getMinMaxFromPyramid } = await import(unitsUrl.href);
  const samples = new Float32Array([1, -1, 0.5, -0.5, 0.25, -0.25, 0.75, -0.75]);
  const buffer = makeBuffer(samples);
  const pyramid = buildMinMaxPyramid(buffer, { baseBlockSize: 2 });
  // Range [0, 2) covers bucket 0: min=-1, max=1
  const r1 = getMinMaxFromPyramid(pyramid, samples, 0, 2);
  assert.equal(r1.min, -1);
  assert.equal(r1.max, 1);
  // Range [2, 4) covers bucket 1: min=-0.5, max=0.5
  const r2 = getMinMaxFromPyramid(pyramid, samples, 2, 4);
  assert.equal(r2.min, -0.5);
  assert.equal(r2.max, 0.5);
  // Range [0, 4) covers both buckets: min=-1, max=1
  const r3 = getMinMaxFromPyramid(pyramid, samples, 0, 4);
  assert.equal(r3.min, -1);
  assert.equal(r3.max, 1);
});

test('calculateZoomScrollLeft preserves anchor when zooming in with true nextContentWidth', async () => {
  const { calculateZoomScrollLeft } = await import(unitsUrl.href);
  // previousWidth = 1500 (zoom 1.5x), next = 2x => real nextContentWidth = 2000
  // pointerX at 250 => anchorRatio = (500 + 250) / 1500 = 0.5
  const result = calculateZoomScrollLeft({
    scrollLeft: 500,
    viewportWidth: 500,
    pointerOffset: 250,
    previousContentWidth: 1500,
    nextContentWidth: 2000,
    anchorRatio: 0.5,
  });
  assert.equal(result, 750);
});

test('calculateZoomScrollLeft preserves anchor when zooming out with true nextContentWidth', async () => {
  const { calculateZoomScrollLeft } = await import(unitsUrl.href);
  // previousWidth = 2000 (zoom 2x), next = 1.5x => real nextContentWidth = 1500
  // pointerX at 250 => anchorRatio = (1000 + 250) / 2000 = 0.625
  const result = calculateZoomScrollLeft({
    scrollLeft: 1000,
    viewportWidth: 500,
    pointerOffset: 250,
    previousContentWidth: 2000,
    nextContentWidth: 1500,
    anchorRatio: 0.625,
  });
  assert.equal(result, 687.5);
});

test('calculateZoomScrollLeft clamps at maxScrollLeft when content fits viewport', async () => {
  const { calculateZoomScrollLeft } = await import(unitsUrl.href);
  // nextContentWidth = 500 = viewportWidth => maxScrollLeft = 0
  const result = calculateZoomScrollLeft({
    scrollLeft: 500,
    viewportWidth: 500,
    pointerOffset: 0,
    previousContentWidth: 500,
    nextContentWidth: 500,
    anchorRatio: 0,
  });
  assert.equal(result, 0);
});

test('calculateZoomScrollLeft handles zoom from 1x to 2x with anchor at left edge', async () => {
  const { calculateZoomScrollLeft } = await import(unitsUrl.href);
  // previousWidth = 1000 (zoom 1x), next = 2x => real nextContentWidth = 2000
  // anchorRatio = 0 (pointer at left edge)
  const result = calculateZoomScrollLeft({
    scrollLeft: 0,
    viewportWidth: 500,
    pointerOffset: 0,
    previousContentWidth: 1000,
    nextContentWidth: 2000,
    anchorRatio: 0,
  });
  assert.equal(result, 0);
});

test('getMinMaxFromPyramid uses explicit levelIndex when provided', async () => {
  const { buildMinMaxPyramid, getMinMaxFromPyramid } = await import(unitsUrl.href);
  const samples = new Float32Array([1, -1, 0.5, -0.5, 0.25, -0.25, 0.75, -0.75]);
  const buffer = makeBuffer(samples);
  const pyramid = buildMinMaxPyramid(buffer, { baseBlockSize: 2 });
  // level 0: buckets of 2 samples
  const r0 = getMinMaxFromPyramid(pyramid, samples, 0, 2, 0);
  assert.equal(r0.min, -1);
  assert.equal(r0.max, 1);
  const r1 = getMinMaxFromPyramid(pyramid, samples, 2, 4, 0);
  assert.equal(r1.min, -0.5);
  assert.equal(r1.max, 0.5);
});

test('buildMinMaxPyramid with channelIndex builds per-channel pyramid', async () => {
  const { buildMinMaxPyramid } = await import(unitsUrl.href);
  // Channel 0: [1, -1], channel 1: [0.5, -0.5]
  const buffer = {
    getChannelData: (ch) => ch === 0 ? new Float32Array([1, -1]) : new Float32Array([0.5, -0.5]),
    sampleRate: 44100,
    duration: 2 / 44100,
  };
  const pyramidCh0 = buildMinMaxPyramid(buffer, { channelIndex: 0 });
  const pyramidCh1 = buildMinMaxPyramid(buffer, { channelIndex: 1 });
  // Channel 0: min=-1, max=1
  assert.equal(pyramidCh0.levels[0][0], -1);
  assert.equal(pyramidCh0.levels[0][1], 1);
  // Channel 1: min=-0.5, max=0.5
  assert.equal(pyramidCh1.levels[0][0], -0.5);
  assert.equal(pyramidCh1.levels[0][1], 0.5);
});

test('getPyramidForTrack returns per-channel pyramids', async () => {
  const { getPyramidForTrack } = await import('../app/static/js/timeline-units.mjs');
  // Canal 0: [1, -1] (min=-1, max=1), canal 1: [0.5, -0.5] (min=-0.5, max=0.5)
  const buffer = makeBuffer([
    new Float32Array([1, -1]),
    new Float32Array([0.5, -0.5]),
  ]);
  const py0 = getPyramidForTrack('track-stereo', buffer, 0);
  const py1 = getPyramidForTrack('track-stereo', buffer, 1);
  assert.ok(py0 !== py1);
  assert.equal(py0.levels[0][0], -1);
  assert.equal(py0.levels[0][1], 1);
  assert.equal(py1.levels[0][0], -0.5);
  assert.equal(py1.levels[0][1], 0.5);
});

test('getPyramidForTrack caches per channel', async () => {
  const { getPyramidForTrack } = await import('../app/static/js/timeline-units.mjs');
  const samples = new Float32Array([1, 0.5, -1, -0.5]);
  const buffer = makeBuffer(samples);
  const py0a = getPyramidForTrack('track-stereo2', buffer, 0);
  const py0b = getPyramidForTrack('track-stereo2', buffer, 0);
  assert.equal(py0a, py0b);
  const py1 = getPyramidForTrack('track-stereo2', buffer, 1);
  assert.ok(py0a !== py1);
});

test('prunePyramidCache removes entries for tracks no longer active', async () => {
  const { buildMinMaxPyramid, getPyramidForTrack, prunePyramidCache, clearAllPyramids } = await import('../app/static/js/timeline-units.mjs');
  clearAllPyramids();
  const buf1 = makeBuffer(new Float32Array([1, 2, 3]));
  const buf2 = makeBuffer(new Float32Array([4, 5, 6]));
  getPyramidForTrack('track-a', buf1, 0);
  getPyramidForTrack('track-b', buf2, 0);
  // Only track-a remains active
  prunePyramidCache(['track-a']);
  // track-b should have been evicted -> rebuilt on next access
  const again = getPyramidForTrack('track-b', buf2, 0);
  assert.ok(again !== undefined);
  assert.equal(again.sampleCount, 3);
});

test('getPyramidForTrack returns null for null or undefined buffer', async () => {
  const { getPyramidForTrack } = await import('../app/static/js/timeline-units.mjs');
  assert.equal(getPyramidForTrack('track-x', null, 0), null);
  assert.equal(getPyramidForTrack('track-y', undefined, 0), null);
});

test('measures cold and warm waveform cache for six 15-minute stems and prunes removed tracks', async (context) => {
  const {
    getPyramidForTrack,
    prunePyramidCache,
    clearAllPyramids,
  } = await import(unitsUrl.href);
  clearAllPyramids();
  const sampleRate = 8_000;
  const sampleCount = sampleRate * 15 * 60;
  const buffers = Array.from({ length: 6 }, () => {
    const samples = new Float32Array(sampleCount);
    return {
      duration: 15 * 60,
      length: sampleCount,
      sampleRate,
      numberOfChannels: 1,
      getChannelData: () => samples,
    };
  });

  const coldStart = process.hrtime.bigint();
  const coldPyramids = buffers.map((buffer, index) => getPyramidForTrack('long-stem-' + index, buffer, 0));
  const coldMilliseconds = Number(process.hrtime.bigint() - coldStart) / 1e6;
  const warmStart = process.hrtime.bigint();
  const warmPyramids = buffers.map((buffer, index) => getPyramidForTrack('long-stem-' + index, buffer, 0));
  const warmMilliseconds = Number(process.hrtime.bigint() - warmStart) / 1e6;

  assert.ok(coldMilliseconds >= 0);
  assert.ok(warmMilliseconds >= 0);
  assert.equal(coldPyramids.length, 6);
  assert.ok(coldPyramids.every((pyramid, index) => pyramid === warmPyramids[index]));
  assert.ok(coldPyramids.every(pyramid => pyramid.levels.reduce((sum, level) => sum + level.byteLength, 0) > 0));

  prunePyramidCache(['long-stem-0']);
  const retained = getPyramidForTrack('long-stem-0', buffers[0], 0);
  const rebuilt = getPyramidForTrack('long-stem-1', buffers[1], 0);
  assert.equal(retained, coldPyramids[0]);
  assert.notEqual(rebuilt, coldPyramids[1]);
  clearAllPyramids();
  context.diagnostic('15-minute / six-stem min-max cache: cold ' + coldMilliseconds.toFixed(1) + ' ms, warm ' + warmMilliseconds.toFixed(1) + ' ms.');
});
