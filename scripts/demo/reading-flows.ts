import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../apps/api/src/shared/db';
type DemoPerson = { sub: string; name: string };
export async function seedParallelExample(tx: Tx, admin: number, hr: DemoPerson, editor: DemoPerson, member: DemoPerson) {
  if (!(await tx.execute(sql`insert into local_demo_releases values(4) on conflict do nothing returning version`)).rows.length) return;
  const group = (await tx.execute<{ id: number }>(sql`select id from flow_groups where organization_id=1 and name='Genel Müdür'`)).rows[0];
  // A demo owner may already have renamed the group; a personal card keeps this fixture usable.
  const final = group ? { key: 'group:' + group.id, label: 'Genel Müdür' }
    : (await tx.execute<{ key: string; label: string }>(sql`select 'person:'||identity_id key,name label from users where id=${admin}`)).rows[0]!;
  const targets = [hr,editor,member].map((p) => ({ key: 'person:' + p.sub, label: p.name })).concat(final);
  const positions = [[.5,.05],[.15,.5],[.85,.5],[.5,.95]];
  const nodes = targets.map((p, i) => ({ id: randomUUID(), key: p.key, mode: i === 2 ? 'EDIT' : 'VIEW', x: positions[i]![0], y: positions[i]![1] }));
  const pairs = [[1,2],[1,3],[2,4],[3,4]] as const;
  const graph = { nodes, edges: pairs.map(([a,b]) => ({ from: nodes[a-1]!.id, to: nodes[b-1]!.id })) };
  const name = 'İki kişiye paralel onay';
  const { rows: [t] } = await tx.execute<{ id: number }>(sql`insert into flow_templates(organization_id,name,revision,version,graph,updated_by) values(1,${name},1,1,${JSON.stringify(graph)}::jsonb,${admin}) returning id`);
  await tx.execute(sql`insert into flow_publications(organization_id,template_id,version,name,published_by) values(1,${t!.id},1,${name},${admin})`);
  await tx.execute(sql`insert into flow_steps(organization_id,template_id,version,position,target_key,label,mode) values ${sql.join(
    targets.map((p,i) => sql`(1,${t!.id},1,${i+1},${p.key},${p.label},${nodes[i]!.mode})`), sql`,`)}`);
  await tx.execute(sql`insert into flow_step_edges(organization_id,template_id,version,from_position,to_position) values ${sql.join(
    pairs.map(([a,b]) => sql`(1,${t!.id},1,${a},${b})`), sql`,`)}`);
}
export async function seedApprovalExample(tx: Tx, admin: number, hr: number, member: number) {
  if (
    !(
      await tx.execute(
        sql`insert into local_demo_releases values(3) on conflict do nothing returning version`,
      )
    ).rows.length
  )
    return;
  const { rows } = await tx.execute<{ uid: number; key: string; label: string }>(
    sql`select m.user_id uid,'department:'||d.id key,d.name label from organization_members m join employees e on e.id=m.employee_id and e.organization_id=m.organization_id join departments d on d.id=e.department_id and d.organization_id=e.organization_id where m.organization_id=1 and m.user_id in (${hr},${member})`,
  );
  const a = rows.find((r) => r.uid === hr),
    b = rows.find((r) => r.uid === member);
  if (!a || !b) return;
  const name = 'Departmanlar arası belge onayı',
    nodes = [
      { id: randomUUID(), key: a.key, mode: 'VIEW', x: 0.25, y: 0.25 },
      { id: randomUUID(), key: b.key, mode: 'EDIT', x: 0.75, y: 0.75 },
    ],
    graph = { nodes, edges: [{ from: nodes[0]!.id, to: nodes[1]!.id }] };
  const {
    rows: [t],
  } = await tx.execute<{ id: number }>(
    sql`insert into flow_templates(organization_id,name,revision,version,graph,updated_by) values(1,${name},1,1,${JSON.stringify(graph)}::jsonb,${admin}) returning id`,
  );
  await tx.execute(
    sql`insert into flow_publications(organization_id,template_id,version,name,published_by) values(1,${t!.id},1,${name},${admin})`,
  );
  await tx.execute(
    sql`insert into flow_steps(organization_id,template_id,version,position,target_key,label,mode) values(1,${t!.id},1,1,${a.key},${a.label},'VIEW'),(1,${t!.id},1,2,${b.key},${b.label},'EDIT')`,
  );
  await tx.execute(sql`insert into flow_step_edges(organization_id,template_id,version,from_position,to_position) values(1,${t!.id},1,1,2)`);
}
// The supervisor calls this once, in the local fixture transaction. Never grant design access to demo users here.
export async function seedReadingExample(tx: Tx, admin: number, hr: number) {
  const applied = await tx.execute(
    sql`insert into local_demo_releases values(2) on conflict do nothing returning version`,
  );
  if (!applied.rows.length) return;
  const dept = (
    await tx.execute<{ key: string; label: string }>(
      sql`select 'department:'||d.id as key,d.name as label from organization_members m join employees e on e.id=m.employee_id join departments d on d.id=e.department_id where m.organization_id=1 and m.user_id=${hr}`,
    )
  ).rows[0]!;
  const group = (
    await tx.execute<{ id: number }>(
      sql`insert into flow_groups(organization_id,name) values(1,'Genel Müdür') returning id`,
    )
  ).rows[0]!;
  await tx.execute(
    sql`insert into flow_group_members(organization_id,group_id,user_id) values(1,${group.id},${admin})`,
  );
  const n1 = randomUUID(),
    n2 = randomUUID(),
    gm = 'group:' + group.id;
  const graph = {
    nodes: [
      { id: n1, key: dept.key, x: 0.28, y: 0.26 },
      { id: n2, key: gm, x: 0.72, y: 0.74 },
    ],
    edges: [{ from: n1, to: n2 }],
  };
  const name = 'Sıralı okuma teyidi',
    t = (
      await tx.execute<{ id: number }>(
        sql`insert into flow_templates(organization_id,name,revision,version,graph,updated_by) values(1,${name},1,1,${JSON.stringify(graph)}::jsonb,${admin}) returning id`,
      )
    ).rows[0]!;
  await tx.execute(
    sql`insert into flow_publications(organization_id,template_id,version,name,published_by) values(1,${t.id},1,${name},${admin})`,
  );
  await tx.execute(
    sql`insert into flow_steps(organization_id,template_id,version,position,target_key,label) values(1,${t.id},1,1,${dept.key},${dept.label}),(1,${t.id},1,2,${gm},'Genel Müdür')`,
  );
  await tx.execute(sql`insert into flow_step_edges(organization_id,template_id,version,from_position,to_position) values(1,${t.id},1,1,2)`);
}
