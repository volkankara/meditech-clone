import { Router } from 'express';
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
import type { Database } from '../../shared/db';
import { activeUser, paramId } from '../../shared/http';
import * as records from './registers.service';

export function hrRegisterRoutes(db: Database) {
  const r = Router();
  r.get('/attendance', async (req, res) =>
    res.json(await records.attendanceList(db, activeUser(res), attendanceFilter.parse(req.query))),
  );
  r.get('/distribution', async (req, res) =>
    res.json(await records.distributionList(db, activeUser(res), attendanceFilter.parse(req.query))),
  );
  r.post('/attendance', async (req, res) =>
    res
      .status(201)
      .json(await records.saveAttendance(db, activeUser(res), attendanceInput.parse(req.body))),
  );
  r.put('/attendance/:id', async (req, res) =>
    res.json(
      await records.saveAttendance(db, activeUser(res), attendanceInput.parse(req.body), {
        id: paramId(req),
        revision: z.object({ revision: id }).parse(req.body).revision,
      }),
    ),
  );
  r.get('/assignments', async (req, res) =>
    res.json(await records.assignmentList(db, activeUser(res), closedFilter.parse(req.query))),
  );
  r.post('/assignments', async (req, res) =>
    res
      .status(201)
      .json(await records.addAssignment(db, activeUser(res), assignmentInput.parse(req.body))),
  );
  r.post('/assignments/:id/finish', async (req, res) =>
    res.json(await records.finishAssignment(db, activeUser(res), paramId(req))),
  );
  r.get('/blacklist', async (req, res) =>
    res.json(await records.blacklistList(db, activeUser(res), closedFilter.parse(req.query))),
  );
  r.post('/blacklist', async (req, res) =>
    res
      .status(201)
      .json(await records.addBlacklist(db, activeUser(res), blacklistInput.parse(req.body))),
  );
  r.post('/blacklist/:id/lift', async (req, res) =>
    res.json(
      await records.liftBlacklist(db, activeUser(res), paramId(req), liftInput.parse(req.body).note),
    ),
  );
  r.get('/sgk', async (req, res) =>
    res.json(await records.sgkList(db, activeUser(res), sgkFilter.parse(req.query))),
  );
  r.post('/sgk', async (req, res) =>
    res.status(201).json(await records.addSgk(db, activeUser(res), sgkInput.parse(req.body))),
  );
  return r;
}
