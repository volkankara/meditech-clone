import { scopedRouter } from '../../shared/scoped-router';
import { z } from 'zod';
import {
  id,
  attendanceFilter,
  attendanceInput,
  assignmentInput,
  blacklistInput,
  closedFilter,
  liftInput,
  sgkFilter,
  sgkInput,
} from '@portal/contracts';
import type { RootDatabase } from '../../shared/db';
import { activeUser, paramId } from '../../shared/http';
import * as records from './registers.service';

export function hrRegisterRoutes(root: RootDatabase) {
  const r = scopedRouter(root);
  r.get('/attendance', async (db, req, res) =>
    res.json(await records.attendanceList(db, activeUser(res), attendanceFilter.parse(req.query))),
  );
  r.get('/distribution', async (db, req, res) =>
    res.json(await records.distributionList(db, activeUser(res), attendanceFilter.parse(req.query))),
  );
  r.post('/attendance', async (db, req, res) =>
    res
      .status(201)
      .json(await records.saveAttendance(db, activeUser(res), attendanceInput.parse(req.body))),
  );
  r.put('/attendance/:id', async (db, req, res) =>
    res.json(
      await records.saveAttendance(db, activeUser(res), attendanceInput.parse(req.body), {
        id: paramId(req),
        revision: z.object({ revision: id }).parse(req.body).revision,
      }),
    ),
  );
  r.get('/assignments', async (db, req, res) =>
    res.json(await records.assignmentList(db, activeUser(res), closedFilter.parse(req.query))),
  );
  r.post('/assignments', async (db, req, res) =>
    res
      .status(201)
      .json(await records.addAssignment(db, activeUser(res), assignmentInput.parse(req.body))),
  );
  r.post('/assignments/:id/finish', async (db, req, res) =>
    res.json(await records.finishAssignment(db, activeUser(res), paramId(req))),
  );
  r.get('/blacklist', async (db, req, res) =>
    res.json(await records.blacklistList(db, activeUser(res), closedFilter.parse(req.query))),
  );
  r.post('/blacklist', async (db, req, res) =>
    res
      .status(201)
      .json(await records.addBlacklist(db, activeUser(res), blacklistInput.parse(req.body))),
  );
  r.post('/blacklist/:id/lift', async (db, req, res) =>
    res.json(
      await records.liftBlacklist(db, activeUser(res), paramId(req), liftInput.parse(req.body).note),
    ),
  );
  r.get('/sgk', async (db, req, res) =>
    res.json(await records.sgkList(db, activeUser(res), sgkFilter.parse(req.query))),
  );
  r.post('/sgk', async (db, req, res) =>
    res.status(201).json(await records.addSgk(db, activeUser(res), sgkInput.parse(req.body))),
  );
  return r.router;
}
