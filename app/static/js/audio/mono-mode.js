// Mode mono combiné : plie tous les canaux d'un buffer stéréo (ou multi-canal)
// en un seul canal (L + R) / 2 pour la lecture et le rendu waveform.
// Le mode stéréo est préservé quand monoMode est false (défaut).

const MONO_KEY = 'audiosplit.monoMode';

let monoMode = false;

/**
 * Retourne true si le mode mono combiné est activé.
 * @returns {boolean}
 */
export function isMonoMode() {
  return monoMode;
}

/**
 * Active ou désactive le mode mono combiné. L'état est persistant dans
 * localStorage pour survivre au rechargement de la page.
 * @param {boolean} enabled
 */
export function setMonoMode(enabled) {
  monoMode = Boolean(enabled);
  try {
    localStorage.setItem(MONO_KEY, String(monoMode));
  } catch (e) {
    // localStorage indisponible : l'état reste en mémoire uniquement.
  }
}

/**
 * Restaure le mode mono depuis le stockage local (appelé au chargement d'un
 * projet ou au démarrage de l'application).
 * @returns {boolean}
 */
export function loadMonoMode() {
  try {
    const value = localStorage.getItem(MONO_KEY);
    if (value !== null) monoMode = value === 'true';
  } catch (e) {
    // Ignore, garde la valeur par défaut false.
  }
  return monoMode;
}

/**
 * Calcule les données mono d'un buffer (moyenne des canaux).
 * - 1 canal : renvoie le canal 0 tel quel.
 * - 2 canaux : (L + R) / 2 par échantillon.
 * - >2 canaux : moyenne arithmétique de tous les canaux.
 * - buffer invalide ou sans getChannelData : null.
 * @param {AudioBuffer} buffer
 * @returns {Float32Array|null}
 */
export function getMonoData(buffer) {
  if (!buffer || typeof buffer.getChannelData !== 'function') return null;
  const channelCount = buffer.numberOfChannels || 0;
  if (channelCount < 1 || !Number.isFinite(buffer.sampleRate) || buffer.sampleRate <= 0) return null;
  const first = buffer.getChannelData(0);
  const length = first.length;
  if (channelCount === 1) return first;
  const mono = new Float32Array(length);
  for (let c = 0; c < channelCount; c += 1) {
    const data = buffer.getChannelData(c);
    const n = Math.min(data.length, length);
    for (let i = 0; i < n; i += 1) {
      mono[i] += data[i];
    }
  }
  const inv = 1 / channelCount;
  for (let i = 0; i < length; i += 1) {
    mono[i] *= inv;
  }
  return mono;
}

const monoBufferCache = new Map();

/**
 * Crée (et met en cache) un AudioBuffer mono à partir d'un buffer source.
 * Renvoie le buffer d'origine s'il est déjà mono ou si le contenu est invalide.
 * Le cache est keyé par référence de buffer ; il est vidé via clearMonoBufferCache.
 * @param {AudioContext} context
 * @param {AudioBuffer} buffer
 * @returns {AudioBuffer}
 */
export function getMonoBuffer(context, buffer) {
  if (!buffer || !context) return buffer;
  const cached = monoBufferCache.get(buffer);
  if (cached) return cached;
  const channelCount = buffer.numberOfChannels || 0;
  if (channelCount <= 1) {
    monoBufferCache.set(buffer, buffer);
    return buffer;
  }
  const monoData = getMonoData(buffer);
  if (!monoData) {
    monoBufferCache.set(buffer, buffer);
    return buffer;
  }
  const monoBuffer = context.createBuffer(1, monoData.length, buffer.sampleRate);
  const channel = monoBuffer.getChannelData(0);
  channel.set(monoData);
  monoBufferCache.set(buffer, monoBuffer);
  return monoBuffer;
}

/**
 * Vide le cache des buffers mono (ex. après un changement de projet).
 */
export function clearMonoBufferCache() {
  monoBufferCache.clear();
}
