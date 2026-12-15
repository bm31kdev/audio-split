import { tracks, automationByTrack, effectDefaults, effectsByTrack, saturationTarget, widthTarget, markProjectDirty } from '../audio-engine.js?v=structure-20261215-1';
import { effectCatalog, effectIsAvailable } from '../effects/catalog.js';
import { trackHasEffect } from './track-audio.js';
import { refreshAutomation } from './automation-editor.js';
import { generateCurveTemplatePoints } from '../pan-curves.js';
export const automationRanges = {
  pan: [-100, 100], volume: [0, 200], saturation: [0, 200], bassBoost: [0, 200], compressor: [0, 200],
  eqLow: [-12, 12], eqMid: [-12, 12], eqHigh: [-12, 12], reverb: [0, 200], delay: [0, 200],
  vocalHighEcho: [0, 100], vocalLowEcho: [0, 100],
  highPass: [0, 200], lowPass: [0, 200], width: [0, 200], ducking: [0, 200], chorus: [0, 200],
  flanger: [0, 200], phaser: [0, 200], tremolo: [0, 200], bitcrusher: [0, 200], gate: [0, 200],
  deEsser: [0, 200], limiter: [0, 200], exciter: [0, 200],
};
export function generateAutomationCurvePoints(name, preset, lane = 'pan') {
  const duration = tracks[name]?.duration;
  const template = generateCurveTemplatePoints(preset, duration);
  if (!template) return null;
  if (lane === 'pan') return template;
  const range = automationRanges[lane];
  if (!range) return null;
  const [min, max] = range;
  return template.map(point => ({
    time: point.time,
    value: Math.round((min + ((point.pan + 100) / 200) * (max - min)) * 10) / 10,
  }));
}
const effectAutomationLanes = {
  eq: ['eqLow', 'eqMid', 'eqHigh'], filters: ['highPass', 'lowPass'],
  compressor: ['compressor'], reverb: ['reverb'], delay: ['delay'], width: ['width'], ducking: ['ducking'],
  saturation: ['saturation'], bassBoost: ['bassBoost'], chorus: ['chorus'], flanger: ['flanger'], phaser: ['phaser'],
  vocalHighEcho: ['vocalHighEcho'], vocalLowEcho: ['vocalLowEcho'],
  tremolo: ['tremolo'], bitcrusher: ['bitcrusher'], gate: ['gate'], deEsser: ['deEsser'], limiter: ['limiter'], exciter: ['exciter'],
};
const automationLaneEffect = Object.fromEntries(Object.entries(effectAutomationLanes).flatMap(([effect, lanes]) => lanes.map(lane => [lane, effect])));
export function automationLanesForTrack(name) {
  return ['pan', 'volume', ...(automationByTrack[name]?.activeEffects || []).flatMap(effect => effectAutomationLanes[effect] || [])];
}
export function automationBaseValue(name, lane) {
  if (lane === 'pan') return 0;
  if (lane === 'volume') return Number(document.querySelector(`[data-control="${name}"][data-param="volume"]`)?.value ?? 100);
  return Number(effectsByTrack[name]?.[lane] ?? (lane === 'width' ? 100 : 0));
}
export function automationPointsFor(name, lane, duration = tracks[name]?.duration || 0) {
  const state = automationByTrack[name];
  if (lane === 'pan') return state.points;
  state.lanes ||= {};
  state.lanes[lane] ||= [{ time: 0, value: automationBaseValue(name, lane) }, { time: duration, value: automationBaseValue(name, lane) }];
  return state.lanes[lane];
}
export function ensureAutomation(name, duration) {
  const state = automationByTrack[name] ||= {};
  Object.assign(state, { points: [{ time: 0, pan: 0 }, { time: duration, pan: 0 }], selected: 0, activeLane: 'pan', activeEffects: [], lanes: {} });
}
export function activateTrackEffect(name, key) {
  if (!trackHasEffect(key, name)) return false;
  const state = automationByTrack[name];
  if (!state) return false;
  state.activeEffects ||= [];
  if (!state.activeEffects.includes(key)) state.activeEffects.push(key);
  const values = effectsByTrack[name] ||= { ...effectDefaults };
  const defaults = { saturation: 16, bassBoost: 24, compressor: 20, eqLow: 2, eqMid: 0, eqHigh: 0, highPass: 2, lowPass: 0, reverb: 18, delay: 18, vocalHighEcho: 40, vocalLowEcho: 40, width: 130, ducking: 20, chorus: 18, flanger: 18, phaser: 18, tremolo: 18, bitcrusher: 18, gate: 18, deEsser: 18, limiter: 18, exciter: 18 };
  for (const lane of effectAutomationLanes[key] || []) {
    if (!values[lane] && lane !== 'width') values[lane] = defaults[lane] ?? 18;
    const points = automationPointsFor(name, lane);
    if (!points.length) points.push({ time: 0, value: values[lane] }, { time: tracks[name].duration, value: values[lane] });
  }
  state.activeLane = (effectAutomationLanes[key] || [])[0] || 'pan';
  refreshAutomation(name);
  markProjectDirty();
  return true;
}
export function removeTrackEffect(name, lane) {
  const effect = automationLaneEffect[lane];
  const state = automationByTrack[name];
  const values = effectsByTrack[name];
  if (!effect || !state || !state.activeEffects?.includes(effect)) return false;
  state.activeEffects = state.activeEffects.filter(active => active !== effect);
  for (const effectLane of effectAutomationLanes[effect] || []) {
    if (values) values[effectLane] = effectDefaults[effectLane];
    if (state.lanes) delete state.lanes[effectLane];
  }
  state.activeLane = 'pan';
  state.selected = 0;
  refreshAutomation(name);
  markProjectDirty();
  return true;
}
