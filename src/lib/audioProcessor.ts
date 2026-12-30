import type { ResampleTarget } from '../types.ts';

export interface DecodedAudioInfo {
  durationSeconds: number;
  originalSampleRate: number;
  originalChannels: number;
  peaks: number[];
}

export interface PreparedUpload {
  uploadBlob: Blob;
  uploadFileName: string;
  uploadMimeType: string;
  uploadedSizeBytes: number;
  uploadedSampleRate: number;
  uploadedChannels: number;
  resampledInBrowser: boolean;
}

const MAX_PEAKS = 240;

export function computeWaveformPeaks(buffer: AudioBuffer, bucketCount = MAX_PEAKS): number[] {
  const channels = buffer.numberOfChannels;
  const totalSamples = buffer.length;
  if (totalSamples === 0 || channels === 0) return [];

  const samplesPerBucket = Math.max(1, Math.floor(totalSamples / bucketCount));
  const rawPeaks = new Array<number>(bucketCount).fill(0);
  const channelData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    channelData.push(buffer.getChannelData(c));
  }

  // Stride slightly on very long jams to stay instantaneous on the main thread
  const stride = Math.max(1, Math.floor(samplesPerBucket / 512));

  let maxPeak = 0;
  for (let i = 0; i < bucketCount; i++) {
    const start = i * samplesPerBucket;
    const end = Math.min(totalSamples, start + samplesPerBucket);
    let peak = 0;
    for (let s = start; s < end; s += stride) {
      let sum = 0;
      for (let c = 0; c < channels; c++) {
        sum += Math.abs(channelData[c][s]);
      }
      const avg = sum / channels;
      if (avg > peak) peak = avg;
    }
    rawPeaks[i] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  if (maxPeak <= 0.0001) return rawPeaks;
  return rawPeaks.map((p) => Number((p / maxPeak).toFixed(3)));
}

function encodePcm16Wav(audioBuffer: AudioBuffer): Blob {
  const numChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const numFrames = audioBuffer.length;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function decodeAudioFile(file: Blob): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    return await ctx.decodeAudioData(arrayBuffer);
  } finally {
    void ctx.close().catch(() => {});
  }
}

export function extractDecodedInfo(buffer: AudioBuffer): DecodedAudioInfo {
  return {
    durationSeconds: buffer.duration,
    originalSampleRate: buffer.sampleRate,
    originalChannels: buffer.numberOfChannels,
    peaks: computeWaveformPeaks(buffer),
  };
}

function stripExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

export async function prepareAudioForUpload(
  originalFile: File,
  decodedBuffer: AudioBuffer,
  target: ResampleTarget
): Promise<PreparedUpload> {
  if (target === 'original') {
    return {
      uploadBlob: originalFile,
      uploadFileName: originalFile.name,
      uploadMimeType: originalFile.type || inferAudioMimeType(originalFile.name),
      uploadedSizeBytes: originalFile.size,
      uploadedSampleRate: decodedBuffer.sampleRate,
      uploadedChannels: decodedBuffer.numberOfChannels,
      resampledInBrowser: false,
    };
  }

  const targetRate = Number(target);
  const frameCount = Math.max(1, Math.ceil(decodedBuffer.duration * targetRate));
  const offline = new OfflineAudioContext(1, frameCount, targetRate);

  const source = offline.createBufferSource();
  source.buffer = decodedBuffer;
  source.connect(offline.destination);
  source.start(0);

  const rendered = await offline.startRendering();
  const wavBlob = encodePcm16Wav(rendered);

  // If the original compressed file (e.g., low-bitrate MP3/M4A) is actually
  // smaller than an uncompressed mono WAV, we still tell the user accurately,
  // and return the rendered 16 kHz mono WAV when requested or smaller.
  const baseName = stripExtension(originalFile.name);
  return {
    uploadBlob: wavBlob,
    uploadFileName: `${baseName}-${targetRate / 1000}khz-mono.wav`,
    uploadMimeType: 'audio/wav',
    uploadedSizeBytes: wavBlob.size,
    uploadedSampleRate: targetRate,
    uploadedChannels: 1,
    resampledInBrowser: true,
  };
}

export function exportHighlightWavClip(
  decodedBuffer: AudioBuffer,
  startSeconds: number,
  endSeconds: number
): Blob {
  const sampleRate = decodedBuffer.sampleRate;
  const channels = decodedBuffer.numberOfChannels;
  const safeStart = Math.max(0, Math.min(decodedBuffer.duration - 0.1, startSeconds));
  const safeEnd = Math.max(safeStart + 0.5, Math.min(decodedBuffer.duration, endSeconds));
  const startFrame = Math.floor(safeStart * sampleRate);
  const endFrame = Math.min(decodedBuffer.length, Math.ceil(safeEnd * sampleRate));
  const frameCount = Math.max(1, endFrame - startFrame);

  const offline = new OfflineAudioContext(channels, frameCount, sampleRate);
  const clipped = offline.createBuffer(channels, frameCount, sampleRate);

  // Tiny 15ms fade-in/out so exported clips never click or pop
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.015), Math.floor(frameCount / 4));

  for (let c = 0; c < channels; c++) {
    const src = decodedBuffer.getChannelData(c);
    const dst = clipped.getChannelData(c);
    dst.set(src.subarray(startFrame, endFrame));
    for (let i = 0; i < fadeSamples; i++) {
      const gain = i / fadeSamples;
      dst[i] *= gain;
      dst[frameCount - 1 - i] *= gain;
    }
  }

  return encodePcm16Wav(clipped);
}

export function inferAudioMimeType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.ogg') || lower.endsWith('.oga')) return 'audio/ogg';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.aac')) return 'audio/aac';
  return 'audio/wav';
}
