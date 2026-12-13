import test from 'node:test';
import assert from 'node:assert/strict';
import { DualDelayPitchShifter } from '../app/static/js/effects/pitch-shifter-core.mjs';

function renderSine(semitones, frequency = 440, sampleRate = 48_000) {
  const length = sampleRate;
  const inputLeft = new Float32Array(length);
  const inputRight = new Float32Array(length);
  const outputLeft = new Float32Array(length);
  const outputRight = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const sample = Math.sin(2 * Math.PI * frequency * index / sampleRate);
    inputLeft[index] = sample;
    inputRight[index] = sample * 0.5;
  }
  const shifter = new DualDelayPitchShifter(sampleRate, 2);
  for (let offset = 0; offset < length; offset += 128) {
    const end = Math.min(length, offset + 128);
    shifter.process(
      [inputLeft.subarray(offset, end), inputRight.subarray(offset, end)],
      [outputLeft.subarray(offset, end), outputRight.subarray(offset, end)],
      semitones,
    );
  }
  return { outputLeft, outputRight, sampleRate };
}

function estimateFrequency(samples, sampleRate) {
  const start = Math.floor(sampleRate * 0.25);
  let crossings = 0;
  for (let index = start; index < samples.length - 1; index += 1) {
    if (samples[index] <= 0 && samples[index + 1] > 0) crossings += 1;
  }
  return crossings / ((samples.length - start) / sampleRate);
}

test('vocal pitch processor raises the voice by seven semitones', () => {
  const rendered = renderSine(7);
  const expected = 440 * 2 ** (7 / 12);
  const actual = estimateFrequency(rendered.outputLeft, rendered.sampleRate);
  assert.ok(Math.abs(actual - expected) / expected < 0.08, `${actual} Hz should be near ${expected} Hz`);
});

test('vocal pitch processor lowers the voice by seven semitones', () => {
  const rendered = renderSine(-7);
  const expected = 440 * 2 ** (-7 / 12);
  const actual = estimateFrequency(rendered.outputLeft, rendered.sampleRate);
  assert.ok(Math.abs(actual - expected) / expected < 0.08, `${actual} Hz should be near ${expected} Hz`);
});

test('vocal pitch processor preserves separate stereo channels', () => {
  const rendered = renderSine(7);
  const leftRms = Math.sqrt(rendered.outputLeft.reduce((sum, value) => sum + value ** 2, 0) / rendered.outputLeft.length);
  const rightRms = Math.sqrt(rendered.outputRight.reduce((sum, value) => sum + value ** 2, 0) / rendered.outputRight.length);
  assert.ok(leftRms > 0.1);
  assert.ok(Math.abs(rightRms / leftRms - 0.5) < 0.08);
});
