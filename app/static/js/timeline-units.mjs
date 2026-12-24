function assertFinite(value, name) {
  if (!Number.isFinite(value)) throw new TypeError(`${name} must be a finite number.`);
}

function assertSampleRate(sampleRate) {
  assertFinite(sampleRate, 'sampleRate');
  if (sampleRate <= 0) throw new RangeError('sampleRate must be greater than zero.');
}

export function createTimelineSelection(startSeconds, endSeconds) {
  assertFinite(startSeconds, 'startSeconds');
  assertFinite(endSeconds, 'endSeconds');
  if (startSeconds < 0 || endSeconds <= startSeconds) {
    throw new RangeError('A timeline selection must have a non-negative start and a later end.');
  }
  return Object.freeze({ startSeconds, endSeconds });
}

// Store edits as half-open time ranges so they can be applied without shifting
// neighboring audio or modifying the project's source files.
export function normalizeTimelineSilenceRanges(ranges, durationSeconds) {
  assertFinite(durationSeconds, 'durationSeconds');
  if (durationSeconds <= 0 || !Array.isArray(ranges)) {
    throw new RangeError('A positive duration and a range list are required.');
  }
  const sorted = ranges.map((range) => {
    const startSeconds = Number(range?.startSeconds);
    const endSeconds = Number(range?.endSeconds);
    assertFinite(startSeconds, 'startSeconds');
    assertFinite(endSeconds, 'endSeconds');
    const start = Math.max(0, Math.min(durationSeconds, startSeconds));
    const end = Math.max(0, Math.min(durationSeconds, endSeconds));
    return { startSeconds: start, endSeconds: end };
  }).filter(range => range.endSeconds > range.startSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds);
  const merged = [];
  for (const range of sorted) {
    const previous = merged.at(-1);
    if (previous && range.startSeconds <= previous.endSeconds) {
      previous.endSeconds = Math.max(previous.endSeconds, range.endSeconds);
    } else merged.push({ ...range });
  }
  return merged;
}

export function applyTimelineSilenceRanges(samples, sampleRate, ranges) {
  if (!(samples instanceof Float32Array)) throw new TypeError('samples must be a Float32Array.');
  assertSampleRate(sampleRate);
  const frames = samples.length;
  for (const range of normalizeTimelineSilenceRanges(ranges, frames / sampleRate)) {
    const start = Math.min(frames, Math.round(range.startSeconds * sampleRate));
    const end = Math.min(frames, Math.round(range.endSeconds * sampleRate));
    samples.fill(0, start, end);
  }
  return samples;
}

// Fade curve types for fade-in/out transitions.
export const FADE_CURVES = Object.freeze(['linear', 'exponential', 'equal-power']);

/**
 * Snap a time value to the nearest sample frame for the given sample rate.
 * Used for stable sample-grid track offsets.
 * @param {number} seconds - Time in seconds
 * @param {number} sampleRate - Sample rate in Hz
 * @returns {number} Snapped time in seconds
 */
export function snapToSampleGrid(seconds, sampleRate) {
  assertFinite(seconds, 'seconds');
  if (seconds < 0) throw new RangeError('seconds must be non-negative.');
  assertFinite(sampleRate, 'sampleRate');
  if (sampleRate <= 0) throw new RangeError('sampleRate must be greater than zero.');
  return Math.round(seconds * sampleRate) / sampleRate;
}

