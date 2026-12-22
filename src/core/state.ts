import { STEPS } from './scheduler';

export const WAVES = ['sine', 'triangle', 'sawtooth', 'square'] as const;
export type Wave = (typeof WAVES)[number];

/** min, max, default. */
export const RANGES = {
  detune: [0, 50, 9], width: [0, 1, 0.6],
  cutoff: [60, 18000, 5200], resonance: [0, 18, 3],
  attack: [0.002, 2, 0.008], decay: [0.02, 2, 0.35], sustain: [0, 1, 0.45], release: [0.02, 4, 0.4],
  delay: [0, 0.8, 0.2], reverb: [0, 1, 0.22],
  tempo: [50, 200, 108], synth: [0, 1, 0.8], volume: [0, 1, 0.7],
} as const satisfies Record<string, readonly [number, number, number]>;

export type NumParam = keyof typeof RANGES;
export type Params = Record<NumParam, number> & { oscA: Wave; oscB: Wave };
export interface State { params: Params; pattern: number[][] }

export const ROLL_LOW = 48;
export const ROLL_HIGH = 71;

const DEMO = [[48, 60, 64, 67], [], [67], [], [55], [60], [64], [], [57, 60, 64], [], [69], [], [53, 65], [60], [69], [67]];
const nums = Object.fromEntries(Object.entries(RANGES).map(([k, r]) => [k, r[2]])) as Record<NumParam, number>;

export const DEFAULT_STATE: State = { params: { ...nums, oscA: 'sawtooth', oscB: 'sawtooth' }, pattern: DEMO };

/** Reads saved JSON without trusting it: bad values fall back to defaults, numbers are clamped. */
export function parseState(json: string | null): State {
  let raw: any = null;
  try { raw = JSON.parse(json ?? 'null'); } catch { /* broken save: use defaults */ }
  const params: Params = { ...DEFAULT_STATE.params };
  for (const key of Object.keys(RANGES) as NumParam[]) {
    const v = raw?.params?.[key];
    const [min, max] = RANGES[key];
    if (Number.isFinite(v)) params[key] = Math.min(max, Math.max(min, v));
  }
  for (const key of ['oscA', 'oscB'] as const) {
    if (WAVES.includes(raw?.params?.[key])) params[key] = raw.params[key];
  }
  const saved = Array.isArray(raw?.pattern) ? raw.pattern : DEFAULT_STATE.pattern;
  const pattern = Array.from({ length: STEPS }, (_, i) => {
    const notes: unknown[] = Array.isArray(saved[i]) ? saved[i] : [];
    return [...new Set(notes)].filter((n): n is number => Number.isInteger(n) && (n as number) >= ROLL_LOW && (n as number) <= ROLL_HIGH);
  });
  return { params, pattern };
}

type Sound = Omit<Params, 'tempo' | 'synth' | 'volume'>;
export const PRESETS: Record<string, Sound> = {
  'glass saw': { oscA: 'sawtooth', oscB: 'sawtooth', detune: 9, width: 0.6, cutoff: 5200, resonance: 3, attack: 0.008, decay: 0.35, sustain: 0.45, release: 0.4, delay: 0.2, reverb: 0.22 },
  'slow tide': { oscA: 'triangle', oscB: 'sawtooth', detune: 14, width: 1, cutoff: 1400, resonance: 2, attack: 0.6, decay: 0.9, sustain: 0.75, release: 1.6, delay: 0.25, reverb: 0.6 },
  'hollow reed': { oscA: 'square', oscB: 'triangle', detune: 4, width: 0.35, cutoff: 2100, resonance: 5, attack: 0.04, decay: 0.3, sustain: 0.7, release: 0.2, delay: 0.1, reverb: 0.18 },
  'rubber pluck': { oscA: 'sawtooth', oscB: 'square', detune: 6, width: 0.45, cutoff: 1100, resonance: 11, attack: 0.002, decay: 0.18, sustain: 0, release: 0.15, delay: 0.35, reverb: 0.12 },
  'pure tone': { oscA: 'sine', oscB: 'sine', detune: 0, width: 0, cutoff: 18000, resonance: 0, attack: 0.02, decay: 0.2, sustain: 0.8, release: 0.3, delay: 0, reverb: 0 },
  'wide orbit': { oscA: 'sine', oscB: 'triangle', detune: 32, width: 1, cutoff: 7000, resonance: 1, attack: 0.05, decay: 0.8, sustain: 0.5, release: 1, delay: 0.4, reverb: 0.45 },
};
