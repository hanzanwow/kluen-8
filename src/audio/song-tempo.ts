import { songTempo } from '../core/tempo';
import workletUrl from './beat-worklet.js?url&no-inline';

const RATE = 24000; // enough for finding beats, at half the memory

/** Reads a whole file faster than real time. Null when it has no steady beat; throws when it cannot be decoded. */
export async function measureSong(file: File): Promise<number | null> {
  const song = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
  const ctx = new OfflineAudioContext(1, song.length, RATE);
  await ctx.audioWorklet.addModule(workletUrl);
  const node = new AudioWorkletNode(ctx, 'beat');
  const low: number[] = [], high: number[] = [];
  const expected = Math.floor(song.length / (RATE / 10)) * 10; // the worklet reports ten frames at a time
  const complete = new Promise<void>((resolve) => {
    if (!expected) resolve();
    node.port.onmessage = (e: MessageEvent<number[]>) => {
      for (let i = 0; i < e.data.length; i += 2) {
        low.push(e.data[i]);
        high.push(e.data[i + 1]);
      }
      if (low.length >= expected) resolve();
    };
  });
  const source = new AudioBufferSourceNode(ctx, { buffer: song });
  source.connect(node).connect(ctx.destination);
  source.start();
  await ctx.startRendering();
  await Promise.race([complete, new Promise((resolve) => setTimeout(resolve, 2000))]); // reports may trail the rendering
  return songTempo(Float32Array.from(low), Float32Array.from(high), 100);
}
