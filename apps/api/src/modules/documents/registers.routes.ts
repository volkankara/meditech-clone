import { scopedRouter } from '../../shared/scoped-router';
import { z } from 'zod';
import {
  deliveryFilter,
  deliveryInput,
  docFilter,
  onlineFilter,
  onlineInput,
  paging,
  signatureInput,
} from '@portal/contracts';
import type { RootDatabase } from '../../shared/db';
import { activeUser, paramId } from '../../shared/http';
import { download, getDocument, listDocuments, restoreDocument } from './service';
import * as registers from './registers.service';

export function documentRegisterRoutes(root: RootDatabase) {
  const r = scopedRouter(root);
  r.get('/online', async (db, req, res) =>
    res.json(await registers.onlineList(db, activeUser(res), onlineFilter.parse(req.query))),
  );
  r.post('/online', async (db, req, res) =>
    res.status(201).json(await registers.saveOnline(db, activeUser(res), onlineInput.parse(req.body))),
  );
  r.put('/online/:id', async (db, req, res) =>
    res.json(await registers.saveOnline(db, activeUser(res), onlineInput.parse(req.body), paramId(req))),
  );
  r.get('/archive', async (db, req, res) =>
    res.json(await listDocuments(db, activeUser(res), docFilter.parse(req.query), true)),
  );
  r.get('/archive/:id', async (db, req, res) =>
    res.json(await getDocument(db, activeUser(res), paramId(req), true)),
  );
  r.post('/archive/:id/restore', async (db, req, res) =>
    res.json(await restoreDocument(db, activeUser(res), paramId(req))),
  );
  r.get('/archive/:id/versions/:version/download', async (db, req, res) => {
    const file = await download(db, activeUser(res), paramId(req), paramId(req, 'version'), true);
    res.attachment(file.name).type('application/octet-stream').send(file.content);
  });
  r.get('/signatures', async (db, req, res) =>
    res.json(await registers.signatureList(db, activeUser(res), paging.parse(req.query))),
  );
  r.post('/signatures', async (db, req, res) =>
    res
      .status(201)
      .json(await registers.addSignature(db, activeUser(res), signatureInput.parse(req.body))),
  );
  r.get('/signatures/:id/download', async (db, req, res) => {
    const s = await registers.signatureFile(db, activeUser(res), paramId(req));
    res
      .attachment('dokuman-' + s.documentId + '-v' + s.version + '.p7s')
      .type('application/pkcs7-signature')
      .send(s.cms);
  });
  r.get('/recipients', async (db, req, res) => {
    const f = z
      .object({
        documentId: z.coerce.number().int().positive(),
        version: z.coerce.number().int().positive(),
        q: z.string().trim().max(120).default(''),
      })
      .parse(req.query);
    res.json(await registers.recipients(db, activeUser(res), f, f.q));
  });
  r.get('/deliveries', async (db, req, res) =>
    res.json(await registers.deliveryList(db, activeUser(res), deliveryFilter.parse(req.query))),
  );
  r.post('/deliveries', async (db, req, res) =>
    res
      .status(201)
      .json(await registers.issueDelivery(db, activeUser(res), deliveryInput.parse(req.body))),
  );
  r.post('/deliveries/:id/acknowledge', async (db, req, res) =>
    res.json(await registers.acknowledge(db, activeUser(res), paramId(req))),
  );
  return r.router;
}
