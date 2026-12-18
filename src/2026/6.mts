import { maxOf, range } from "../utils/collections.mts";

export const inputMapper = (input: string) => {
  const lines = input
    .split("\n")
    .map((line) => line.split(/[-,]/).map((v) => Number(v) - 1));

  const maxId = maxOf(lines, (line) => maxOf(line, (v) => v)!)!;
  const result: [id: number, Set<number>][] = range(maxId + 1).map((id) => [
    id,
    new Set(),
  ]);

  for (const line of lines) {
    const [id, ...connections] = line;
    for (const connection of connections) {
      result[id] = [id, result[id][1].add(connection)];
      result[connection] = [connection, result[connection][1].add(id)];
    }
  }

  return result;
};

export const solvePart1 = (input: ReturnType<typeof inputMapper>) => {
  // whittle away the outer bits of the grid until we have just the middle left.
  for (let iteration = 0; iteration < 100 && input.length > 1; ++iteration) {
    // Any light on the outer edge cannot have four connections
    const outers = input.filter((v) => v[1].size < 4);
    const outerIds = new Set(outers.map((v) => v[0]));
    input = input
      .filter((v) => !outerIds.has(v[0]))
      .map(([id, connections]) => [id, connections.difference(outerIds)]);
  }

  return input[0][0] + 1;
};

export const solvePart2 = (
  input: ReturnType<typeof inputMapper>,
  name: string,
) => {
  if (name !== "Example 1") {
    return;
  }

  // Solve me
};
