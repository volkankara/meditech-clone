import { z } from 'zod';
import { id, requiredText } from './common';

export const targetKind = z.enum(['department', 'title', 'role', 'group', 'erp']);
export const flowTarget = z.object({
  key: z.string().min(1).max(170),
  label: z.string(),
  kind: targetKind,
  members: z.number().int().nonnegative(),
});
export type FlowTarget = z.infer<typeof flowTarget>;
export const stepMode = z.enum(['ACK', 'VIEW', 'EDIT']);
export const stepModeLabels = {
  ACK: 'Okuma teyidi',
  VIEW: 'Görüntüle ve onayla',
  EDIT: 'Düzenle ve onayla',
} as const;
export const graphNode = z
  .object({
    id: z.uuid(),
    key: z.string().min(1).max(170),
    mode: stepMode.optional(),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
  })
  .strict();
export const flowGraph = z
  .object({
    nodes: z.array(graphNode).max(64),
    edges: z.array(z.object({ from: z.uuid(), to: z.uuid() }).strict()).max(63),
  })
  .strict();
export type FlowGraph = z.infer<typeof flowGraph>;
export const emptyGraph = (): FlowGraph => ({ nodes: [], edges: [] });
/** An acknowledgement activates exactly one next step. Drafts may contain unconnected chains. */
export function orderedSteps(graph: FlowGraph, publishing: boolean) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n])),
    next = new Map<string, string>(),
    previous = new Set<string>();
  if (nodes.size !== graph.nodes.length) throw new Error('Her kartın kimliği farklı olmalıdır.');
  for (const { from, to } of graph.edges) {
    if (!nodes.has(from) || !nodes.has(to)) throw new Error('Bağlantının iki ucu da şemada olmalıdır.');
    if (from === to) throw new Error('Bir kart kendisine bağlanamaz.');
    if (next.has(from) || previous.has(to))
      throw new Error('Her kartın en fazla bir girişi ve bir çıkışı olabilir.');
    next.set(from, to);
    previous.add(to);
  }
  const seen = new Set<string>(),
    starts = graph.nodes.filter((n) => !previous.has(n.id)),
    ordered = [];
  for (const start of starts) {
    let cursor: string | undefined = start.id;
    while (cursor !== undefined && !seen.has(cursor)) {
      seen.add(cursor);
      ordered.push(nodes.get(cursor)!);
      cursor = next.get(cursor);
    }
  }
  if (seen.size !== nodes.size) throw new Error('Akışta döngü olamaz.');
  if (publishing && (!nodes.size || starts.length !== 1))
    throw new Error('Yayımlamak için bütün kartları tek bir sırada bağlayın.');
  return ordered;
}
export const flowInput = z
  .object({
    name: requiredText(120),
    graph: flowGraph,
    revision: z.number().int().nonnegative(),
    publish: z.boolean(),
  })
  .strict();
export const flowTemplate = z.object({
  id,
  name: z.string(),
  revision: id,
  version: z.number().int().nonnegative(),
  archived: z.boolean(),
  graph: flowGraph,
});
export type FlowTemplate = z.infer<typeof flowTemplate>;
export const flowMember = z.object({ id, name: z.string(), designer: z.boolean() });
export const flowGroup = z.object({ id, name: z.string(), userIds: z.array(id) });
export const erpFlowUnit = z.object({
  id: z.uuid(),
  name: z.string(),
  active: z.boolean(),
  departmentId: id.nullable(),
});
export const flowSettings = z.object({
  templates: z.array(flowTemplate),
  targets: z.array(flowTarget),
  admin: z.boolean(),
  members: z.array(flowMember),
  groups: z.array(flowGroup),
  erpUnits: z.array(erpFlowUnit),
  erpConfigured: z.boolean(),
});
export type FlowSettings = z.infer<typeof flowSettings>;
