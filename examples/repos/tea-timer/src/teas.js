/** Minutes in the pot. */
export const teas = { black: 4, green: 2, white: 3, oolong: 5, peppermint: 8 };

/** When the tea is ready, for a pot filled at `from` (milliseconds). Null for a tea nobody knows. */
export function readyAt(tea, from) {
  const minutes = Object.hasOwn(teas, tea) ? teas[tea] : null;
  return minutes === null ? null : from + minutes * 60_000;
}
