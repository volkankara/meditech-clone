import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { loadDocumentAccess } from "../access/guard.js";
import { relationKindSchema } from "../dms/document-relations.js";
import { relationQuery, relationCandidateQuery } from "../dms/relation-query.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { createDocumentRelation, listDocumentRelations, relationCandidates, removeDocumentRelation } from "../services/document-relations.js";

const params = z.object({ id: z.string().uuid() });
const create = z.object({ targetDocumentId: z.string().uuid(), kind: relationKindSchema, sourceRevision: z.number().int().min(1), targetRevision: z.number().int().min(1) }).strict();
export async function documentRelationRoutes(app: FastifyInstance) {
  app.get("/api/dms/documents/:id/relations", { preHandler: [requireAuth] }, async (request) => {
    const { id } = params.parse(request.params);
    const { after } = relationQuery.parse(request.query);
    return listDocumentRelations(await loadDocumentAccess(id, request.auth!.userId, undefined, request), after, request);
  });
  app.get("/api/dms/documents/:id/relation-candidates", { preHandler: [requireAuth], config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request) => {
    const { id } = params.parse(request.params);
    const { q, after } = relationCandidateQuery.parse(request.query);
    return relationCandidates(await loadDocumentAccess(id, request.auth!.userId, "manage_relations", request), q, after, request);
  });
  app.post("/api/dms/documents/:id/relations", { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const { id } = params.parse(request.params);
    return reply.code(201).send(await createDocumentRelation(request, id, create.parse(request.body)));
  });
  app.delete("/api/dms/documents/:id/relations/:relationId", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id, relationId } = params.extend({ relationId: z.string().uuid() }).parse(request.params);
    return removeDocumentRelation(request, id, relationId);
  });
}
