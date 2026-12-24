const MIN_ROUNDS = 200;

// Every random test loops over this: for (const round of rounds(ROUNDS)).
export function* rounds(count) {
  if (!(count >= MIN_ROUNDS)) throw new Error(`${count} rounds is below the minimum of ${MIN_ROUNDS}`);
  for (let round = 0; round < count; round += 1) yield round;
}

// Seeded random numbers (mulberry32): the same seed gives the same sequence on
// every machine, so a property that fails once fails every time.
export function createRandom(seed) {
  let state = seed >>> 0;

  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  }

  // Integer from min to max, both included.
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (items) => items[int(0, items.length - 1)];
  const string = (alphabet, maxLength) =>
    Array.from({ length: int(0, maxLength) }, () => pick(alphabet)).join('');

  return { int, pick, string };
}
