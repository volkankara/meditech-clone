import { sql } from 'drizzle-orm';
import { recordQuery, reportInput, reviewInput } from '@portal/contracts';
import type { RootDatabase } from '../../shared/db';
import { activeUser, ensure, first, paramId } from '../../shared/http';
import { scopedRouter, type ScopedHandler } from '../../shared/scoped-router';
import { siteAccess } from '../organization/routes';

export function safetyRoutes(root: RootDatabase) {
  const r = scopedRouter(root);
  const base = '/workplaces/:site/reports';
  const list = (personal: boolean): ScopedHandler => async (db, req, res) => {
    const actor = activeUser(res),
      site = await siteAccess(db, actor, paramId(req, 'site'));
    const canReview =
      actor.role === 'admin' || site.permission === 'safety' || site.permission === 'quality';
    const showAll = canReview && !personal;
    const filter = recordQuery.parse(req.query);
    res.json(
      (
        await db.execute(sql`SELECT r.id, r.description, r.created_at AS "createdAt",
      u.name AS reporter, r.assessment, a.id AS "actionId",
      CASE WHEN a.verified_at IS NOT NULL THEN 'closed'
           WHEN a.completed_at IS NOT NULL THEN 'awaiting_verification'
           WHEN a.id IS NOT NULL THEN 'open' END AS "actionStatus"
      FROM safety_reports r
      JOIN users u ON u.id = r.reporter_id LEFT JOIN quality_actions a ON a.report_id = r.id
      WHERE r.workplace_id = ${site.id} AND (${showAll} OR r.reporter_id = ${actor.id})
      ${filter.id ? sql`AND r.id = ${filter.id}` : sql``}
      ${filter.before ? sql`AND r.id < ${filter.before}` : sql``}
      ORDER BY r.id DESC LIMIT ${filter.limit}`)
      ).rows,
    );
  };
  r.get(base, list(false));
  r.get(base + '/mine', list(true));
  r.post(base, async (db, req, res) => {
    const actor = activeUser(res),
      site = await siteAccess(db, actor, paramId(req, 'site'));
    const input = reportInput.parse(req.body);
    const record = await db.transaction(async (tx) => {
      const created = await tx.execute(sql`INSERT INTO safety_reports
        (organization_id, workplace_id, reporter_id, operation_id, description)
        VALUES (${actor.organizationId}, ${site.id}, ${actor.id}, ${input.operationId}, ${input.description})
        ON CONFLICT (organization_id, operation_id) DO NOTHING RETURNING id`);
      if (created.rows.length) return { status: 201, item: created.rows[0] };
      const existing =
        await tx.execute(sql`SELECT id FROM safety_reports WHERE operation_id = ${input.operationId}
        AND workplace_id = ${site.id} AND reporter_id = ${actor.id} AND description = ${input.description}`);
      ensure(existing.rows[0], 409, 'İşlem numarası farklı bir bildirim için kullanılmış.');
      return { status: 200, item: existing.rows[0] };
    });
    res.status(record.status).json(record.item);
  });
  r.put(base + '/:id/review', async (db, req, res) => {
    const actor = activeUser(res),
      site = await siteAccess(db, actor, paramId(req, 'site'));
    ensure(actor.role === 'admin' || site.permission === 'safety', 403, 'İSG uzmanı yetkisi gerekir.');
    const { assessment } = reviewInput.parse(req.body);
    const result = await db.execute(sql`UPDATE safety_reports SET assessment = ${assessment},
      reviewed_by = ${actor.id}, reviewed_at = now() WHERE workplace_id = ${site.id}
      AND id = ${paramId(req)} AND assessment IS NULL RETURNING id`);
    res.json(first(result.rows, 'Değerlendirme bekleyen bildirim bulunamadı.'));
  });
  return r.router;
}
