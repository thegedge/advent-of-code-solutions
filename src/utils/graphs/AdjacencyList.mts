import { type Graph } from "./index.mts";

export type Node = number;
export type Key = number;
export type Value = number;

/**
 * A map backed by an adjacency list.
 *
 * Nodes are identified by numeric ids, which also represent their index in the adjacency list.
 */
export class AdjacencyList implements Graph<Value, Node, Key> {
  /** The adjacency list */
  readonly adjacencyMatrix: Map<Node, Node[]>;

  constructor(adjacencyMatrix: Map<Node, Node[]> | Iterable<[Node, Node[]]>) {
    if (adjacencyMatrix instanceof Map) {
      this.adjacencyMatrix = structuredClone(adjacencyMatrix);
    } else {
      this.adjacencyMatrix = new Map(adjacencyMatrix);
    }
  }

  valueAt(_id: Node): Value {
    return null as unknown as Value; // TODO support assigning values to nodes
  }

  keyFor(id: Node): Key {
    return id;
  }

  nodeFor(key: Key): Node {
    return key;
  }

  edgeWeight(_id1: Node, _id2: Node): number {
    return 1; // TODO eventually support edge weights
  }

  neighbours(id: Node): readonly Node[] {
    return this.adjacencyMatrix.get(id) ?? [];
  }
}
