import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { id } from '@portal/contracts';
import type { RootDatabase } from '../../shared/db';
import { ensure } from '../../shared/http';
import type { FilehubConfig } from '../filehub/routes';
import { memberships } from './directory';

// Read-only service contract. This uses a separate signing domain from ERP login tickets.
const query = z
  .object({
    sub: z.uuid(),
    tenant: z.uuid(),
    op: z.enum(['member', 'list', 'template', 'people']),
    search: z.string().max(120).optional(),
    ids: z.array(z.uuid()).min(1).max(64).optional(),
    template: id.optional(),
    version: id.optional(),
    time: z.number().int(),
  })
  .strict();
export function flowBridge(db: RootDatabase, config: FilehubConfig | undefined) {
  const r = Router();
  r.post('/integrations/filehub/reading-context', async (req, res) => {
    ensure(config, 503, 'FileHub bağlantısı yapılandırılmamış.');
    const q = query.parse(req.body);
    const mac = createHmac('sha256', config.secret)
      .update(
        JSON.stringify(['portal.reading.v1', q.sub, q.tenant, q.op, q.template ?? 0, q.version ?? 0, q.time,
          ...(q.op === 'people' ? [q.search ?? '', q.ids ?? []] : [])]),
      )
      .digest('hex');
    const supplied = Buffer.from(req.get('x-reading-proof') ?? '');
    ensure(
      supplied.length === 64 &&
        timingSafeEqual(Buffer.from(mac), supplied) &&
        Math.abs(Date.now() - q.time) < 30_000,
      403,
      'Servis kimliği doğrulanamadı.',
    );
    const org = config.organizationId;
    const me =
      await db.execute(sql`select 1 from users u join organization_members m on u.id=m.user_id join organizations o on o.id=m.organization_id
      left join employees e on e.id=m.employee_id and e.organization_id=o.id where o.id=${org} and o.identity_id=${q.tenant}::uuid and u.identity_id=${q.sub}::uuid and (m.employee_id is null or e.status='active')`);
    ensure(me.rows.length, 403, 'Etkin kurum üyeliği gerekli.');
    if (q.op === 'people') {
      const people = (await db.execute<{ id: string; name: string; department: string | null }>(
        sql`select u.identity_id id,u.name,d.name department from organization_members m join users u on u.id=m.user_id
          left join employees e on e.organization_id=m.organization_id and e.id=m.employee_id
          left join departments d on d.organization_id=m.organization_id and d.id=e.department_id
          where m.organization_id=${org} and (m.employee_id is null or e.status='active')
          and ${q.ids ? sql`u.identity_id in (${sql.join(q.ids.map((v) => sql`${v}::uuid`), sql`,`)})`
            : sql`strpos(lower(u.name),lower(${q.search ?? ''}))>0`}
          order by u.name,u.id limit ${q.ids ? 64 : 41}`,
      )).rows;
      res.json({ keys: [], people: q.ids ? people : people.slice(0, 40), more: !q.ids && people.length > 40 });
      return;
    }
    const keys = (
      await db.execute<{ key: string }>(
        sql`${memberships(org)} select key from recipients where identity_id=${q.sub}::uuid`,
      )
    ).rows.map((x) => x.key);
    const published = sql`from flow_templates t join flow_publications p on p.organization_id=t.organization_id and p.template_id=t.id and p.version=t.version where t.organization_id=${org} and not t.archived`;
    if (q.op === 'member') {
      res.json({ keys });
      return;
    }
    if (q.op === 'list') {
      res.json({
        keys,
        templates: (
          await db.execute(
            sql`select t.id,p.name,p.version,exists(select 1 from flow_steps s where s.organization_id=t.organization_id and s.template_id=t.id and s.version=p.version and s.mode<>'ACK') as "grantsAccess" ${published} order by p.name,t.id`,
          )
        ).rows,
      });
      return;
    }
    ensure(q.template && q.version, 422, 'Şablon ve sürüm gerekli.');
    const tpl = (
      await db.execute<{ id: number; name: string; version: number }>(
        sql`select t.id,p.name,p.version ${published} and t.id=${q.template} and p.version=${q.version}`,
      )
    ).rows[0];
    ensure(tpl, 409, 'Şablon arşivlenmiş veya yeni sürümü yayımlanmış. Listeyi yenileyin.');
    const steps = (
      await db.execute<{ key: string; label: string; users: string[] }>(sql`${memberships(org)}
      select s.target_key as key,s.label,s.mode,coalesce(array_agg(r.identity_id) filter(where r.identity_id is not null),'{}') as users,
        array(select e.from_position from flow_step_edges e where (e.organization_id,e.template_id,e.version,e.to_position)=(s.organization_id,s.template_id,s.version,s.position) order by e.from_position) as predecessors
      from flow_steps s left join recipients r on r.key=s.target_key where s.organization_id=${org} and s.template_id=${tpl.id} and s.version=${tpl.version}
      group by s.organization_id,s.template_id,s.version,s.position order by s.position`)
    ).rows;
    res.json({ keys, template: { ...tpl, steps } });
  });
  return r;
}
