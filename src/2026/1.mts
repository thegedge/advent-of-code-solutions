import { countBy } from "lodash-es";

export const inputMapper = (input: string) => {
  return input
    .trim()
    .split("\n")
    .map((v) => BigInt(v));
};

export const solvePart1 = (input: ReturnType<typeof inputMapper>) => {
  const counts = Object.entries(countBy(input)) as unknown as [
    bigint,
    number,
  ][];
  const sorted = counts.toSorted((a, b) => b[1] - a[1]);
  return sorted[0][0] * sorted[1][0] * sorted[2][0];
};

export const solvePart2 = (input: ReturnType<typeof inputMapper>) => {
  const counts = Object.entries(countBy(input)) as unknown as [
    bigint,
    number,
  ][];
  const sorted = counts.toSorted((a, b) => a[1] - b[1]);
  return sorted[0][0] * sorted[1][0] * sorted[2][0];
};
