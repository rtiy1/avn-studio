import type { AudioResult } from '../types.js';

/**
 * WAV（RIFF/PCM16）编码工具：mock 适配器生成合法静音音频，
 * 宿主侧把 AudioResult 转 data-url 落入素材库时也复用这里的 base64 编码。
 */

/** 16-bit PCM 采样 → 完整 WAV 字节（44 字节 RIFF 头 + data） */
export function encodeWavPcm16(samples: Int16Array, sampleRate: number): ArrayBuffer {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt 块大小
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // 单声道
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // 字节率
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // 位深
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i]!, true);
  return buffer;
}

/** 生成指定时长的静音 WAV（mock 配音占位） */
export function silentWav(durationMs: number, sampleRate = 8000): ArrayBuffer {
  const samples = new Int16Array(Math.max(1, Math.round((sampleRate * durationMs) / 1000)));
  return encodeWavPcm16(samples, sampleRate);
}

/** 字节 → base64（浏览器/Node 通用，不依赖 Buffer） */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000; // 分块避免 apply 参数过长
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** AudioResult → data-url（素材库统一存 data-url） */
export function audioResultToDataUrl(result: AudioResult): string {
  return `data:${result.mime};base64,${bytesToBase64(new Uint8Array(result.audio))}`;
}
