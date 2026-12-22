const DIGITS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];

/** Which bars of a three-place seven-segment display are lit. */
export function litSegments(value: number | null): string[] {
  const text = value === null ? '' : String(Math.round(value));
  return [...text.padStart(3)].map((ch) => (ch === ' ' ? '' : DIGITS[Number(ch)]));
}
