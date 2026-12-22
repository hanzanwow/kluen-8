import type { TempoReading } from '../audio/tempo-meter';
import { litSegments } from '../core/segments';

// Bars of one digit in a 20 x 36 box.
const BARS: Record<string, string> = {
  a: 'M4 0H16L13 4H7z', g: 'M5 16H15L16 18 15 20H5L4 18z', d: 'M7 32H13L16 36H4z',
  f: 'M0 2 4 6V14L1.5 17H0z', b: 'M20 2 16 6V14L18.5 17H20z', e: 'M0 34 4 30V22L1.5 19H0z', c: 'M20 34 16 30V22L18.5 19H20z',
};
const NOTES = { off: '', reading: 'กำลังอ่านเพลง', listening: 'กำลังฟัง', unclear: 'จังหวะไม่ชัด' };

/** A small digital display. The number is also there as text for screen readers. */
export function createTempoDisplay(id: string) {
  const box = document.getElementById(id)!;
  const digit = (i: number) =>
    `<g transform="translate(${i * 27})">${Object.entries(BARS).map(([name, d]) => `<path data-bar="${i}${name}" d="${d}"/>`).join('')}</g>`;
  box.innerHTML = `<div class="lcd-head"><span>tempo</span><small></small></div>
    <div class="lcd-row"><svg viewBox="-1 -1 82 38" aria-hidden="true"><g transform="translate(6) skewX(-8)">${[0, 1, 2].map(digit).join('')}</g></svg>
    <output id="${id}-bpm"></output><span>bpm</span></div>`;
  const note = box.querySelector('small')!, output = box.querySelector('output')!;
  const show = (reading: TempoReading | 'reading') => {
    const value = typeof reading === 'number' ? Math.round(reading) : null;
    output.textContent = value === null ? '--' : String(value);
    note.textContent = typeof reading === 'number' ? '' : NOTES[reading];
    litSegments(value).forEach((lit, i) => {
      for (const name of Object.keys(BARS)) box.querySelector(`[data-bar="${i}${name}"]`)!.classList.toggle('lit', lit.includes(name));
    });
  };
  show('off');
  return show;
}
