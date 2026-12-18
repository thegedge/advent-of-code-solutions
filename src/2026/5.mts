import { sum } from "lodash-es";

type ButtonPress = (s: string) => string;

export const inputMapper = (input: string): ButtonPress[] => {
  const values = input.matchAll(/\[(.+?)\]/g);
  return values
    .map(([full, m]) => {
      if (m.length == 1) {
        return (s: string) => (s == "0" ? m[0] : s + m[0]);
      } else if (m[0] == "*") {
        const val = Number(m.slice(1));
        return (s: string) => String(Number(s) * val);
      } else if (m[0] == "/") {
        const val = Number(m.slice(1));
        return (s: string) => String(Math.floor(Number(s) / val));
      } else if (m.includes("->")) {
        const [a, b] = m.split("->");
        return (s: string) => s.replaceAll(a, b);
      } else if (m == "oct") {
        return (s: string) => (s == "0" ? "0" : Number(s).toString(8));
      } else if (m == "bksp") {
        return (s: string) => (s == "0" ? "0" : s.slice(0, -1));
      }

      throw new Error(`UNKNOWN BUTTON: ${full}}`);
    })
    .toArray();
};

const allNums = (
  buttons: ReturnType<typeof inputMapper>,
  options: {
    /** Buttons producing numbers large than this number of digits will no-op */
    digitCap: number;
    /** Max number of button presses */
    maxPresses: number;
  },
): number[] => {
  let result = new Set<string>(["0"]);
  for (let iter = 0; iter < options.maxPresses; ++iter) {
    const current = result;
    result = new Set(["0"]);

    for (const button of buttons) {
      for (const value of current) {
        const v = button(value);
        if (v.length <= options.digitCap) {
          result.add(v);
        }
      }
    }

    if (result.size == current.size) {
      break;
    }
  }

  return result
    .values()
    .map((v) => Number(v))
    .toArray();
};

export const solvePart1 = (input: ReturnType<typeof inputMapper>) => {
  return sum(
    allNums(input, { maxPresses: 3, digitCap: Number.POSITIVE_INFINITY }),
  );
};

export const solvePart2 = (input: ReturnType<typeof inputMapper>) => {
  return sum(
    allNums(input, { maxPresses: Number.POSITIVE_INFINITY, digitCap: 4 }),
  );
};
