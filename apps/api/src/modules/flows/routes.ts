import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { flowInput, id, orderedSteps, requiredText, type Actor, type FlowGraph } from '@portal/contracts';
import type { RootDatabase, Database } from '../../shared/db';
import { activeUser, ensure, first, HttpError, paramId } from '../../shared/http';
import { scopedRouter } from '../../shared/scoped-router';
import { canDesign, directory, event, requireAdmin, requireDesigner } from './directory';
import { readErpUnits, type ErpSource } from './erp';

const columns = sql`id,name,revision,version,archived,graph`;
const userList = sql`select u.id,u.name, d.user_id is not null designer from organization_members m join users u on u.id=m.user_id
  left join employees e on e.id=m.employee_id and e.organization_id=m.organization_id
  left join flow_designers d on d.user_id=m.user_id and d.organization_id=m.organization_id
  where m.employee_id is null or e.status='active' order by u.name,u.id`;
async function verifyUsers(db: Database, ids: number[]) {
  const members = (await db.execute<{ id: number }>(userList)).rows;
  const known = new Set(members.map((m) => m.id));
  ensure(
    ids.every((x) => known.has(x)),
    422,
    'Yalnız etkin kurum üyeleri seçilebilir.',
  );
}
async function save(db: Database, a: Actor, templateId: number | null, body: unknown) {
  const input = flowInput.parse(body);
  let order: FlowGraph['nodes'];
  try {
    order = orderedSteps(input.graph, input.publish);
  } catch (e) {
    throw new HttpError(422, (e as Error).message);
  }
  return db.transaction(async (tx) => {
    await requireDesigner(tx, a);
    const targets = new Map((await directory(tx, a.organizationId)).map((t) => [t.key, t]));
    ensure(
      order.every((n) => targets.has(n.key)),
      422,
      'Kartlardan biri artık kurum dizininde yok. Şemayı güncelleyin.',
    );
    const graph = JSON.stringify(input.graph);
    let record: { id: number; version: number };
    if (templateId === null) {
      ensure(!input.revision, 409, 'Yeni şablonun sürüm bilgisi geçersiz.');
      record = first(
        (
          await tx.execute<{ id: number; version: number }>(
            sql`insert into flow_templates(name,graph,updated_by,version,revision) values(${input.name},${graph}::jsonb,${a.id},${input.publish ? 1 : 0},1) returning id,version`,
          )
        ).rows,
      );
    } else {
      const result = await tx.execute<{
        id: number;
        version: number;
      }>(sql`update flow_templates set name=${input.name},graph=${graph}::jsonb,revision=revision+1,version=version+${input.publish ? 1 : 0},updated_by=${a.id},updated_at=now()
       where id=${templateId} and revision=${input.revision} and not archived returning id,version`);
      ensure(result.rows[0], 409, 'Şablon değişmiş veya arşivlenmiş. Listeyi yenileyin.');
      record = result.rows[0];
    }
    if (input.publish) {
      await tx.execute(
        sql`insert into flow_publications(template_id,version,name,published_by) values(${record.id},${record.version},${input.name},${a.id})`,
      );
      await tx.execute(
        sql`insert into flow_steps(template_id,version,position,target_key,label,mode) values ${sql.join(
          order.map(
            (n, i) =>
              sql`(${record.id},${record.version},${i + 1},${n.key},${targets.get(n.key)!.label},${n.mode ?? 'ACK'})`,
          ),
          sql`,`,
        )}`,
      );
      if (input.graph.edges.length) {
        const positions = new Map(order.map((n, i) => [n.id, i + 1]));
        await tx.execute(sql`insert into flow_step_edges(template_id,version,from_position,to_position) values ${sql.join(
          input.graph.edges.map(({ from, to }) => sql`(${record.id},${record.version},${positions.get(from)!},${positions.get(to)!})`), sql`,`,
        )}`);
      }
    }
    await event(tx, a, input.publish ? 'publish' : 'save', record.id + '/' + record.version);
    return { id: record.id };
  });
}
export function flowRoutes(root: RootDatabase, erp: ErpSource | undefined) {
  const r = scopedRouter(root);
  r.get('/capability', async (db, _req, res) => res.json({ design: await canDesign(db, activeUser(res)) }));
  r.get('/', async (db, _req, res) => {
    const a = activeUser(res);
    await requireDesigner(db, a);
    const admin = a.role === 'admin';
    const templates = (await db.execute(sql`select ${columns} from flow_templates order by archived,name,id`))
      .rows;
    const targets = await directory(db, a.organizationId);
    const members = admin ? (await db.execute(userList)).rows : [];
    const groups = admin
      ? (
          await db.execute(
            sql`select g.id,g.name,coalesce(array_agg(m.user_id order by m.user_id) filter(where m.user_id is not null),'{}') "userIds" from flow_groups g left join flow_group_members m on m.group_id=g.id and m.organization_id=g.organization_id group by g.id order by g.name`,
          )
        ).rows
      : [];
    const erpUnits = admin
      ? (
          await db.execute(
            sql`select id,name,active,department_id as "departmentId" from flow_erp_units order by name,id`,
          )
        ).rows
      : [];
    res.json({
      templates,
      targets,
      admin,
      members,
      groups,
      erpUnits,
      erpConfigured: erp?.org === a.organizationId,
    });
  });
  r.post('/templates', async (db, req, res) =>
    res.status(201).json(await save(db, activeUser(res), null, req.body)),
  );
  r.put('/templates/:id', async (db, req, res) =>
    res.json(await save(db, activeUser(res), paramId(req), req.body)),
  );
  r.post('/templates/:id/archive', async (db, req, res) => {
    const a = activeUser(res),
      key = paramId(req),
      { revision } = z.object({ revision: id }).strict().parse(req.body);
    await db.transaction(async (tx) => {
      await requireDesigner(tx, a);
      const rows = await tx.execute(
        sql`update flow_templates set archived=true,revision=revision+1,updated_by=${a.id},updated_at=now() where id=${key} and revision=${revision} and not archived returning id`,
      );
      ensure(rows.rows.length, 409, 'Şablon değişmiş veya arşivlenmiş.');
      await event(tx, a, 'archive', String(key));
    });
    res.json({ id: key });
  });
  r.put('/designers/:id', async (db, req, res) => {
    const a = activeUser(res);
    requireAdmin(a);
    const key = paramId(req),
      { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    await db.transaction(async (tx) => {
      if (enabled) {
        await verifyUsers(tx, [key]);
        await tx.execute(
          sql`insert into flow_designers(user_id,granted_by) values(${key},${a.id}) on conflict do nothing`,
        );
      } else await tx.execute(sql`delete from flow_designers where user_id=${key}`);
      await event(tx, a, enabled ? 'grant-design' : 'revoke-design', String(key));
    });
    res.json({ id: key });
  });
  r.post('/groups', async (db, req, res) => {
    const a = activeUser(res);
    requireAdmin(a);
    const input = z
      .object({ id: id.optional(), name: requiredText(120), userIds: z.array(id).max(2000) })
      .strict()
      .parse(req.body);
    const ids = [...new Set(input.userIds)];
    const key = await db.transaction(async (tx) => {
      await verifyUsers(tx, ids);
      const g = first(
        (
          await tx.execute<{ id: number }>(
            input.id
              ? sql`update flow_groups set name=${input.name} where id=${input.id} returning id`
              : sql`insert into flow_groups(name) values(${input.name}) returning id`,
          )
        ).rows,
      );
      await tx.execute(sql`delete from flow_group_members where group_id=${g.id}`);
      if (ids.length)
        await tx.execute(
          sql`insert into flow_group_members(group_id,user_id) select ${g.id},n::int from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) n`,
        );
      await event(tx, a, 'role-members', String(g.id));
      return g.id;
    });
    res.json({ id: key });
  });
  r.post('/erp/sync', async (db, _req, res) => {
    const a = activeUser(res);
    requireAdmin(a);
    ensure(erp && erp.org === a.organizationId, 409, 'Bu kurum için ERP bağlantısı yapılandırılmamış.');
    const rows = await readErpUnits(erp);
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(33610,${a.organizationId})`);
      await tx.execute(sql`update flow_erp_units set active=false`);
      if (rows.length)
        await tx.execute(sql`insert into flow_erp_units(id,tenant_id,name,active) select d.id,${erp.tenant}::uuid,d.name,true from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as d(id uuid,name text)
      on conflict(organization_id,id) do update set name=excluded.name,active=true,tenant_id=excluded.tenant_id,department_id=case when flow_erp_units.tenant_id=excluded.tenant_id then flow_erp_units.department_id else null end`);
      await event(tx, a, 'erp-sync', String(rows.length));
    });
    res.json({ id: a.organizationId });
  });
  r.put('/erp/:unit', async (db, req, res) => {
    const a = activeUser(res);
    requireAdmin(a);
    const unit = z.uuid().parse(req.params.unit),
      { departmentId } = z.object({ departmentId: id.nullable() }).strict().parse(req.body);
    await db.transaction(async (tx) => {
      first(
        (
          await tx.execute(
            sql`update flow_erp_units set department_id=${departmentId} where id=${unit}::uuid and active returning id`,
          )
        ).rows,
      );
      await event(tx, a, 'map-department', unit + '/' + (departmentId ?? ''));
    });
    res.json({ id: a.organizationId });
  });
  return r.router;
}
