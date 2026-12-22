/** Physical key positions, so playing works on a Thai layout too. */
export const KEY_CODES = [
  'KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ',
  'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon',
];
const NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];

export const octaveStart = (octave: number) => (octave + 1) * 12;

export function noteForCode(code: string, octave: number): number | null {
  const i = KEY_CODES.indexOf(code);
  return i < 0 ? null : octaveStart(octave) + i;
}
export const noteToFreq = (note: number) => 440 * 2 ** ((note - 69) / 12);
export const noteName = (note: number) => NAMES[note % 12] + (Math.floor(note / 12) - 1);
export const isBlack = (note: number) => NAMES[note % 12].length > 1;
