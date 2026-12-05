const SAMPLE_RATE = 48_000;
const DURATION_SECONDS = 2;
const CHANNELS = 1;
const BITS_PER_SAMPLE = 16;
const FREQUENCY_HZ = 440;
const AMPLITUDE = 0.25;

export function createFakeMicWav() {
  const sampleCount = SAMPLE_RATE * DURATION_SECONDS;
  const bytesPerSample = BITS_PER_SAMPLE / 8;
  const dataLength = sampleCount * CHANNELS * bytesPerSample;
  const wav = Buffer.alloc(44 + dataLength);

  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + dataLength, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(CHANNELS, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * CHANNELS * bytesPerSample, 28);
  wav.writeUInt16LE(CHANNELS * bytesPerSample, 32);
  wav.writeUInt16LE(BITS_PER_SAMPLE, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(dataLength, 40);

  for (let index = 0; index < sampleCount; index += 1) {
    const sample = Math.round(
      Math.sin((2 * Math.PI * FREQUENCY_HZ * index) / SAMPLE_RATE) *
        AMPLITUDE *
        0x7fff,
    );
    wav.writeInt16LE(sample, 44 + index * bytesPerSample);
  }

  return wav;
}
