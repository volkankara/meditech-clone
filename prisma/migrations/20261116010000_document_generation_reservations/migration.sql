CREATE TABLE "DocumentGenerationRequest" (
  "id" UUID PRIMARY KEY,
  "userId" UUID NOT NULL,
  "spaceId" UUID NOT NULL,
  "templateVersionId" UUID NOT NULL,
  "fingerprint" CHAR(64) NOT NULL,
  "metadata" JSONB NOT NULL,
  "issued" JSONB NOT NULL,
  "leaseToken" UUID NOT NULL,
  "leaseExpiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now())
);

CREATE FUNCTION protect_document_generation_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR
    ROW(NEW."id", NEW."userId", NEW."spaceId", NEW."templateVersionId", NEW."fingerprint", NEW."metadata", NEW."issued", NEW."createdAt")
    IS DISTINCT FROM
    ROW(OLD."id", OLD."userId", OLD."spaceId", OLD."templateVersionId", OLD."fingerprint", OLD."metadata", OLD."issued", OLD."createdAt") THEN
    RAISE EXCEPTION 'Document generation reservations are immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "DocumentGenerationRequest_immutable"
BEFORE UPDATE OR DELETE ON "DocumentGenerationRequest"
FOR EACH ROW EXECUTE FUNCTION protect_document_generation_request();
