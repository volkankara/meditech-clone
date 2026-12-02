import { Router } from 'express';
import {
  departmentInput,
  decision,
  employeeFilter,
  employeeInput,
  leaveFilter,
  leaveInput,
  onboardingFilter,
  onboardingInput,
  updateTask,
} from '@portal/contracts';
import type { Database } from '../../shared/db';
import { activeUser, first, paramId } from '../../shared/http';
import * as hr from './service';
import { hrRegisterRoutes } from './registers.routes';

export function hrRoutes(db: Database) {
  const router = Router();
  router.use(hrRegisterRoutes(db));
  router.get('/employees', async (req, res) =>
    res.json(await hr.listEmployees(db, employeeFilter.parse(req.query))),
  );
  router.get('/employees/:id', async (req, res) => res.json(await hr.employeeCard(db, paramId(req))));
  router.post('/employees', async (req, res) =>
    res
      .status(201)
      .json(await hr.saveEmployee(db, activeUser(res), null, employeeInput.parse(req.body))),
  );
  router.put('/employees/:id', async (req, res) =>
    res.json(await hr.saveEmployee(db, activeUser(res), paramId(req), employeeInput.parse(req.body))),
  );
  router.post('/departments', async (req, res) =>
    res
      .status(201)
      .json(await hr.saveDepartment(db, activeUser(res), null, departmentInput.parse(req.body))),
  );
  router.put('/departments/:id', async (req, res) =>
    res.json(
      await hr.saveDepartment(db, activeUser(res), paramId(req), departmentInput.parse(req.body)),
    ),
  );
  router.get('/leaves', async (req, res) =>
    res.json(await hr.listLeaves(db, activeUser(res), leaveFilter.parse(req.query))),
  );
  router.get('/leaves/:id', async (req, res) =>
    res.json(
      first((await hr.listLeaves(db, activeUser(res), leaveFilter.parse({}), paramId(req))).items),
    ),
  );
  router.post('/leaves', async (req, res) =>
    res.status(201).json(await hr.createLeave(db, activeUser(res), leaveInput.parse(req.body))),
  );
  router.post('/leaves/:id/decision', async (req, res) =>
    res.json(await hr.closeLeave(db, activeUser(res), paramId(req), decision.parse(req.body))),
  );
  router.post('/leaves/:id/cancel', async (req, res) =>
    res.json(await hr.closeLeave(db, activeUser(res), paramId(req), 'cancel')),
  );
  router.get('/onboardings', async (req, res) =>
    res.json(await hr.listOnboardings(db, activeUser(res), onboardingFilter.parse(req.query))),
  );
  router.post('/onboardings', async (req, res) =>
    res
      .status(201)
      .json(await hr.createOnboarding(db, activeUser(res), onboardingInput.parse(req.body))),
  );
  router.put('/onboardings/:id/tasks/:taskId', async (req, res) =>
    res.json(
      await hr.setTask(
        db,
        activeUser(res),
        paramId(req),
        paramId(req, 'taskId'),
        updateTask.parse(req.body).done,
      ),
    ),
  );
  return router;
}
