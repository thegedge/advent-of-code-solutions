export const inputMapper = (input: string) => {
  return input.split("\n").map((row) => row.split("").map((v) => v === "#"));
};

export const solvePart1 = (input: ReturnType<typeof inputMapper>) => {
  let sum = 0;
  for (let n = 1; n <= input.length - 1; ++n) {
    const max = input.length - n;
    for (let row = 0; row < max; ++row) {
      for (let col = 0; col < max; ++col) {
        if (
          input[row][col] &&
          input[row][col + n] &&
          input[row + n][col] &&
          input[row + n][col + n]
        ) {
          sum += 1;
        }
      }
    }
  }
  return sum;
};

export const solvePart2 = (input: ReturnType<typeof inputMapper>) => {
  let sum = 0;
  for (let n = 1; n <= input.length - 1; ++n) {
    const max = input.length - n;
    for (let row = 0; row < max; ++row) {
      for (let col = 0; col < max; ++col) {
        for (let rotation = 0; rotation < n; ++rotation) {
          if (
            input[row][col + rotation] &&
            input[row + rotation][col + n] &&
            input[row + n - rotation][col] &&
            input[row + n][col + n - rotation]
          ) {
            sum += 1;
          }
        }
      }
    }
  }
  return sum;
};
