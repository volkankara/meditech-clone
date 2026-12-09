CREATE TABLE employee_workplaces (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL,
  workplace_id integer NOT NULL,
  employee_id integer NOT NULL,
  start_date date NOT NULL,
  end_date date,
  CHECK (end_date IS NULL OR end_date >= start_date),
  UNIQUE (employee_id, workplace_id, start_date),
  FOREIGN KEY (organization_id, workplace_id) REFERENCES workplaces (organization_id, id),
  FOREIGN KEY (organization_id, employee_id) REFERENCES employees (organization_id, id)
);
ALTER TABLE employee_workplaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY organization_scope ON employee_workplaces TO buray_portal_scoped USING
  (organization_id = current_setting('portal.organization')::integer);
GRANT SELECT, INSERT, UPDATE ON employee_workplaces TO buray_portal_scoped;
GRANT USAGE ON SEQUENCE employee_workplaces_id_seq TO buray_portal_scoped;

ALTER TABLE quality_actions ADD COLUMN document_id integer, ADD COLUMN document_version integer;
ALTER TABLE quality_actions ADD CHECK ((document_id IS NULL) = (document_version IS NULL));
ALTER TABLE quality_actions ADD FOREIGN KEY (organization_id, document_id, document_version)
  REFERENCES document_versions (organization_id, document_id, version);
