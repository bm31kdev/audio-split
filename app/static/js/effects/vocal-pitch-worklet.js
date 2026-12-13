import { DualDelayPitchShifter } from './pitch-shifter-core.mjs';

class AudioSplitVocalPitchProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'semitones', defaultValue: 7, minValue: -12, maxValue: 12, automationRate: 'k-rate' }];
  }

  constructor() {
    super();
    this.shifter = new DualDelayPitchShifter(sampleRate, 2);
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0] || [];
    const output = outputs[0] || [];
    this.shifter.process(input, output, parameters.semitones[0]);
    return true;
  }
}

registerProcessor('audiosplit-vocal-pitch', AudioSplitVocalPitchProcessor);
