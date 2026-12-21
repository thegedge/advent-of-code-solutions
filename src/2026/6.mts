import type { Coordinate } from "../utils/graphs/index.mts";

export const inputMapper = (input: string) => {
  const lines = input.split("\n").map((line) => line.split(/[-,]/).map((v) => Number(v) - 1));
  const result = new Map<number, Set<number>>();

  for (const line of lines) {
    const [id, ...connections] = line;
    for (const connection of connections) {
      result.getOrInsertComputed(id, () => new Set()).add(connection);
      result.getOrInsertComputed(connection, () => new Set()).add(id);
    }
  }

  return result;
};

export const solvePart1 = (input: ReturnType<typeof inputMapper>) => {
  // Clone. Reused by part 2, and we're mutating it below.
  input = structuredClone(input);

  // whittle away the outer bits of the grid until we have just the middle left.
  for (let iteration = 0; iteration < 100 && input.size > 1; ++iteration) {
    // Any light on the outer edge cannot have four connections
    const outerIds = new Set(
      input
        .entries()
        .filter((v) => v[1].size < 4)
        .map((v) => v[0]),
    );

    for (const id of outerIds) {
      input.delete(id);
    }

    for (const id of outerIds) {
      for (const thing of input) {
        thing[1].delete(id);
      }
    }
  }

  return input.keys().find(() => true)! + 1;
};

// Pack the row/col into 48 bits (really, we only need 22 bits)

export const solvePart2 = (input: ReturnType<typeof inputMapper>, name: string) => {
  let destination: number;
  let known: [Coordinate, Coordinate, Coordinate];
  if (name === "Example 1") {
    destination = 6;
    known = [
      [11, 20],
      [10, 22],
      [12, 20],
    ];
  } else if (name === "Main input") {
    destination = 2025;
    known = [
      [47, 30],
      [29, 59],
      [56, 35],
    ];
  } else {
    throw new Error(`Unknown input: ${name}`);
  }

  // Keeping this here as my initial idea, but it resulted in a larger set of hypotheses, and I
  // couldn't figure out a way to reduce it that wasn't fitting 2x2 patches to the grid, or some
  // other approach that I could just do from the beginning.
  //
  // ------------
  //
  // Since we have a grid, the shortest path is always a manhattan style traversal. The specifics of
  // the traversal don't matter for any specific distance though. Whether you go right, down, right
  // or right, right down, you end up at the same location.
  //
  // Given that, what we're going to do is produce a set of hypotheses for each of the known nodes.
  // For any given distance, we split it into various cases of traversing left/right and up/down
  // The intersection of those hypotheses will be a single node that should be the location of the
  // desired node.
  //
  // const map = new AdjacencyList(input.entries().map((v) => [v[0], [...v[1]]]));
  // const distances = known.map((_coord, source) => {
  //   return bfs(map, { startingNodes: [source] });
  // });
  //
  // const pack = (a: number, b: number) => ((a & 0xfffff) << 20) | (b & 0xfffff);
  // const unpack = (v: number) => [(v >> 20) & 0xfffff, v & 0xfffff];
  // const hypotheses = known.map((_coord, index) => {
  //   const nodeHypotheses = new Set<number>();
  //   const [knownRow, knownCol] = known[index];
  //   const d = distances[index].get(destination)!;
  //   for (let a = 0; a <= d; ++a) {
  //     const b = d - a;
  //     nodeHypotheses.add(pack(knownRow + a, knownCol + b));
  //     nodeHypotheses.add(pack(knownRow - a, knownCol + b));
  //     nodeHypotheses.add(pack(knownRow + a, knownCol - b));
  //     nodeHypotheses.add(pack(knownRow - a, knownCol - b));
  //   }
  //   return nodeHypotheses;
  // });
  //
  // const intersection = hypotheses[0].intersection(hypotheses[1]).intersection(hypotheses[2]);
  //
  // return [...intersection].map((v) => unpack(v)).join();

  // Assume an orientation for one known node and embed the graph in the plane based on that
  // Once completed, try the four rotations of that embedding to see what lines up with the other
  // two known nodes.
  //
  const N = Math.round(Math.sqrt(input.size));

  pos = [0, 0];

  let [nodeId, _] = input.entries().find((v) => v[1].size == 2)!; // start with a corner
  let edgeLength = N;

  const locations = new Map<number, Coordinate>();
  while (edgeLength > 0) {
    nodeId = peel(input, nodeId, locations, edgeLength)!;
    edgeLength -= 2;
  }

  let a = locations.get(0)!;
  let b = locations.get(1)!;
  let dest = locations.get(destination)!;

  const expectedDistR = Math.abs(known[0][0] - known[1][0]);
  const expectedDistC = Math.abs(known[0][1] - known[1][1]);

  // Now that we've peeled back all the layers, we have the right RELATIVE orientation of
  // everything in the grid, but we need to find the right rotation / reflection to put everything
  // in place. We actually only need one pair to get this right (at least, for our given input)
  for (let rotation = 0; rotation < 4; ++rotation) {
    // If the distances between the points is equal to the known distances,
    if (Math.abs(a[0] - b[0]) == expectedDistR && Math.abs(a[1] - b[1]) == expectedDistC) {
      let destRow = dest[0];
      let destCol = dest[1];

      // If the sign varies, we need to perform a flip along the relevant axis
      if (Math.sign(a[0] - b[0]) != Math.sign(known[0][0] - known[1][0])) {
        destRow = N - 1 - destRow;
        a = [N - 1 - a[0], a[1]];
      }
      if (Math.sign(a[1] - b[1]) != Math.sign(known[0][1] - known[1][1])) {
        destCol = N - 1 - destCol;
        a = [a[0], N - 1 - a[1]];
      }

      // Now that everything is in place, adjust by how much we need to translate to move the
      // first light into the known location
      const deltaR = known[0][0] - a[0];
      const deltaC = known[0][1] - a[1];
      return [deltaR + destRow, deltaC + destCol].join();
    }

    // Do the next rotation
    a = [N - 1 - a[1], a[0]];
    b = [N - 1 - b[1], b[0]];
    dest = [N - 1 - dest[1], dest[0]];
  }
};

let pos: Coordinate = [0, 0];

// "peel" the outermost layer
const peel = (
  input: ReturnType<typeof inputMapper>,
  nodeId: number,
  locations: Map<number, Coordinate>,
  edgeLength: number,
) => {
  const outerIds = new Set(
    input
      .entries()
      .filter((v) => v[1].size < 4)
      .map((v) => v[0]),
  );

  if (!outerIds.has(nodeId)) {
    throw new Error("provided a node that isn't on the outer edge");
  }

  if (edgeLength == 1) {
    locations.set(nodeId, pos);
    input.delete(nodeId);
    return null;
  }

  let dir = [0, -1];

  // traverse the four outer edges
  for (let i = 0; i < 4; ++i) {
    dir = [-dir[1], dir[0]];

    // each edge is length `edgeLength - 1`, when excluding one corner
    for (let j = 0; j < edgeLength - 1; ++j) {
      locations.set(nodeId, pos);

      outerIds.delete(nodeId);
      for (const [_id, neighbours] of input) {
        neighbours.delete(nodeId);
      }

      pos = [pos[0] + dir[0], pos[1] + dir[1]];

      const neighbours = input.get(nodeId)!;
      const newId = neighbours
        .values()
        .find((id) => (outerIds.size == 0 ? true : outerIds.has(id)))!;
      input.delete(nodeId);
      nodeId = newId;
    }
  }

  pos = [pos[0] - dir[0] + 1, pos[1] - dir[1]];
  return nodeId;
};
