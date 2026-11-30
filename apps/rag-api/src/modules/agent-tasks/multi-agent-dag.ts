/**
 * I14 — multi-agent subtask DAG with parallel/serial strategy.
 */

export interface DagNode {
  id: string;
  dependsOn: string[];
}

export function orderDag(nodes: DagNode[]): {
  batches: string[][];
  strategy: 'parallel_batches';
} {
  const remaining = new Map(nodes.map((node) => [node.id, node]));
  const batches: string[][] = [];
  while (remaining.size) {
    const ready = [...remaining.values()]
      .filter((node) => node.dependsOn.every((dep) => !remaining.has(dep)))
      .map((node) => node.id);
    if (!ready.length) {
      throw new Error('dag_cycle');
    }
    batches.push(ready);
    for (const id of ready) remaining.delete(id);
  }
  return { batches, strategy: 'parallel_batches' };
}
