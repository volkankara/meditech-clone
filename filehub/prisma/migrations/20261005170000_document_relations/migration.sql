CREATE TABLE "DocumentRelation" (
  "id" UUID NOT NULL,
  "sourceDocumentId" UUID NOT NULL,
  "targetDocumentId" UUID NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  "removedAt" TIMESTAMP(3),
  "removedById" UUID,
  CONSTRAINT "DocumentRelation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DocumentRelation_sourceDocumentId_fkey" FOREIGN KEY ("sourceDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DocumentRelation_targetDocumentId_fkey" FOREIGN KEY ("targetDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DocumentRelation_kind_check" CHECK ("kind" IN ('CONTAINS', 'REFERENCES', 'SUPERSEDES', 'RELATED')),
  CONSTRAINT "DocumentRelation_no_self" CHECK ("sourceDocumentId" <> "targetDocumentId"),
  CONSTRAINT "DocumentRelation_canonical_related" CHECK ("kind" <> 'RELATED' OR "sourceDocumentId" < "targetDocumentId"),
  CONSTRAINT "DocumentRelation_removal_check" CHECK (("removedAt" IS NULL AND "removedById" IS NULL) OR ("removedAt" IS NOT NULL AND "removedById" IS NOT NULL AND "removedAt" >= "createdAt"))
);
CREATE UNIQUE INDEX "DocumentRelation_active_unique" ON "DocumentRelation"("sourceDocumentId", "targetDocumentId", "kind") WHERE "removedAt" IS NULL;
CREATE INDEX "DocumentRelation_sourceDocumentId_removedAt_id_idx" ON "DocumentRelation"("sourceDocumentId", "removedAt", "id");
CREATE INDEX "DocumentRelation_targetDocumentId_removedAt_id_idx" ON "DocumentRelation"("targetDocumentId", "removedAt", "id");

CREATE FUNCTION protect_document_relation_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Document relation history cannot be deleted';
  END IF;
  IF OLD."removedAt" IS NOT NULL
     OR ROW(NEW."id", NEW."sourceDocumentId", NEW."targetDocumentId", NEW."kind", NEW."createdById", NEW."createdAt")
       IS DISTINCT FROM ROW(OLD."id", OLD."sourceDocumentId", OLD."targetDocumentId", OLD."kind", OLD."createdById", OLD."createdAt")
     OR NEW."removedAt" IS NULL OR NEW."removedById" IS NULL THEN
    RAISE EXCEPTION 'Document relations may only be removed once, not rewritten';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "DocumentRelation_history" BEFORE UPDATE OR DELETE ON "DocumentRelation" FOR EACH ROW EXECUTE FUNCTION protect_document_relation_history();

-- Contains/supersedes share one acyclic dependency graph; references and related may form cycles.
CREATE FUNCTION prevent_document_relation_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('dms-document-relations-v1', 0));
  IF NEW."removedAt" IS NULL AND NEW."kind" IN ('CONTAINS', 'SUPERSEDES') AND EXISTS (
    WITH RECURSIVE reachable(id) AS (
      SELECT NEW."targetDocumentId"
      UNION
      SELECT r."targetDocumentId" FROM "DocumentRelation" r JOIN reachable p ON r."sourceDocumentId" = p.id
      WHERE r."removedAt" IS NULL AND r."kind" IN ('CONTAINS', 'SUPERSEDES')
    ) SELECT 1 FROM reachable WHERE id = NEW."sourceDocumentId"
  ) THEN
    RAISE EXCEPTION 'Document relation would create a cycle' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "DocumentRelation_no_cycle" BEFORE INSERT ON "DocumentRelation" FOR EACH ROW EXECUTE FUNCTION prevent_document_relation_cycle();
