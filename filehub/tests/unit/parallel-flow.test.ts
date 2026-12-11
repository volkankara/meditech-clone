import assert from 'node:assert/strict';
import test from 'node:test';
import { flowDependencies, readyFlowSteps } from '../../server/services/flow-steps.js';

test('yayımlanan bağlantılar korunur, eski portal şablonları sıralı olarak uyarlanır', () => {
  assert.deepEqual(flowDependencies([{}, {}, {}]), [{fromPosition:1,toPosition:2},{fromPosition:2,toPosition:3}]);
  assert.deepEqual(flowDependencies([{predecessors:[]},{predecessors:[]},{predecessors:[1,2]}]),
    [{fromPosition:1,toPosition:3},{fromPosition:2,toPosition:3}]);
  for (const bad of [[{}, {predecessors:[]}], [{predecessors:[1]}], [{predecessors:[]},{predecessors:[1,1]}]])
    assert.throws(() => flowDependencies(bad));
});
test('tamamlanmış kart yeniden açılmaz ve birleşme kendi öncüllerinin tüm kararlarını bekler', () => {
  const steps = [[1,[]],[2,[1]],[3,[1]],[4,[2,3]]] as const;
  const ready = (decisions: (string|null)[]) => readyFlowSteps(steps.map(([position,pre]) =>
    ({ position, decision: decisions[position - 1] ?? null, incoming: pre.map((fromPosition) => ({fromPosition})) }))).map((s) => s.position);
  assert.deepEqual(ready([]),[1]);assert.deepEqual(ready(['ACK']),[2,3]);
  assert.deepEqual(ready(['ACK',null,'APPROVED']),[2]);assert.deepEqual(ready(['ACK','APPROVED','APPROVED']),[4]);
  assert.deepEqual(ready(['ACK','REJECTED','APPROVED']),[]);
});
