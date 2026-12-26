// A mass as text to edit: grams for light parts, as in the 3D labels, but with all its digits.

export const massText = (kg) => (!(kg > 0) ? '' : kg < 0.1 ? `${+(kg * 1000).toPrecision(8)} g` : `${+kg.toPrecision(8)} kg`);

/** What was typed, in kg, or null if it isn't a mass above 0. Without a unit it's in the one that was there (`before`), or else kg. */
export function parseMass(text, before = '') {
  const m = text.trim().replace(',', '.').match(/^(\d*\.?\d+(?:e[+-]?\d+)?|\d+\.)\s*(kg|g)?$/i);
  if (!m || !(Number(m[1]) > 0)) return null;
  const unit = m[2]?.toLowerCase() || (before.endsWith(' g') ? 'g' : 'kg');
  return +(unit === 'g' ? Number(m[1]) / 1000 : Number(m[1])).toPrecision(8);
}
