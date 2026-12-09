import { sql } from 'drizzle-orm';
import { assignmentPeriod, memberAccess, requiredText, type Actor } from '@portal/contracts';
import { z } from 'zod';
import { activeUser, ensure, first, paramId } from '../../shared/http';
import type { RootDatabase, Database } from '../../shared/db';
import { scopedRouter } from '../../shared/scoped-router';

export async function siteAccess(db: Database, actor: Actor, workplaceId: number) {
  const sites = await db.execute<{ id: number; permission: 'member' | 'safety' | 'quality' }>(sql`
    SELECT w.id, coalesce(m.permission, 'member') AS permission FROM workplaces w LEFT JOIN workplace_members m
      ON w.id = m.workplace_id AND m.user_id = ${actor.id}
    WHERE w.id = ${workplaceId} AND (${actor.role === 'admin'} OR m.user_id IS NOT NULL)`);
  return first(sites.rows, 'İşyerine erişilemiyor.');
}
export function organizationRoutes(root: RootDatabase) {
  const r = scopedRouter(root);
  r.get('/context', async (db, _req, res) => {
    const actor = activeUser(res);
    const sites =
      await db.execute(sql`SELECT w.id, w.name, coalesce(m.permission, 'member') AS permission
      FROM workplaces w LEFT JOIN workplace_members m ON w.id = m.workplace_id AND m.user_id = ${actor.id}
      WHERE ${actor.role === 'admin'} OR m.user_id IS NOT NULL ORDER BY w.name, w.id`);
    res.json({
      organization: actor.organizations.find((o) => o.id === actor.organizationId),
      organizations: actor.organizations,
      sites: sites.rows,
    });
  });
  r.post('/workplaces', async (db, req, res) => {
    const actor = activeUser(res);
    ensure(actor.role === 'admin', 403, 'Kurum yöneticisi yetkisi gerekir.');
    const name = requiredText(120).parse(req.body.name);
    const result = await db.execute(sql`INSERT INTO workplaces (name) VALUES (${name}) RETURNING id`);
    res.status(201).json(first(result.rows));
  });
  r.get('/members', async (db, _req, res) => {
    ensure(activeUser(res).role === 'admin', 403, 'Kurum yöneticisi yetkisi gerekir.');
    res.json(
      (
        await db.execute(sql`SELECT u.id, u.name, m.role FROM users u JOIN organization_members m
      ON u.id = m.user_id ORDER BY u.name, u.id`)
      ).rows,
    );
  });
  r.get('/workplaces/:id/access', async (db, req, res) => {
    ensure(activeUser(res).role === 'admin', 403, 'Kurum yöneticisi yetkisi gerekir.');
    const result = await db.execute(sql`SELECT u.id, u.name, m.permission FROM workplace_members m
      JOIN users u ON u.id = m.user_id WHERE m.workplace_id = ${paramId(req)} ORDER BY u.name, u.id`);
    res.json(result.rows);
  });
  r.put('/workplace-access', async (db, req, res) => {
    const actor = activeUser(res);
    ensure(actor.role === 'admin', 403, 'Kurum yöneticisi yetkisi gerekir.');
    const input = memberAccess.parse(req.body);
    await db.execute(sql`INSERT INTO workplace_members (organization_id, workplace_id, user_id, permission)
      VALUES (${actor.organizationId}, ${input.workplaceId}, ${input.userId}, ${input.permission})
      ON CONFLICT (organization_id, workplace_id, user_id) DO UPDATE SET permission = excluded.permission`);
    res.json({ id: input.workplaceId });
  });
  r.post('/workplaces/:id/revoke', async (db, req, res) => {
    ensure(activeUser(res).role === 'admin', 403, 'Kurum yöneticisi yetkisi gerekir.');
    const userId = z.number().int().positive().parse(req.body.userId);
    const result =
      await db.execute(sql`DELETE FROM workplace_members WHERE workplace_id = ${paramId(req)}
      AND user_id = ${userId} RETURNING workplace_id AS id`);
    res.json(first(result.rows));
  });
  r.get('/workplaces/:id/employees', async (db, req, res) => {
    const actor = activeUser(res);
    ensure(actor.role === 'admin', 403, 'Kurum yöneticisi yetkisi gerekir.');
    const result =
      await db.execute(sql`SELECT a.id, e.full_name AS name, a.start_date::text AS "startDate",
      a.end_date::text AS "endDate" FROM employee_workplaces a JOIN employees e ON e.id = a.employee_id
      WHERE a.workplace_id = ${paramId(req)} ORDER BY a.start_date DESC, a.id DESC`);
    res.json(result.rows);
  });
  r.post('/workplaces/:id/employees', async (db, req, res) => {
    const actor = activeUser(res);
    ensure(actor.role === 'admin', 403, 'Kurum yöneticisi yetkisi gerekir.');
    const input = assignmentPeriod.parse(req.body),
      site = paramId(req);
    const row = await db.transaction(async (tx) => {
      first(
        (await tx.execute(sql`SELECT id FROM employees WHERE id = ${input.employeeId} FOR UPDATE`)).rows,
      );
      const overlap =
        await tx.execute(sql`SELECT id FROM employee_workplaces WHERE employee_id = ${input.employeeId}
        AND workplace_id = ${site} AND daterange(start_date, end_date, '[]') &&
        daterange(${input.startDate}::date, ${input.endDate}::date, '[]')`);
      ensure(!overlap.rows.length, 409, 'Bu tarihlerde aynı işyerinde personel ataması var.');
      return first(
        (
          await tx.execute(sql`INSERT INTO employee_workplaces
        (organization_id, workplace_id, employee_id, start_date, end_date) VALUES
        (${actor.organizationId}, ${site}, ${input.employeeId}, ${input.startDate}, ${input.endDate}) RETURNING id`)
        ).rows,
      );
    });
    res.status(201).json(row);
  });
  r.put('/workplaces/:site/employees/:id/end', async (db, req, res) => {
    ensure(activeUser(res).role === 'admin', 403, 'Kurum yöneticisi yetkisi gerekir.');
    const date = z.iso.date().parse(req.body.endDate);
    const result = await db.execute(sql`UPDATE employee_workplaces SET end_date = ${date}
      WHERE id = ${paramId(req)} AND workplace_id = ${paramId(req, 'site')} AND end_date IS NULL
      AND start_date <= ${date} RETURNING id`);
    res.json(first(result.rows, 'Bu tarihte sona erdirilebilecek bir atama bulunamadı.'));
  });
  return r.router;
}
