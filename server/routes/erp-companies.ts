import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { companySource } from "../dms/company-snapshot.js";
import { authorizeCompanyLookup, searchErpCompanies } from "../services/erp-companies.js";
import { requireAuth } from "../services/auth.js";

export async function erpCompanyRoutes(app: FastifyInstance, config: AppConfig) {
  app.get("/api/dms/erp/companies", { preHandler: [requireAuth], config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request) => {
    const query = z.object({ source: companySource, q: z.string().trim().min(2).max(120) }).strict().parse(request.query);
    await authorizeCompanyLookup(config, request.auth!.userId);
    return { companies: await searchErpCompanies(config, query.source, query.q) };
  });
}
