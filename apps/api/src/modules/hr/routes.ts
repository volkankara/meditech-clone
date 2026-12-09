import { scopedRouter } from '../../shared/scoped-router';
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
import type { RootDatabase } from '../../shared/db';
import { activeUser, first, paramId } from '../../shared/http';
import * as hr from './service';
import { hrRegisterRoutes } from './registers.routes';

export function hrRoutes(root: RootDatabase) {
  const router = scopedRouter(root);
  router.router.use(hrRegisterRoutes(root));
  router.get('/employees', async (db, req, res) =>
    res.json(await hr.listEmployees(db, employeeFilter.parse(req.query))),
  );
  router.get('/employees/:id', async (db, req, res) => res.json(await hr.employeeCard(db, paramId(req))));
  router.post('/employees', async (db, req, res) =>
    res
      .status(201)
      .json(await hr.saveEmployee(db, activeUser(res), null, employeeInput.parse(req.body))),
  );
  router.put('/employees/:id', async (db, req, res) =>
    res.json(await hr.saveEmployee(db, activeUser(res), paramId(req), employeeInput.parse(req.body))),
  );
  router.post('/departments', async (db, req, res) =>
    res
      .status(201)
      .json(await hr.saveDepartment(db, activeUser(res), null, departmentInput.parse(req.body))),
  );
  router.put('/departments/:id', async (db, req, res) =>
    res.json(
      await hr.saveDepartment(db, activeUser(res), paramId(req), departmentInput.parse(req.body)),
    ),
  );
  router.get('/leaves', async (db, req, res) =>
    res.json(await hr.listLeaves(db, activeUser(res), leaveFilter.parse(req.query))),
  );
  router.get('/leaves/:id', async (db, req, res) =>
    res.json(
      first((await hr.listLeaves(db, activeUser(res), leaveFilter.parse({}), paramId(req))).items),
    ),
  );
  router.post('/leaves', async (db, req, res) =>
    res.status(201).json(await hr.createLeave(db, activeUser(res), leaveInput.parse(req.body))),
  );
  router.post('/leaves/:id/decision', async (db, req, res) =>
    res.json(await hr.closeLeave(db, activeUser(res), paramId(req), decision.parse(req.body))),
  );
  router.post('/leaves/:id/cancel', async (db, req, res) =>
    res.json(await hr.closeLeave(db, activeUser(res), paramId(req), 'cancel')),
  );
  router.get('/onboardings', async (db, req, res) =>
    res.json(await hr.listOnboardings(db, activeUser(res), onboardingFilter.parse(req.query))),
  );
  router.post('/onboardings', async (db, req, res) =>
    res
      .status(201)
      .json(await hr.createOnboarding(db, activeUser(res), onboardingInput.parse(req.body))),
  );
  router.put('/onboardings/:id/tasks/:taskId', async (db, req, res) =>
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
  return router.router;
}
