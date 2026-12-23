// Shared maps keep timeline editing and rendering in sync across modules.
export const timelineSelections = new Map();
export const timelineBaseBuffers = new Map();
export const timelineSilenceRanges = new Map();
export const timelineFades = new Map();
export const timelineCutMarkers = new Map();
export const timelineSplits = new Map();
export const timelineCrossfades = new Map();
export const timelineNamedMarkers = new Map();
export const timelineLoopMarkers = new Map();
let nextId = 1;
export function nextTimelineEditId() { return nextId++; }
