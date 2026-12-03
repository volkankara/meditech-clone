CREATE OR REPLACE FUNCTION prevent_activity_log_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ActivityLog is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER activity_log_append_only
BEFORE UPDATE OR DELETE ON "ActivityLog"
FOR EACH ROW
EXECUTE FUNCTION prevent_activity_log_mutation();
