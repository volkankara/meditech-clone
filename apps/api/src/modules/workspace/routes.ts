import { scopedRouter } from '../../shared/scoped-router';
import { approvalFilter } from '@portal/contracts';
import type { RootDatabase } from '../../shared/db';
import { activeUser } from '../../shared/http';
import { departmentList } from '../hr/service';
import { categoryList } from '../documents/service';
import { approvals, overviewData } from './service';

export function workspaceRoutes(root: RootDatabase) {
  const router = scopedRouter(root);
  router.get('/lookups', async (db, _req, res) => {
    const departments = await departmentList(db);
    const categories = await categoryList(db);
    res.json({ departments, categories });
  });
  router.get('/overview', async (db, _req, res) => res.json(await overviewData(db, activeUser(res))));
  router.get('/approvals', async (db, req, res) =>
    res.json(await approvals(db, activeUser(res), approvalFilter.parse(req.query))),
  );
  return router.router;
}
