import { documentScope } from '../documents/service';
import { documents, revisions } from '../documents/schema';
import { and, eq, sql } from 'drizzle-orm';
import { actionInput, recordQuery, requiredText, verificationInput } from '@portal/contracts';
import type { RootDatabase } from '../../shared/db';
import { scopedRouter } from '../../shared/scoped-router';
import { activeUser, ensure, first, paramId } from '../../shared/http';
import { siteAccess } from '../organization/routes';

export function qualityRoutes(root: RootDatabase) {
  const r = scopedRouter(root);
  const base = '/workplaces/:site/actions';
  r.get(base, async (db, req, res) => {
    const actor = activeUser(res),
      site = await siteAccess(db, actor, paramId(req, 'site'));
    const monitor = actor.role === 'admin' || site.permission !== 'member';
    const filter = recordQuery.parse(req.query);
    res.json(
      (
        await db.execute(sql`SELECT a.id, a.report_id AS "reportId", r.description, a.plan,
      a.assignee_id AS "assigneeId", u.name AS assignee, a.due_date::text AS "dueDate",
      a.evidence, a.verification, a.document_id AS "documentId", a.document_version AS "documentVersion" FROM quality_actions a JOIN users u ON u.id = a.assignee_id
      JOIN safety_reports r ON r.id = a.report_id WHERE a.workplace_id = ${site.id}
      AND (${monitor} OR a.assignee_id = ${actor.id})
      ${filter.id ? sql`AND a.id = ${filter.id}` : sql``}
      ${filter.before ? sql`AND a.id < ${filter.before}` : sql``}
      ORDER BY a.id DESC LIMIT ${filter.limit}`)
      ).rows,
    );
  });
  r.get(base + '/assignees', async (db, req, res) => {
    const actor = activeUser(res),
      site = await siteAccess(db, actor, paramId(req, 'site'));
    ensure(actor.role === 'admin' || site.permission !== 'member', 403, 'Atama yetkisi gerekir.');
    res.json(
      (
        await db.execute(sql`SELECT u.id, u.name FROM users u JOIN organization_members m ON m.user_id = u.id
      LEFT JOIN employees e ON e.id = m.employee_id
      LEFT JOIN workplace_members w ON w.user_id = u.id AND w.workplace_id = ${site.id}
      WHERE (m.role = 'admin' OR w.user_id IS NOT NULL) AND (m.employee_id IS NULL OR e.status = 'active')
      ORDER BY u.name, u.id`)
      ).rows,
    );
  });
  r.post(base, async (db, req, res) => {
    const actor = activeUser(res),
      site = await siteAccess(db, actor, paramId(req, 'site'));
    ensure(
      actor.role === 'admin' || site.permission !== 'member',
      403,
      'Faaliyet açma yetkisi gerekir.',
    );
    const input = actionInput.parse(req.body);
    const result = await db.execute(sql`INSERT INTO quality_actions
      (organization_id, workplace_id, report_id, assignee_id, due_date, plan, created_by)
      SELECT ${actor.organizationId}, ${site.id}, r.id, m.user_id, ${input.dueDate}::date, ${input.plan}, ${actor.id}
      FROM safety_reports r JOIN organization_members m ON m.user_id = ${input.assigneeId}
      LEFT JOIN workplace_members w ON w.user_id = m.user_id AND w.workplace_id = r.workplace_id
      LEFT JOIN employees e ON e.id = m.employee_id
      WHERE r.workplace_id = ${site.id} AND r.id = ${input.reportId} AND r.assessment IS NOT NULL
      AND (m.role = 'admin' OR w.user_id IS NOT NULL) AND (m.employee_id IS NULL OR e.status = 'active') RETURNING id`);
    res
      .status(201)
      .json(first(result.rows, 'Değerlendirilmiş bildirim veya yetkili sorumlu bulunamadı.'));
  });
  r.put(base + '/:id/evidence', async (db, req, res) => {
    const actor = activeUser(res),
      site = await siteAccess(db, actor, paramId(req, 'site'));
    const evidence = requiredText(3000).parse(req.body.evidence);
    const result =
      await db.execute(sql`UPDATE quality_actions SET evidence = ${evidence}, completed_at = now()
      WHERE workplace_id = ${site.id} AND id = ${paramId(req)} AND assignee_id = ${actor.id}
      AND evidence IS NULL RETURNING id`);
    res.json(first(result.rows, 'Tamamlanacak faaliyet bulunamadı.'));
  });
  r.put(base + '/:id/verify', async (db, req, res) => {
    const actor = activeUser(res),
      site = await siteAccess(db, actor, paramId(req, 'site'));
    ensure(
      actor.role === 'admin' || site.permission === 'quality',
      403,
      'Kalite doğrulama yetkisi gerekir.',
    );
    const { verification, document } = verificationInput.parse(req.body);
    const row = await db.transaction(async (tx) => {
      if (document) {
        const version = await tx
          .select({ id: documents.id })
          .from(documents)
          .innerJoin(revisions, eq(documents.id, revisions.documentId))
          .where(
            and(
              documentScope(actor),
              eq(documents.id, document.id),
              eq(revisions.version, document.version),
              eq(revisions.state, 'published'),
            ),
          )
          .for('share');
        first(version, 'Yayımlanmış doküman sürümüne erişilemiyor.');
      }
      const result = await tx.execute(sql`UPDATE quality_actions SET verification = ${verification},
        document_id = ${document?.id ?? null}, document_version = ${document?.version ?? null},
        verified_by = ${actor.id}, verified_at = now() WHERE workplace_id = ${site.id} AND id = ${paramId(req)}
        AND assignee_id <> ${actor.id} AND evidence IS NOT NULL AND verification IS NULL RETURNING id`);
      return first(result.rows, 'Bağımsız doğrulama bekleyen faaliyet bulunamadı.');
    });
    res.json(row);
  });
  return r.router;
}
