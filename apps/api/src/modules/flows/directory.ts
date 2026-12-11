import { sql } from 'drizzle-orm';
import { role, roleNames, type FlowTarget, type Actor } from '@portal/contracts';
import type { Database } from '../../shared/db';
import { ensure } from '../../shared/http';

/** Actor membership for routing and membership counts use the very same tenant-scoped relation. */
export function memberships(org: number) {
  return sql`with active as (
    select m.user_id,u.identity_id,m.role::text role,e.department_id,nullif(trim(e.title),'') title
    from organization_members m join users u on u.id=m.user_id
    left join employees e on e.organization_id=m.organization_id and e.id=m.employee_id
    where m.organization_id=${org} and (m.employee_id is null or e.status='active')
  ), recipients as (
    select identity_id,'role:'||role as key from active
    union all select identity_id,'person:'||identity_id from active
    union all select identity_id,'department:'||department_id from active where department_id is not null
    union all select identity_id,'title:'||title from active where title is not null
    union all select a.identity_id,'group:'||g.group_id from active a join flow_group_members g on g.user_id=a.user_id and g.organization_id=${org}
    union all select a.identity_id,'erp:'||m.id from active a join flow_erp_units m on m.department_id=a.department_id and m.organization_id=${org} and m.active
  )`;
}
export async function directory(db: Database, org: number): Promise<FlowTarget[]> {
  const base = (
    await db.execute<{ key: string; label: string; kind: FlowTarget['kind'] }>(sql`
    select 'department:'||id key,name label,'department' kind from departments where organization_id=${org}
    union all select 'person:'||u.identity_id,u.name,'person' from organization_members m join users u on u.id=m.user_id
      left join employees e on e.organization_id=m.organization_id and e.id=m.employee_id
      where m.organization_id=${org} and (m.employee_id is null or e.status='active')
    union all select distinct 'title:'||trim(title),trim(title),'title' from employees where organization_id=${org} and status='active' and trim(title)<>''
    union all select 'group:'||id,name,'group' from flow_groups where organization_id=${org}
    union all select 'erp:'||id,name,'erp' from flow_erp_units where organization_id=${org} and active`)
  ).rows;
  const counts = (
    await db.execute<{ key: string; n: number }>(
      sql`${memberships(org)} select key,count(*)::int n from recipients group by key`,
    )
  ).rows;
  const n = new Map(counts.map((x) => [x.key, x.n]));
  return [
    ...base,
    ...role.options.map((r) => ({ key: 'role:' + r, label: roleNames[r], kind: 'role' as const })),
  ]
    .map((x) => ({ ...x, members: n.get(x.key) ?? 0 }))
    .sort((a, b) => a.label.localeCompare(b.label, 'tr'));
}
export async function canDesign(db: Database, actor: Actor) {
  return (
    actor.role === 'admin' ||
    Boolean(
      (
        await db.execute(
          sql`select 1 from flow_designers where organization_id=${actor.organizationId} and user_id=${actor.id}`,
        )
      ).rows.length,
    )
  );
}
export async function requireDesigner(db: Database, a: Actor) {
  ensure(await canDesign(db, a), 403, 'İş akışı tasarlama yetkiniz yok.');
}
export function requireAdmin(a: Actor) {
  ensure(a.role === 'admin', 403, 'Bu işlem kurum yöneticisine aittir.');
}
export function event(db: Pick<Database, 'execute'>, a: Actor, action: string, object: string) {
  return db.execute(
    sql`insert into flow_events(organization_id,actor_id,action,object) values(${a.organizationId},${a.id},${action},${object})`,
  );
}
