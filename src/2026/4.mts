import { range, sumOf } from "../utils/collections.mts";

export const inputMapper = (input: string) => {
  return input.split("\n");
};

const valid = (input: string, start: number, size: number) => {
  let char = input[start];
  for (let k = start; k < input.length; k += size) {
    if (char === "?") {
      char = input[k];
    } else if (input[k] !== char && input[k] !== "?") {
      return false;
    }
  }

  return true;
};

const minInstructions = (input: string) => {
  for (let n = 1; n < input.length; ++n) {
    if (range(n).every((offset) => valid(input, offset, n))) {
      return n;
    }
  }

  return input.length;
};

export const solvePart1 = (input: ReturnType<typeof inputMapper>) => {
  return sumOf(input, (v) => minInstructions(v));
};

export const solvePart2 = (input: ReturnType<typeof inputMapper>) => {
  return minInstructions(input.join(""));
};
