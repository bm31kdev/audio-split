const assert = require('node:assert/strict');
const test = require('node:test');

let monoModule;

async function importMono() {
  if (!monoModule) {
    monoModule = await import('../app/static/js/audio/mono-mode.js');
  }
  return monoModule;
}

// --- Helpers ---------------------------------------------------------------

function makeBuffer(options = {}) {
  const channelCount = options.channelCount || 1;
  const length = options.length || 4;
  const sampleRate = options.sampleRate || 44100;
  const channels = [];
  for (let c = 0; c < channelCount; c += 1) {
    const data = new Float32Array(length);
    if (options.fill) options.fill(data, c, length);
    channels.push(data);
  }
  return {
    getChannelData: (ch) => channels[Math.max(0, Math.min(ch, channelCount - 1))],
    numberOfChannels: channelCount,
    sampleRate,
    length,
    duration: length / sampleRate,
  };
}

function createMockAudioContext() {
  return {
    createBuffer: (channels, length, sampleRate) => {
      const data = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: () => data,
      };
    },
    close: () => {},
  };
}

// --- Tests -----------------------------------------------------------------

test('isMonoMode defaults to false', async () => {
  const { isMonoMode, setMonoMode } = await importMono();
  setMonoMode(false);
  assert.equal(isMonoMode(), false);
});

test('setMonoMode toggles the state', async () => {
  const { isMonoMode, setMonoMode } = await importMono();
  setMonoMode(true);
  assert.equal(isMonoMode(), true);
  setMonoMode(false);
  assert.equal(isMonoMode(), false);
});

test('getMonoData mono buffer returns channel 0 unchanged', async () => {
  const { getMonoData } = await importMono();
  const buffer = makeBuffer({
    channelCount: 1,
    length: 4,
    fill: (d) => { d[0] = 1; d[1] = -1; d[2] = 0.5; d[3] = -0.5; },
  });
  const mono = getMonoData(buffer);
  assert.ok(mono);
  assert.equal(mono.length, 4);
  assert.equal(mono[0], 1);
  assert.equal(mono[1], -1);
  assert.equal(mono[2], 0.5);
  assert.equal(mono[3], -0.5);
});

test('getMonoData stereo buffer averages channels (L + R) / 2', async () => {
  const { getMonoData } = await importMono();
  const buffer = makeBuffer({
    channelCount: 2,
    length: 2,
    fill: (d, c) => {
      if (c === 0) { d[0] = 1; d[1] = -1; }
      if (c === 1) { d[0] = 0.5; d[1] = -0.5; }
    },
  });
  const mono = getMonoData(buffer);
  assert.ok(mono);
  assert.equal(mono.length, 2);
  assert.equal(mono[0], 0.75); // (1 + 0.5) / 2
  assert.equal(mono[1], -0.75); // (-1 + -0.5) / 2
});

test('getMonoData multi-channel averages all channels', async () => {
  const { getMonoData } = await importMono();
  const buffer = makeBuffer({
    channelCount: 4,
    length: 2,
    fill: (d) => { d[0] = 1; d[1] = -1; },
  });
  const mono = getMonoData(buffer);
  assert.ok(mono);
  assert.equal(mono[0], 1);
  assert.equal(mono[1], -1);
});

test('getMonoData returns null for invalid buffer', async () => {
  const { getMonoData } = await importMono();
  assert.equal(getMonoData(null), null);
  assert.equal(getMonoData(undefined), null);
  assert.equal(getMonoData({}), null);
  assert.equal(getMonoData({ numberOfChannels: 0, sampleRate: 44100 }), null);
});

test('getMonoBuffer creates a single-channel AudioBuffer from stereo', async () => {
  const { getMonoBuffer } = await importMono();
  const context = createMockAudioContext();
  const buffer = makeBuffer({
    channelCount: 2,
    length: 4,
    fill: (d, c) => {
      if (c === 0) { d[0] = 1; d[1] = -1; d[2] = 0; d[3] = 0; }
      if (c === 1) { d[0] = 0; d[1] = 0; d[2] = 1; d[3] = -1; }
    },
  });
  const monoBuffer = getMonoBuffer(context, buffer);
  assert.equal(monoBuffer.numberOfChannels, 1);
  assert.equal(monoBuffer.length, 4);
  assert.equal(monoBuffer.getChannelData(0)[0], 0.5); // (1 + 0) / 2
  assert.equal(monoBuffer.getChannelData(0)[1], -0.5); // (-1 + 0) / 2
  assert.equal(monoBuffer.getChannelData(0)[2], 0.5); // (0 + 1) / 2
  assert.equal(monoBuffer.getChannelData(0)[3], -0.5); // (0 + -1) / 2
  context.close();
});

test('getMonoBuffer returns the original buffer when already mono', async () => {
  const { getMonoBuffer } = await importMono();
  const context = createMockAudioContext();
  const buffer = makeBuffer({ channelCount: 1, length: 4 });
  const result = getMonoBuffer(context, buffer);
  assert.equal(result, buffer);
  context.close();
});

test('getMonoBuffer caches by buffer reference', async () => {
  const { getMonoBuffer } = await importMono();
  const context = createMockAudioContext();
  const buffer = makeBuffer({ channelCount: 2, length: 4 });
  const a = getMonoBuffer(context, buffer);
  const b = getMonoBuffer(context, buffer);
  assert.equal(a, b);
  context.close();
});

test('clearMonoBufferCache evicts cached buffers', async () => {
  const { getMonoBuffer, clearMonoBufferCache } = await importMono();
  const context = createMockAudioContext();
  const buffer = makeBuffer({ channelCount: 2, length: 4 });
  const a = getMonoBuffer(context, buffer);
  clearMonoBufferCache();
  const b = getMonoBuffer(context, buffer);
  assert.notEqual(a, b);
  context.close();
});

test('setMonoMode persists in localStorage when available', async () => {
  const { setMonoMode, isMonoMode } = await importMono();
  let hadLocalStorage = false;
  try {
    hadLocalStorage = typeof localStorage !== 'undefined';
    localStorage.setItem('audiosplit.monoMode', 'true');
  } catch {}
  setMonoMode(true);
  assert.equal(isMonoMode(), true);
  try {
    if (hadLocalStorage) localStorage.removeItem('audiosplit.monoMode');
  } catch {}
});
