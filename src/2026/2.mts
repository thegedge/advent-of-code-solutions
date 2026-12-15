const INDEXES = {
  r: 0,
  o: 1,
  y: 2,
  g: 3,
  b: 4,
  v: 5,
};

type Key = keyof typeof INDEXES;

// We subtract 6 to ensure a negative number. In JS, the modulo operator will keep a negative value
// negative, so when we add 6 at the end we will have the actual distance. We do it this way to
// ensure the value is 6 when `a === b`
const distance = (a: Key, b: Key) => ((INDEXES[b] - INDEXES[a] - 6) % 6) + 6;

export const inputMapper = (input: string) => {
  return input.split("") as Key[];
};

export const solvePart1 = (input: ReturnType<typeof inputMapper>) => {
  let prev: Key = "r";
  return input.reduce((totalDistance, v) => {
    const delta = distance(prev, v);
    prev = v;
    return totalDistance + delta;
  }, 0);
};

export const solvePart2 = (input: ReturnType<typeof inputMapper>) => {
  // Greedy: rearrange the puzzle so we always take the largest step, starting from "r"
  input.sort((a, b) => distance("r", b) - distance("r", a));

  return solvePart1(input);
};
