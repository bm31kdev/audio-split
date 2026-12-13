// Lightweight dual-grain pitch shifting shared by the worklet and its tests.
export class DualDelayPitchShifter {
  constructor(sampleRate, channelCount = 2) {
    this.sampleRate = sampleRate;
    this.channelCount = Math.max(1, channelCount);
    this.range = Math.max(32, Math.round(sampleRate * 0.025));
    this.minimumDelay = Math.max(16, Math.round(sampleRate * 0.02));
    this.ringSize = this.minimumDelay + this.range + 512;
    this.rings = Array.from({ length: this.channelCount }, () => new Float32Array(this.ringSize));
    this.writeIndex = 0;
    this.phase = 0;
  }

  read(ring, delay) {
    const position = (this.writeIndex - delay + this.ringSize) % this.ringSize;
    const first = Math.floor(position);
    const next = (first + 1) % this.ringSize;
    const fraction = position - first;
    return ring[first] * (1 - fraction) + ring[next] * fraction;
  }

  process(inputChannels, outputChannels, semitones) {
    const frameCount = outputChannels[0]?.length || 0;
    if (!frameCount) return;
    const boundedSemitones = Math.max(-12, Math.min(12, Number(semitones) || 0));
    const ratio = 2 ** (boundedSemitones / 12);
    const phaseStep = Math.abs(1 - ratio) / this.range;
    for (let frame = 0; frame < frameCount; frame += 1) {
      for (let channel = 0; channel < outputChannels.length; channel += 1) {
        const input = inputChannels[Math.min(channel, inputChannels.length - 1)];
        const ring = this.rings[Math.min(channel, this.rings.length - 1)];
        const sample = input?.[frame] || 0;
        ring[this.writeIndex] = sample;
        const phaseA = this.phase;
        const phaseB = (phaseA + 0.5) % 1;
        const direction = ratio >= 1 ? -1 : 1;
        const delayA = this.minimumDelay + (direction < 0 ? 1 - phaseA : phaseA) * this.range;
        const delayB = this.minimumDelay + (direction < 0 ? 1 - phaseB : phaseB) * this.range;
        const weightA = 0.5 - 0.5 * Math.cos(phaseA * Math.PI * 2);
        const weightB = 0.5 - 0.5 * Math.cos(phaseB * Math.PI * 2);
        outputChannels[channel][frame] = this.read(ring, delayA) * weightA + this.read(ring, delayB) * weightB;
      }
      this.phase = (this.phase + phaseStep) % 1;
      this.writeIndex = (this.writeIndex + 1) % this.ringSize;
    }
  }
}
