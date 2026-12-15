import { $, tracks, effectsByTrack, automationByTrack, clearTimelineCutMarkers, stop } from '../audio-engine.js?v=structure-20261215-1';
import { setSmoothingOptions } from './smoothing-state.js';

export function createMixerReset({ state, deps }) {
  const { undoHistory, updateStudioProjectButton, setTransformInputs } = deps;

  function clearMixerForReplacement() {
    stop();
    clearTimelineCutMarkers();
    undoHistory.reset();
    Object.keys(tracks).forEach(name => delete tracks[name]);
    Object.keys(effectsByTrack).forEach(name => delete effectsByTrack[name]);
    Object.keys(automationByTrack).forEach(name => delete automationByTrack[name]);
    setSmoothingOptions({});
    state.projectServerUnavailable = false;
    state.autosaveRetryDelay = 10_000;
    state.nextAutosaveAt = 0;
    state.currentJobId = null;
    state.activeProjectId = null;
    updateStudioProjectButton();
    state.projectDirty = false;
    state.currentMixTransform = { tempoRatio: 1, pitchSemitones: 0, sourceBpm: null, targetBpm: null };
    state.renderedTransform = { ...state.currentMixTransform };
    setTransformInputs(state.currentMixTransform);
    $('#mixer').classList.add('hidden');
    $('#transformPanel').classList.add('hidden');
    state.transformModal?.close();
    $('#tracks').replaceChildren();
    $('#exportButton').disabled = true;
  }

  return { clearMixerForReplacement };
}
