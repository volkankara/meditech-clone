import { z } from 'zod';
import { id, requiredText } from './common';

export const targetKind = z.enum(['department', 'title', 'role', 'group', 'erp', 'person']);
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
    edges: z.array(z.object({ from: z.uuid(), to: z.uuid() }).strict()).max((64 * 63) / 2),
    parallelStart: z.boolean().optional(),
  })
  .strict();
export type FlowGraph = z.infer<typeof flowGraph>;
export const emptyGraph = (): FlowGraph => ({ nodes: [], edges: [] });
/** Stable topological positions identify cards. They do not serialize independent branches. */
export function orderedSteps(graph: FlowGraph, publishing: boolean) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const next = new Map(graph.nodes.map((n) => [n.id, new Set<string>()]));
  const remaining = new Map(graph.nodes.map((n) => [n.id, 0]));
  if (nodes.size !== graph.nodes.length) throw new Error('Her kartın kimliği farklı olmalıdır.');
  for (const { from, to } of graph.edges) {
    if (!nodes.has(from) || !nodes.has(to)) throw new Error('Bağlantının iki ucu da şemada olmalıdır.');
    if (from === to) throw new Error('Bir kart kendisine bağlanamaz.');
    const children = next.get(from)!;
    if (children.has(to)) throw new Error('Bu iki kart zaten bağlı.');
    children.add(to);
    remaining.set(to, remaining.get(to)! + 1);
  }
  const ordered = graph.nodes.filter((n) => remaining.get(n.id) === 0);
  const roots = ordered.length;
  for (let i = 0; i < ordered.length; i++) {
    for (const id of next.get(ordered[i]!.id)!) {
      const count = remaining.get(id)! - 1;
      remaining.set(id, count);
      if (count === 0) ordered.push(nodes.get(id)!);
    }
  }
  if (ordered.length !== nodes.size) throw new Error('Akışta döngü olamaz.');
  if (publishing && !nodes.size) throw new Error('Yayımlamak için en az bir kart ekleyin.');
  if (publishing && roots > 1 && !graph.parallelStart)
    throw new Error('Başlangıç kartlarını bağlayın veya “Birden fazla kart birlikte başlasın” seçeneğini açın.');
  return ordered;
}
export function readyCards(graph: FlowGraph, completed: ReadonlySet<string>) {
  const waiting = new Set(graph.edges.filter((edge) => !completed.has(edge.from)).map((edge) => edge.to));
  return graph.nodes.filter((card) => !completed.has(card.id) && !waiting.has(card.id));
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
