import { Router } from 'express';
import { approvalFilter } from '@portal/contracts';
import type { Database } from '../../shared/db';
import { activeUser } from '../../shared/http';
import { departmentList } from '../hr/service';
import { categoryList } from '../documents/service';
import { approvals, overviewData } from './service';

export function workspaceRoutes(db: Database) {
  const router = Router();
  router.get('/lookups', async (_req, res) => {
    const [departments, categories] = await Promise.all([departmentList(db), categoryList(db)]);
    res.json({ departments, categories });
  });
  router.get('/overview', async (_req, res) => res.json(await overviewData(db, activeUser(res))));
  router.get('/approvals', async (req, res) =>
    res.json(await approvals(db, activeUser(res), approvalFilter.parse(req.query))),
  );
  return router;
}