// Persist one edit per region and audio channel. Times are seconds relative to
// the track, while durations are relative to the region's own edges.
export function normalizeTimelineFades(fades, durationSeconds, channelCount = 2) {
  assertFinite(durationSeconds, 'durationSeconds');
  if (durationSeconds <= 0 || !Array.isArray(fades) || fades.length > 10_000) {
    throw new RangeError('A positive duration and a bounded fade list are required.');
  }
  if (!Number.isInteger(channelCount) || channelCount < 1 || channelCount > 8) {
    throw new RangeError('channelCount must be between one and eight.');
  }
  const regionBounds = new Map();
  const seenChannels = new Set();
  const normalized = fades.map((fade) => {
    if (!fade || typeof fade !== 'object') {
      throw new TypeError('A fade must contain the defined region and channel fields.');
    }
    const requiredKeys = ['channel', 'endSeconds', 'fadeInSeconds', 'fadeOutSeconds', 'regionId', 'startSeconds'];
    const hasRequired = requiredKeys.every(k => k in fade);
    const allowedExtra = ['fadeCurve'];
    const hasOnlyAllowed = Object.keys(fade).every(k => requiredKeys.includes(k) || allowedExtra.includes(k));
    if (!hasRequired || !hasOnlyAllowed) {
      throw new TypeError('A fade must contain the defined region and channel fields.');
    }
    const { regionId } = fade;
    if (typeof regionId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(regionId)) {
      throw new TypeError('regionId must be a short stable identifier.');
    }
    const { startSeconds, endSeconds, fadeInSeconds, fadeOutSeconds, channel, fadeCurve } = fade;
    for (const [value, name] of [[startSeconds, 'startSeconds'], [endSeconds, 'endSeconds'],
      [fadeInSeconds, 'fadeInSeconds'], [fadeOutSeconds, 'fadeOutSeconds']]) {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name} must be finite.`);
    }
    if (!Number.isInteger(channel) || channel < 0 || channel >= channelCount
        || startSeconds < 0 || endSeconds <= startSeconds || endSeconds > durationSeconds
        || fadeInSeconds < 0 || fadeOutSeconds < 0
        || fadeInSeconds + fadeOutSeconds > endSeconds - startSeconds
        || fadeInSeconds + fadeOutSeconds === 0) {
      throw new RangeError('Fade bounds, durations, or channel are outside the region.');
    }
    if (fadeCurve !== undefined && !FADE_CURVES.includes(fadeCurve)) {
      throw new RangeError(`fadeCurve must be one of: ${FADE_CURVES.join(', ')}.`);
    }
    const previousBounds = regionBounds.get(regionId);
    if (previousBounds && (previousBounds.startSeconds !== startSeconds || previousBounds.endSeconds !== endSeconds)) {
      throw new RangeError('All channels of a region must use the same timeline bounds.');
    }
    regionBounds.set(regionId, { startSeconds, endSeconds });
    const channelKey = `${regionId}:${channel}`;
    if (seenChannels.has(channelKey)) throw new RangeError('A region can have only one fade record per channel.');
    seenChannels.add(channelKey);
    return { regionId, startSeconds, endSeconds, channel, fadeInSeconds, fadeOutSeconds, fadeCurve: fadeCurve || 'equal-power' };
  });
  return normalized.sort((left, right) => left.startSeconds - right.startSeconds
    || left.endSeconds - right.endSeconds
    || left.regionId.localeCompare(right.regionId)
    || left.channel - right.channel);
}

// Update one side of a region fade while preserving the opposite side on all channels.
export function updateTimelineFadeDuration(fades, options) {
  const { durationSeconds, channelCount, regionId, startSeconds, endSeconds, requestedSeconds, direction } = options || {};
  assertFinite(durationSeconds, 'durationSeconds');
  assertFinite(startSeconds, 'startSeconds');
  assertFinite(endSeconds, 'endSeconds');
  assertFinite(requestedSeconds, 'requestedSeconds');
  if (!['in', 'out'].includes(direction) || typeof regionId !== 'string'
      || !Number.isInteger(channelCount) || channelCount < 1 || channelCount > 8
      || durationSeconds <= 0 || startSeconds < 0 || endSeconds <= startSeconds
      || endSeconds > durationSeconds || requestedSeconds < 0) {
    throw new RangeError('Fade direction, region, or requested duration is invalid.');
  }
  const normalized = normalizeTimelineFades(fades, durationSeconds, channelCount);
  const tolerance = 1 / 192_000;
  const regionFades = normalized.filter(fade => fade.regionId === regionId
    && Math.abs(fade.startSeconds - startSeconds) <= tolerance
    && Math.abs(fade.endSeconds - endSeconds) <= tolerance);
  const targetKey = direction === 'in' ? 'fadeInSeconds' : 'fadeOutSeconds';
  const oppositeKey = direction === 'in' ? 'fadeOutSeconds' : 'fadeInSeconds';
  const oppositeByChannel = new Map(regionFades.map(fade => [fade.channel, fade[oppositeKey]]));
  const regionDuration = endSeconds - startSeconds;
  const maxDuration = Math.min(...Array.from({ length: channelCount }, (_, channel) =>
    regionDuration - (oppositeByChannel.get(channel) || 0)));
  const nextDuration = Math.max(0, Math.min(requestedSeconds, maxDuration));
  const unchanged = regionFades.length === channelCount
    && regionFades.every(fade => Math.abs(fade[targetKey] - nextDuration) < tolerance);
  if (unchanged || (!regionFades.length && nextDuration < tolerance)) {
    return { fades: normalized, changed: false, durationSeconds: nextDuration };
  }

  const updated = normalized.filter(fade => !regionFades.includes(fade));
  // Preserve existing curve per channel (default to equal-power if not set).
  const curveByChannel = new Map(regionFades.map(fade => [fade.channel, fade.fadeCurve || 'equal-power']));
  for (let channel = 0; channel < channelCount; channel += 1) {
    const oppositeDuration = oppositeByChannel.get(channel) || 0;
    const values = direction === 'in'
      ? { fadeInSeconds: nextDuration, fadeOutSeconds: oppositeDuration }
      : { fadeInSeconds: oppositeDuration, fadeOutSeconds: nextDuration };
    if (values.fadeInSeconds < tolerance && values.fadeOutSeconds < tolerance) continue;
    updated.push({ regionId, startSeconds, endSeconds, channel, ...values, fadeCurve: curveByChannel.get(channel) || 'equal-power' });
  }
  return {
    fades: normalizeTimelineFades(updated, durationSeconds, channelCount),
    changed: true,
    durationSeconds: nextDuration,
  };
}

// Update the fade curve type for all channels of a region.
export function updateTimelineFadeCurve(fades, options) {
  const { durationSeconds, channelCount, regionId, startSeconds, endSeconds, fadeCurve, direction } = options || {};
  assertFinite(durationSeconds, 'durationSeconds');
  if (!FADE_CURVES.includes(fadeCurve)) {
    throw new RangeError(`fadeCurve must be one of: ${FADE_CURVES.join(', ')}.`);
  }
  if (!['in', 'out'].includes(direction) || typeof regionId !== 'string'
      || !Number.isInteger(channelCount) || channelCount < 1 || channelCount > 8
      || durationSeconds <= 0 || startSeconds < 0 || endSeconds <= startSeconds
      || endSeconds > durationSeconds) {
    throw new RangeError('Fade direction, region, or requested duration is invalid.');
  }
  const normalized = normalizeTimelineFades(fades, durationSeconds, channelCount);
  const tolerance = 1 / 192_000;
  const regionFades = normalized.filter(fade => fade.regionId === regionId
    && Math.abs(fade.startSeconds - startSeconds) <= tolerance
    && Math.abs(fade.endSeconds - endSeconds) <= tolerance);
  if (!regionFades.length) {
    return { fades: normalized, changed: false };
  }
  const targetKey = direction === 'in' ? 'fadeInSeconds' : 'fadeOutSeconds';
  const hasFade = regionFades.some(fade => fade[targetKey] > 0);
  if (!hasFade) {
    return { fades: normalized, changed: false };
  }
  const updated = normalized.filter(fade => !regionFades.includes(fade));
  for (const fade of regionFades) {
    const targetDuration = fade[targetKey];
    if (targetDuration > 0) {
      updated.push({ ...fade, fadeCurve });
    }
  }
  return {
    fades: normalizeTimelineFades(updated, durationSeconds, channelCount),
    changed: true,
  };
}

export function timelineTickStep(durationSeconds, pixelWidth, minimumSpacing = 64) {
  assertFinite(durationSeconds, 'durationSeconds');
  assertFinite(pixelWidth, 'pixelWidth');
  assertFinite(minimumSpacing, 'minimumSpacing');
  if (durationSeconds <= 0 || pixelWidth <= 0 || minimumSpacing <= 0) {
    throw new RangeError('Duration, pixel width, and minimum tick spacing must be greater than zero.');
  }
  const targetStep = durationSeconds * minimumSpacing / pixelWidth;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  for (const multiplier of [1, 2, 5, 10]) {
    const step = multiplier * magnitude;
    if (step >= targetStep) return step;
  }
  return 10 * magnitude;
}

export function formatTimelineTick(seconds, stepSeconds) {
  assertFinite(seconds, 'seconds');
  assertFinite(stepSeconds, 'stepSeconds');
  if (seconds < 0 || stepSeconds <= 0) {
    throw new RangeError('Tick time must be non-negative and step size must be greater than zero.');
  }
  const decimalPlaces = stepSeconds >= 1 ? 0 : Math.max(1, -Math.floor(Math.log10(stepSeconds)));
  const scale = 10 ** decimalPlaces;
  const roundedSeconds = Math.round(seconds * scale) / scale;
  const minutes = Math.floor(roundedSeconds / 60);
  const secondsWithinMinute = roundedSeconds - minutes * 60;
  const labelSeconds = decimalPlaces
    ? secondsWithinMinute.toFixed(decimalPlaces).padStart(decimalPlaces + 3, '0')
    : String(Math.floor(secondsWithinMinute)).padStart(2, '0');
  return `${minutes}:${labelSeconds}`;
}

export function frameBoundaryToTimelineSeconds(frameBoundary, sampleRate, trackOffsetSeconds = 0) {
  if (!Number.isSafeInteger(frameBoundary) || frameBoundary < 0) {
    throw new RangeError('frameBoundary must be a non-negative safe integer.');
  }
  assertSampleRate(sampleRate);
  assertFinite(trackOffsetSeconds, 'trackOffsetSeconds');
  return trackOffsetSeconds + frameBoundary / sampleRate;
}

export function timelineSecondsToFrameBoundary(
  timelineSeconds, sampleRate, frameCount, trackOffsetSeconds = 0,
) {
  assertFinite(timelineSeconds, 'timelineSeconds');
  assertSampleRate(sampleRate);
  assertFinite(trackOffsetSeconds, 'trackOffsetSeconds');
  if (!Number.isSafeInteger(frameCount) || frameCount < 0) {
    throw new RangeError('frameCount must be a non-negative safe integer.');
  }
  const sourceFrame = Math.round((timelineSeconds - trackOffsetSeconds) * sampleRate);
  return Math.min(frameCount, Math.max(0, sourceFrame));
}

export function calculateZoomScrollLeft({
  scrollLeft,
  viewportWidth,
  pointerOffset,
  previousContentWidth,
  nextContentWidth,
  anchorRatio,
}) {
  for (const [value, name] of [
    [scrollLeft, 'scrollLeft'],
    [viewportWidth, 'viewportWidth'],
    [pointerOffset, 'pointerOffset'],
    [previousContentWidth, 'previousContentWidth'],
    [nextContentWidth, 'nextContentWidth'],
  ]) {
    assertFinite(value, name);
  }
  if (viewportWidth < 0 || pointerOffset < 0 || previousContentWidth <= 0 || nextContentWidth <= 0) {
    throw new RangeError('Zoom dimensions must be non-negative with positive content widths.');
  }
  const previous = Math.max(previousContentWidth, 1);
  const fallbackRatio = (Math.max(0, scrollLeft) + Math.min(viewportWidth, Math.max(0, pointerOffset))) / previous;
  const ratio = anchorRatio === undefined
    ? fallbackRatio
    : Math.max(0, Math.min(1, anchorRatio));
  if (!Number.isFinite(ratio)) throw new TypeError('anchorRatio must be finite.');
  const maxScrollLeft = Math.max(0, nextContentWidth - viewportWidth);
  return Math.max(0, Math.min(maxScrollLeft, ratio * nextContentWidth - pointerOffset));
}

export const TIMELINE_ZOOM_STEPS = Object.freeze([1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4]);

export function getNextTimelineZoom(currentZoom, direction) {
  assertFinite(currentZoom, 'currentZoom');
  if (currentZoom <= 0) throw new RangeError('currentZoom must be greater than zero.');
  if (![-1, 1].includes(direction)) throw new RangeError('direction must be -1 or 1.');
  const currentIndex = TIMELINE_ZOOM_STEPS.reduce(
    (best, value, index) => Math.abs(value - currentZoom) < Math.abs(TIMELINE_ZOOM_STEPS[best] - currentZoom)
      ? index
      : best,
    0,
  );
  const nextIndex = Math.max(0, Math.min(TIMELINE_ZOOM_STEPS.length - 1, currentIndex + direction));
  return TIMELINE_ZOOM_STEPS[nextIndex];
}

export function timelineSelectionBounds(selection, durationSeconds) {
  assertFinite(durationSeconds, 'durationSeconds');
  if (!selection || typeof selection !== 'object') throw new TypeError('selection must be an object.');
  assertFinite(selection.startSeconds, 'startSeconds');
  assertFinite(selection.endSeconds, 'endSeconds');
  if (durationSeconds <= 0) throw new RangeError('durationSeconds must be greater than zero.');
  if (selection.startSeconds < 0 || selection.endSeconds <= selection.startSeconds) {
    throw new RangeError('A timeline selection must have a non-negative start and a later end.');
  }
  const startRatio = Math.max(0, Math.min(1, selection.startSeconds / durationSeconds));
  const endRatio = Math.max(startRatio, Math.min(1, selection.endSeconds / durationSeconds));
  return Object.freeze({ startRatio, endRatio });
}

export function moveTimelineSelectionBoundary(selection, boundary, seconds, durationSeconds, minimumGap = 0.001) {
  assertFinite(seconds, 'seconds');
  assertFinite(durationSeconds, 'durationSeconds');
  assertFinite(minimumGap, 'minimumGap');
  if (!selection || typeof selection !== 'object') throw new TypeError('selection must be an object.');
  if (boundary !== 'start' && boundary !== 'end') throw new RangeError('boundary must be start or end.');
  assertFinite(selection.startSeconds, 'startSeconds');
  assertFinite(selection.endSeconds, 'endSeconds');
  if (durationSeconds <= 0 || minimumGap <= 0) {
    throw new RangeError('Duration and minimum gap must be greater than zero.');
  }
  if (selection.startSeconds < 0 || selection.endSeconds <= selection.startSeconds) {
    throw new RangeError('A timeline selection must have a non-negative start and a later end.');
  }
  const gap = Math.min(minimumGap, durationSeconds);
  if (boundary === 'start') {
    return createTimelineSelection(
      Math.max(0, Math.min(selection.endSeconds - gap, seconds)),
      selection.endSeconds,
    );
  }
  return createTimelineSelection(
    selection.startSeconds,
    Math.min(durationSeconds, Math.max(selection.startSeconds + gap, seconds)),
  );
}

export function extendTimelineSelection(selection, direction, anchorSeconds, durationSeconds, stepSeconds, minimumGap = 0.001) {
  assertFinite(anchorSeconds, 'anchorSeconds');
  assertFinite(durationSeconds, 'durationSeconds');
  assertFinite(stepSeconds, 'stepSeconds');
  assertFinite(minimumGap, 'minimumGap');
  if (![-1, 1].includes(direction)) throw new RangeError('direction must be -1 or 1.');
  if (durationSeconds <= 0 || stepSeconds <= 0 || minimumGap <= 0) {
    throw new RangeError('Duration, step, and minimum gap must be greater than zero.');
  }
  const gap = Math.min(minimumGap, durationSeconds);
  if (selection) {
    const boundary = direction < 0 ? 'start' : 'end';
    const currentSeconds = selection[boundary === 'start' ? 'startSeconds' : 'endSeconds'];
    return moveTimelineSelectionBoundary(
      selection,
      boundary,
      currentSeconds + direction * stepSeconds,
      durationSeconds,
      gap,
    );
  }
  const anchor = Math.max(0, Math.min(durationSeconds, anchorSeconds));
  const startSeconds = direction < 0 ? Math.max(0, anchor - stepSeconds) : anchor;
  const endSeconds = direction < 0 ? anchor : Math.min(durationSeconds, anchor + stepSeconds);
  if (endSeconds - startSeconds < gap) return null;
  return createTimelineSelection(startSeconds, endSeconds);
}

export function splitTimelineRegion(startSeconds, endSeconds, splitSeconds) {
  assertFinite(startSeconds, 'startSeconds');
  assertFinite(endSeconds, 'endSeconds');
  assertFinite(splitSeconds, 'splitSeconds');
  if (startSeconds < 0 || endSeconds <= startSeconds
    || splitSeconds <= startSeconds || splitSeconds >= endSeconds) {
    throw new RangeError('The split point must be strictly inside a valid timeline region.');
  }
  return Object.freeze([
    createTimelineSelection(startSeconds, splitSeconds),
    createTimelineSelection(splitSeconds, endSeconds),
  ]);
}

export function rippleTimelineSelections(selections, deletedStartSeconds, deletedEndSeconds) {
  assertFinite(deletedStartSeconds, 'deletedStartSeconds');
  assertFinite(deletedEndSeconds, 'deletedEndSeconds');
  if (deletedEndSeconds <= deletedStartSeconds) {
    throw new RangeError('The deleted region must have a positive duration.');
  }
  const deletedDuration = deletedEndSeconds - deletedStartSeconds;
  if (!Array.isArray(selections)) throw new TypeError('selections must be an array.');
  return Object.freeze(selections.map(selection => {
    assertFinite(selection.startSeconds, 'startSeconds');
    assertFinite(selection.endSeconds, 'endSeconds');
    if (selection.endSeconds <= deletedStartSeconds) return createTimelineSelection(selection.startSeconds, selection.endSeconds);
    if (selection.startSeconds >= deletedEndSeconds) {
      return createTimelineSelection(selection.startSeconds - deletedDuration, selection.endSeconds - deletedDuration);
    }
    return null;
  }).filter(Boolean));
}
export function trimTimelineRegion(startSeconds, endSeconds, leftTrimSeconds = 0, rightTrimSeconds = 0) {
  assertFinite(startSeconds, 'startSeconds');
  assertFinite(rightTrimSeconds, 'rightTrimSeconds');
  if (startSeconds < 0 || endSeconds <= startSeconds) {
    throw new RangeError('A timeline region must have a non-negative start and a later end.');
  }
  if (leftTrimSeconds < 0 || rightTrimSeconds < 0) {
    throw new RangeError('Trim amounts must be non-negative.');
  }
  const trimmedStart = startSeconds + leftTrimSeconds;
  const trimmedEnd = endSeconds - rightTrimSeconds;
  if (trimmedEnd <= trimmedStart) {
    throw new RangeError('Trimming must leave a non-empty timeline region.');
  }
  return createTimelineSelection(trimmedStart, trimmedEnd);
}



/**
 * Calculate fade curve progress based on curve type.
 * @param {number} progress - Progress from 0 to 1
 * @param {string} curveType - 'linear', 'exponential', or 'equal-power'
 * @returns {number} Gain value
 */
function getFadeCurveProgress(progress, curveType) {
  const clamped = Math.max(0, Math.min(1, progress));
  if (curveType === 'linear') return clamped;
  if (curveType === 'exponential') return Math.pow(clamped, 2);
  // equal-power (default)
  return Math.sqrt(clamped);
}

export const CROSSFADE_CURVES = Object.freeze(['linear', 'exponential', 'equal-power']);
export { getFadeCurveProgress, getFadeEnvelopeAt, getSilenceEnvelopeAt };

/**
 * Get the fade envelope value at a specific time for a track.
 * Returns a value between 0 and 1 representing the fade gain.
 * @param {Array} fades - Array of fade objects from timelineFades
 * @param {number} time - Time in seconds
 * @returns {number} Gain value between 0 and 1
 */
function getFadeEnvelopeAt(fades, time) {
  if (!fades || !fades.length) return 1;
  let gain = 1;
  for (const fade of fades) {
    const regionStart = fade.startSeconds;
    const regionEnd = fade.endSeconds;
    if (time < regionStart || time > regionEnd) continue;
    const regionDuration = regionEnd - regionStart;
    const fadeIn = fade.fadeInSeconds || 0;
    const fadeOut = fade.fadeOutSeconds || 0;
    const fadeInCurve = fade.fadeCurve || 'equal-power';
    const fadeOutCurve = fade.fadeCurve || 'equal-power';
    let gainAtTime = 1;
    if (fadeIn > 0 && time < regionStart + fadeIn) {
      const progress = (time - regionStart) / fadeIn;
      gainAtTime = getFadeCurveProgress(progress, fadeInCurve);
    } else if (fadeOut > 0 && time > regionEnd - fadeOut) {
      const progress = (regionEnd - time) / fadeOut;
      gainAtTime = getFadeCurveProgress(progress, fadeOutCurve);
    }
    gain = Math.min(gain, gainAtTime);
  }
  return gain;
}

/**
 * Get the silence envelope value at a specific time for a track.
 * Returns 0 when time falls inside a silence range, 1 otherwise.
 * @param {Array} ranges - Array of silence ranges from timelineSilenceRanges
 * @param {number} time - Time in seconds
 * @returns {number} Gain value between 0 and 1
 */
function getSilenceEnvelopeAt(ranges, time) {
  if (!ranges || !ranges.length) return 1;
  for (const range of ranges) {
    const start = Number(range?.startSeconds);
    const end = Number(range?.endSeconds);
    if (Number.isFinite(start) && Number.isFinite(end) && time >= start && time < end) {
      return 0;
    }
  }
  return 1;
}

/**
 * @param {Array} crossfades - Array of crossfade objects
 * @param {number} durationSeconds - Total duration in seconds
 * @returns {Array} Normalized crossfades
 */
export function normalizeTimelineCrossfades(crossfades, durationSeconds) {
  assertFinite(durationSeconds, 'durationSeconds');
  if (durationSeconds <= 0 || !Array.isArray(crossfades) || crossfades.length > 10_000) {
    throw new RangeError('A positive duration and a bounded crossfade list are required.');
  }
  const seen = new Set();
  const normalized = crossfades.map((crossfade) => {
    if (!crossfade || typeof crossfade !== 'object') {
      throw new TypeError('A crossfade must be an object.');
    }
    const requiredKeys = ['regionIdA', 'regionIdB', 'durationSeconds', 'curve'];
    const hasRequired = requiredKeys.every(k => k in crossfade);
    const allowedExtra = ['position'];
    const hasOnlyAllowed = Object.keys(crossfade).every(k => requiredKeys.includes(k) || allowedExtra.includes(k));
    if (!hasRequired || !hasOnlyAllowed) {
      throw new TypeError('A crossfade must contain regionIdA, regionIdB, durationSeconds, and curve.');
    }
    const { regionIdA, regionIdB, durationSeconds: dur, curve, position } = crossfade;
    if (typeof regionIdA !== 'string' || typeof regionIdB !== 'string') {
      throw new TypeError('regionIdA and regionIdB must be strings.');
    }
    if (regionIdA === regionIdB) {
      throw new RangeError('A crossfade must connect two different regions.');
    }
    if (typeof dur !== 'number' || !Number.isFinite(dur) || dur < 0) {
      throw new RangeError('durationSeconds must be a finite non-negative number.');
    }
    if (!CROSSFADE_CURVES.includes(curve)) {
      throw new RangeError(`curve must be one of: ${CROSSFADE_CURVES.join(', ')}.`);
    }
    if (position !== undefined && (typeof position !== 'number' || !Number.isFinite(position) || position < 0 || position > 1)) {
      throw new RangeError('position must be a finite number between 0 and 1.');
    }
    const key = `${regionIdA}|${regionIdB}`;
    if (seen.has(key)) {
      throw new RangeError('A crossfade between the same two regions already exists.');
    }
    seen.add(key);
    return { regionIdA, regionIdB, durationSeconds: dur, curve, position: position ?? 0.5 };
  });
  return normalized;
}

/**
 * Create a new crossfade between two regions.
 * @param {Object} options - Crossfade options
 * @returns {Object} The created crossfade object
 */
export function createTimelineCrossfade({ regionIdA, regionIdB, durationSeconds, curve = 'equal-power', position = 0.5 }) {
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds < 0) {
    throw new RangeError('durationSeconds must be a finite non-negative number.');
  }
  // Use a finite duration for normalization; Infinity is rejected by assertFinite.
  const normalized = normalizeTimelineCrossfades([{ regionIdA, regionIdB, durationSeconds, curve, position }], Math.max(durationSeconds, 1 / 44100));
  return normalized[0];
}

/**
 * Update an existing crossfade's duration or curve.
 * @param {Array} crossfades - Current crossfade array
 * @param {Object} options - Update options
 * @returns {Object} Result with updated crossfades and changed flag
 */
export function updateTimelineCrossfade(crossfades, options) {
  const { regionIdA, regionIdB, durationSeconds, curve, position } = options || {};
  if (!crossfades?.length) return { crossfades: [], changed: false };
  
  const index = crossfades.findIndex(cf => 
    (cf.regionIdA === regionIdA && cf.regionIdB === regionIdB) ||
    (cf.regionIdA === regionIdB && cf.regionIdB === regionIdA)
  );
  if (index < 0) return { crossfades, changed: false };
  
  const current = crossfades[index];
  const updated = { ...current };
  let changed = false;
  
  if (durationSeconds !== undefined) {
    if (typeof durationSeconds !== 'number' || durationSeconds < 0) {
      throw new RangeError('durationSeconds must be a non-negative number.');
    }
    updated.durationSeconds = durationSeconds;
    changed = true;
  }
  if (curve !== undefined) {
    if (!CROSSFADE_CURVES.includes(curve)) {
      throw new RangeError(`curve must be one of: ${CROSSFADE_CURVES.join(', ')}.`);
    }
    updated.curve = curve;
    changed = true;
  }
  if (position !== undefined) {
    if (typeof position !== 'number' || position < 0 || position > 1) {
      throw new RangeError('position must be between 0 and 1.');
    }
    updated.position = position;
    changed = true;
  }
  
  const updatedCrossfades = [...crossfades];
  updatedCrossfades[index] = updated;
  return { crossfades: updatedCrossfades, changed };
}

/**
 * Remove a crossfade between two regions.
 * @param {Array} crossfades - Current crossfade array
 * @param {string} regionIdA - First region ID
 * @param {string} regionIdB - Second region ID
 * @returns {Object} Result with updated crossfades and changed flag
 */
export function removeTimelineCrossfade(crossfades, regionIdA, regionIdB) {
  if (!crossfades?.length) return { crossfades, changed: false };
  
  const index = crossfades.findIndex(cf => 
    (cf.regionIdA === regionIdA && cf.regionIdB === regionIdB) ||
    (cf.regionIdA === regionIdB && cf.regionIdB === regionIdA)
  );
  if (index < 0) return { crossfades, changed: false };
  
  const updated = crossfades.filter((_, i) => i !== index);
  return { crossfades: updated, changed: true };
}

/**
 * Build a min/max pyramid for fast waveform rendering.
 *
 * Levels are stored as Float32Array pairs [min0, max0, min1, max1, ...] per
 * bucket. Level 0 uses buckets of `baseBlockSize` samples (default 64), each
 * subsequent level doubles the bucket size. There is no per-sample level 0 to
 * avoid doubling memory usage; when samplesPerPixel < baseBlockSize the raw
 * buffer samples are read directly instead.
 *
 * @param {AudioBuffer} buffer - Decoded audio buffer (channel 0 is used).
 * @param {Object} [options] - Options
 * @param {number} [options.baseBlockSize=64] - Bucket size in samples at level 0.
 * @returns {Object} { baseBlockSize, sampleCount, sampleRate, levels }
 */
export function buildMinMaxPyramid(buffer, options = {}) {
  const baseBlockSize = Number.isFinite(options.baseBlockSize)
    && options.baseBlockSize > 0 ? Math.floor(options.baseBlockSize) : 64;
  const channelIndex = Number.isFinite(options.channelIndex)
    && options.channelIndex >= 0 ? Math.floor(options.channelIndex) : 0;
  const channelData = buffer.getChannelData(channelIndex);
  const sampleCount = channelData.length;
  const sampleRate = buffer.sampleRate;
  const levels = [];

  if (sampleCount === 0) {
    return { baseBlockSize, sampleCount: 0, sampleRate, levels: [] };
  }

  let blockSize = baseBlockSize;
  do {
    const bucketCount = Math.ceil(sampleCount / blockSize);
    const level = new Float32Array(bucketCount * 2);
    for (let b = 0; b < bucketCount; b += 1) {
      const start = b * blockSize;
      const end = Math.min(start + blockSize, sampleCount);
      let min = Infinity;
      let max = -Infinity;
      for (let i = start; i < end; i += 1) {
        const v = channelData[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (!Number.isFinite(min)) min = 0;
      if (!Number.isFinite(max)) max = 0;
      level[2 * b] = min;
      level[2 * b + 1] = max;
    }
    levels.push(level);
    blockSize *= 2;
  } while (blockSize <= sampleCount);

  return { baseBlockSize, sampleCount, sampleRate, levels };
}

/**
 * Pick the pyramid level whose bucket size is the smallest power-of-two
 * multiple of baseBlockSize that is >= samplesPerPixel. If samplesPerPixel is
 * below baseBlockSize, return null (read raw samples directly). If samplesPerPixel
 * exceeds the largest bucket, return the last level.
 * @param {Object} pyramid - Result of buildMinMaxPyramid.
 * @param {number} samplesPerPixel - Average samples per display pixel.
 * @returns {number|null} Level index, or null when raw samples should be used.
 */
export function getOptimalPyramidLevel(pyramid, samplesPerPixel) {
  if (!pyramid || !pyramid.levels || pyramid.levels.length === 0) return null;
  if (!Number.isFinite(samplesPerPixel) || samplesPerPixel <= 0) return null;
  if (samplesPerPixel < pyramid.baseBlockSize) return null;

  let best = pyramid.levels.length - 1;
  for (let k = 0; k < pyramid.levels.length; k += 1) {
    const bucketSize = pyramid.baseBlockSize * (2 ** k);
    if (bucketSize >= samplesPerPixel) {
      best = k;
      break;
    }
  }
  return best;
}

/**
 * Get the min/max gain over a sample range [startSample, endSample) using the
 * pyramid when possible, falling back to raw samples otherwise.
 * @param {Object} pyramid - Result of buildMinMaxPyramid.
 * @param {Float32Array} rawSamples - Raw channel 0 samples (used when pyramid
 *   cannot cover the range precisely).
 * @param {number} startSample - Inclusive start sample index.
 * @param {number} endSample - Exclusive end sample index.
 * @returns {{min: number, max: number}} or null when range is empty/invalid.
 */
export function getMinMaxFromPyramid(pyramid, rawSamples, startSample, endSample, levelIndex) {
  if (!pyramid || !pyramid.levels || pyramid.levels.length === 0) return null;
  if (!Number.isFinite(startSample) || !Number.isFinite(endSample)) return null;
  if (endSample <= startSample || startSample < 0 || endSample > pyramid.sampleCount)
    return null;

  const start = Math.floor(Math.max(0, startSample));
  const end = Math.min(Math.ceil(endSample), pyramid.sampleCount);
  if (end <= start) return null;

  // Use the provided level index when given, otherwise pick the best one.
  let level;
  let bestBucketSize;
  if (Number.isFinite(levelIndex) && levelIndex >= 0 && levelIndex < pyramid.levels.length) {
    level = pyramid.levels[levelIndex];
    bestBucketSize = pyramid.baseBlockSize * (2 ** levelIndex);
  } else {
    // Pick the level whose bucket size is the smallest multiple of baseBlockSize
    // that is >= the range size, so each bucket fully covers a sub-range.
    const rangeSize = end - start;
    let bestLevel = pyramid.levels.length - 1;
    bestBucketSize = pyramid.baseBlockSize * (2 ** (pyramid.levels.length - 1));
    for (let k = 0; k < pyramid.levels.length; k += 1) {
      const bucketSize = pyramid.baseBlockSize * (2 ** k);
      if (bucketSize >= rangeSize) {
        bestLevel = k;
        bestBucketSize = bucketSize;
        break;
      }
    }
    level = pyramid.levels[bestLevel];
  }
  const startBucket = Math.floor(start / bestBucketSize);
  const endBucket = Math.floor((end - 1) / bestBucketSize);

  let min = Infinity;
  let max = -Infinity;
  for (let b = startBucket; b <= endBucket; b += 1) {
    const vMin = level[2 * b];
    const vMax = level[2 * b + 1];
    if (vMin < min) min = vMin;
    if (vMax > max) max = vMax;
  }
  if (!Number.isFinite(min)) min = 0;
  if (!Number.isFinite(max)) max = 0;
  return { min, max };
}

// Cache of min/max pyramids per track, keyed by track name. Each entry keeps
// the buffer reference so that a replaced buffer (e.g. after non-destructive
// edits) invalidates and rebuilds the pyramid lazily on next draw.
const pyramidCache = new Map();

/**
 * Get (or build) the min/max pyramid for a track's buffer.
 * @param {string} name - Track name
 * @param {AudioBuffer} buffer - Current audio buffer for the track
 * @param {number} [channelIndex=0] - Channel index (0 = left/mono, 1 = right)
 * @returns {Object|null} Pyramid object or null when unavailable
 */
export function getPyramidForTrack(name, buffer, channelIndex = 0) {
  if (!buffer || !buffer.getChannelData || !Number.isFinite(buffer.sampleRate) || buffer.sampleRate <= 0 || !Number.isFinite(buffer.length) || buffer.length < 0) return null;
  const cached = pyramidCache.get(name);
  if (cached && cached.buffer === buffer) {
    const existing = cached.pyramids.get(channelIndex);
    if (existing) return existing;
    const pyramid = buildMinMaxPyramid(buffer, { channelIndex });
    cached.pyramids.set(channelIndex, pyramid);
    return pyramid;
  }
  if (cached) pyramidCache.delete(name);
  const pyramid = buildMinMaxPyramid(buffer, { channelIndex });
  pyramidCache.set(name, { buffer, pyramids: new Map([[channelIndex, pyramid]]) });
  return pyramid;
}

/**
 * Invalidate (remove) the cached pyramid for a track. The pyramid is rebuilt
 * lazily on the next drawWaveform call for that track.
 * @param {string} name - Track name
 */
export function invalidatePyramidForTrack(name) {
  pyramidCache.delete(name);
}

/**
 * Clear all cached pyramids (e.g. on project change / mixer teardown).
 */
export function clearAllPyramids() {
  pyramidCache.clear();
}

/**
 * Remove pyramid cache entries for tracks that are no longer active.
 * @param {Iterable<string>} activeNames - Set or array of track names still in use.
 */
export function prunePyramidCache(activeNames) {
  const active = new Set(activeNames);
  for (const name of pyramidCache.keys()) {
    if (!active.has(name)) pyramidCache.delete(name);
  }
}

