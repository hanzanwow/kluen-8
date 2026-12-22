export const MIN_FREQ = 20;
export const MAX_FREQ = 20000;
export const MIN_DB = -90;
const SPAN = Math.log(MAX_FREQ / MIN_FREQ);

export const freqToX = (f: number, width: number) => (Math.log(f / MIN_FREQ) / SPAN) * width;
export const xToFreq = (x: number, width: number) => MIN_FREQ * Math.exp((x / width) * SPAN);
export const dbToY = (db: number, height: number) => (Math.min(1, Math.max(0, db / MIN_DB)) || 0) * height;
