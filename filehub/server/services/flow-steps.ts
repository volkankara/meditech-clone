type Step = { position: number; decision: string | null; incoming: { fromPosition: number }[] };

export function readyFlowSteps<T extends Step>(steps: readonly T[]): T[] {
  const done = new Set(steps.filter((s) => s.decision === 'ACK' || s.decision === 'APPROVED').map((s) => s.position));
  return steps.filter((s) => s.decision === null && s.incoming.every((edge) => done.has(edge.fromPosition)));
}

/** Older portal versions publish only serial templates. An explicit empty array means a starting card. */
export function flowDependencies(steps: readonly { predecessors?: number[] }[]) {
  const legacy = steps.every((s) => s.predecessors === undefined);
  return steps.flatMap((step, i) => {
    const inputs = legacy ? (i === 0 ? [] : [i]) : step.predecessors;
    if (!inputs || new Set(inputs).size !== inputs.length || inputs.some((n) => !Number.isInteger(n) || n < 1 || n >= i + 1))
      throw new Error('Şablondaki kart bağlantıları geçersiz.');
    return inputs.map((fromPosition) => ({ fromPosition, toPosition: i + 1 }));
  });
}
