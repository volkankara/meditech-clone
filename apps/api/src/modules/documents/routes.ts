import { Router } from 'express';
import {
  categoryInput,
  decision,
  docFilter,
  documentInput,
  expectedRevision,
  nextRevision,
  permissionsInput,
} from '@portal/contracts';
import type { Database } from '../../shared/db';
import { activeUser, paramId } from '../../shared/http';
import * as docs from './service';
import { documentRegisterRoutes } from './registers.routes';

export function documentRoutes(db: Database) {
  const router = Router();
  router.use(documentRegisterRoutes(db));
  router.get('/', async (req, res) =>
    res.json(await docs.listDocuments(db, activeUser(res), docFilter.parse(req.query))),
  );
  router.post('/', async (req, res) =>
    res.status(201).json(await docs.createDocument(db, activeUser(res), documentInput.parse(req.body))),
  );
  router.post('/categories', async (req, res) =>
    res
      .status(201)
      .json(await docs.saveCategory(db, activeUser(res), null, categoryInput.parse(req.body).name)),
  );
  router.put('/categories/:id', async (req, res) =>
    res.json(
      await docs.saveCategory(db, activeUser(res), paramId(req), categoryInput.parse(req.body).name),
    ),
  );
  router.get('/:id', async (req, res) =>
    res.json(await docs.getDocument(db, activeUser(res), paramId(req))),
  );
  router.put('/:id/access', async (req, res) =>
    res.json(
      await docs.changeAccess(db, activeUser(res), paramId(req), permissionsInput.parse(req.body)),
    ),
  );
  router.post('/:id/versions', async (req, res) => {
    const input = nextRevision.parse(req.body);
    res
      .status(201)
      .json(
        await docs.addRevision(db, activeUser(res), paramId(req), input.expectedVersion, input.revision),
      );
  });
  router.post('/:id/submit', async (req, res) =>
    res.json(
      await docs.reviewDocument(
        db,
        activeUser(res),
        paramId(req),
        expectedRevision.parse(req.body).expectedVersion,
        'submit',
      ),
    ),
  );
  router.post('/:id/decision', async (req, res) =>
    res.json(
      await docs.reviewDocument(
        db,
        activeUser(res),
        paramId(req),
        expectedRevision.parse(req.body).expectedVersion,
        decision.parse(req.body),
      ),
    ),
  );
  router.post('/:id/archive', async (req, res) =>
    res.json(
      await docs.archiveDocument(
        db,
        activeUser(res),
        paramId(req),
        expectedRevision.parse(req.body).expectedVersion,
      ),
    ),
  );
  router.get('/:id/versions/:version/download', async (req, res) => {
    const file = await docs.download(db, activeUser(res), paramId(req), paramId(req, 'version'));
    res.attachment(file.name).type('application/octet-stream').send(file.content);
  });
  return router;
}
