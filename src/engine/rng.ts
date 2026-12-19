/**
 * Deterministic seedable pseudo-random number generator (Mulberry32).
 * Produces uniform floats in `[0, 1)` so battles and tests are 100% reproducible.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a non-zero 32-bit unsigned integer seed for new battles.
 */
export function generateBattleSeed(): number {
  const raw = Math.floor(Math.random() * 0xfffffffe) + 1;
  return raw >>> 0;
}
