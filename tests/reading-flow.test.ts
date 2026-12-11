import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { flowGraph, orderedSteps, readyCards, type FlowGraph } from '@portal/contracts';
import { erpSource, readErpUnits } from '../apps/api/src/modules/flows/erp';
test('Aynı şablonun kartları bağımsız işlem türleri taşır, tanımsız bir erişim düzeyi yayımlanamaz', () => {
  const id = randomUUID();
  const node = { id, key: 'department:2', x: 0.5, y: 0.5 };
  for (const mode of ['ACK', 'VIEW', 'EDIT'])
    assert(flowGraph.safeParse({ nodes: [{ ...node, mode }], edges: [] }).success);
  assert(!flowGraph.safeParse({ nodes: [{ ...node, mode: 'ADMIN' }], edges: [] }).success);
  assert(flowGraph.safeParse({ nodes: [node], edges: [] }).success);
});
const a = { id: randomUUID(), key: 'role:hr', x: 0.1, y: 0.1 },
  b = { ...a, id: randomUUID() },
  c = { ...a, id: randomUUID() };
const e = (from: typeof a, to: typeof a) => ({ from: from.id, to: to.id });
const graph = (edges: FlowGraph['edges'], nodes = [c, b, a]): FlowGraph => ({ nodes, edges });
test('Yayımlanan sıra kart ekleme veya ekran koordinatları yerine bağlantılardan okunur', () => {
  assert.deepEqual(orderedSteps(graph([e(b, c), e(a, b)]), true), [a, b, c]);
  assert.deepEqual(orderedSteps(graph([], [b]), true), [b]);
});
test('Birden fazla başlangıç taslakta tutulabilir ve yayımlamak için açıkça seçilir', () => {
  assert.doesNotThrow(() => orderedSteps(graph([e(a, b)]), false));
  assert.doesNotThrow(() => orderedSteps(graph([], []), false));
  for (const g of [graph([], []), graph([]), graph([e(a, b)])]) assert.throws(() => orderedSteps(g, true));
  assert.doesNotThrow(() => orderedSteps({ ...graph([]), parallelStart: true }, true));
});
test('Döngü, kendine bağlantı, eksik kart ve çift kenar engellenir', () => {
  for (const g of [
    graph([e(a, a)]),
    graph([e(a, b), e(b, a)]),
    graph([e(a, c)], [a, b]),
    graph([e(a, b), e(a, b)]),
    graph([], [a, a]),
  ])
    assert.throws(() => orderedSteps(g, false));
  assert.equal(flowGraph.safeParse(graph([], [{ ...a, x: 1.1 }])).success, false);
  const many = Array.from({ length: 65 }, () => ({ ...a, id: randomUUID() }));
  assert.equal(flowGraph.safeParse(graph([], many)).success, false);
});
test('İki alıcı beraber açılır, bağımsız kollar kendi hızında ilerler ve son kart iki kararı bekler', () => {
  const d = { ...a, id: randomUUID() }, f = { ...a, id: randomUUID() };
  const g = graph([e(a,b),e(a,c),e(c,d),e(b,f),e(d,f)], [a,b,c,d,f]);
  assert.deepEqual(orderedSteps(g, true).map((n) => n.id), [a,b,c,d,f].map((n) => n.id));
  const ready = (...items: (typeof a)[]) => readyCards(g, new Set(items.map((n) => n.id))).map((n) => n.id);
  assert.deepEqual(ready(a), [b.id,c.id]); assert.deepEqual(ready(a,c), [b.id,d.id]);
  assert.deepEqual(ready(a,c,d), [b.id]); assert.deepEqual(ready(a,c,d,b), [f.id]);
});
const tenant = randomUUID(),
  uid = randomUUID(),
  source = { url: 'http://127.0.0.1/api', org: 1, token: 'test-local', tenant };
const unit = { id: uid, tenantId: tenant, name: 'Satın Alma', type: 'department', isActive: true };
const response = (data: unknown) => Response.json({ success: true, data });
function provider(rows: unknown, me: unknown = { tenantId: tenant, isActive: true }): typeof fetch {
  return async (input, init) => {
    assert.equal(init?.redirect, 'error');
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer test-local');
    const url = new URL(String(input));
    if (url.pathname === '/api/iam/me') return response(me);
    assert.equal(url.pathname + url.search, '/api/organizations?type=department&isActive=true');
    return response(rows);
  };
}
test('ERP tüm etkin departmanları kimlikleriyle alır ve aynı adlı ayrı birimleri birleştirmez', async () => {
  assert.equal((await readErpUnits(source, provider([unit, { ...unit, id: randomUUID() }]))).length, 2);
  for (const invalid of [
    [unit, unit],
    [{ ...unit, tenantId: randomUUID() }],
    [{ ...unit, isActive: false }],
    [{ ...unit, type: 'branch' }],
    {},
    [{ ...unit, id: 'bad' }],
  ])
    await assert.rejects(readErpUnits(source, provider(invalid)));
  await assert.rejects(readErpUnits(source, provider([unit], { tenantId: randomUUID() })));
  await assert.rejects(readErpUnits(source, async () => new Response(null, { status: 503 })));
});
test('Eksik ERP ayarları kabul edilmez ve kimlik bilgileri yalnız güvenli adrese gönderilir', () => {
  assert.equal(erpSource({}), undefined);
  assert.throws(() => erpSource({ FLOW_ERP_READ_TOKEN: 'x' }));
  const env = {
    FLOW_ERP_TENANT_ID: tenant,
    FLOW_ERP_READ_TOKEN: 'test-local',
    FLOW_ERP_ORGANIZATION_ID: '1',
    FLOW_ERP_API_URL: 'http://127.0.0.1/api',
  };
  assert.equal(erpSource(env)?.org, 1);
  assert.throws(() => erpSource({ ...env, NODE_ENV: 'production' }));
  assert.throws(() => erpSource({ ...env, FLOW_ERP_API_URL: 'http://example.invalid/api' }));
});
