CREATE TABLE "organizations" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(160) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workplaces" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"name" varchar(120) NOT NULL
);
--> statement-breakpoint
INSERT INTO organizations (name) VALUES ('Buray Demiryolu');
INSERT INTO workplaces (organization_id, name) VALUES (1, 'Merkez');
ALTER TABLE "employees" DROP CONSTRAINT "employees_code_unique";--> statement-breakpoint
ALTER TABLE "employees" DROP CONSTRAINT "employees_email_unique";--> statement-breakpoint
DROP INDEX "department_name_uq";--> statement-breakpoint
DROP INDEX "category_name_uq";--> statement-breakpoint
DROP INDEX "blacklist_active_reference_uq";--> statement-breakpoint
ALTER TABLE "leaves" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "onboardings" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "onboarding_tasks" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "document_categories" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "document_versions" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance_allocations" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "employee_assignments" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "attendances" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_blacklist" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "sgk_checks" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "document_deliveries" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "online_archive" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "document_signatures" ADD COLUMN "organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "workplaces" ADD CONSTRAINT "workplaces_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "organization_name_uq" ON "organizations" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "workplace_name_uq" ON "workplaces" USING btree ("organization_id",lower("name"));--> statement-breakpoint
ALTER TABLE "leaves" ADD CONSTRAINT "leaves_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboardings" ADD CONSTRAINT "onboardings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_tasks" ADD CONSTRAINT "onboarding_tasks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_categories" ADD CONSTRAINT "document_categories_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_allocations" ADD CONSTRAINT "attendance_allocations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_blacklist" ADD CONSTRAINT "hr_blacklist_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgk_checks" ADD CONSTRAINT "sgk_checks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_deliveries" ADD CONSTRAINT "document_deliveries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_archive" ADD CONSTRAINT "online_archive_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_code_org_uq" ON "employees" USING btree ("organization_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "employee_email_org_uq" ON "employees" USING btree ("organization_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "department_name_uq" ON "departments" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "category_name_uq" ON "document_categories" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "blacklist_active_reference_uq" ON "hr_blacklist" USING btree ("organization_id",lower("reference")) WHERE "hr_blacklist"."lifted_at" is null;
-- Unique parent keys also support tenant-aware foreign keys.
ALTER TABLE workplaces ADD UNIQUE (organization_id, id);
ALTER TABLE employees ADD UNIQUE (organization_id, id);
CREATE TABLE organization_members (
  organization_id integer NOT NULL REFERENCES organizations,
  user_id integer NOT NULL REFERENCES users,
  role portal_role NOT NULL,
  employee_id integer,
  PRIMARY KEY (organization_id, user_id),
  UNIQUE (organization_id, employee_id),
  FOREIGN KEY (organization_id, employee_id) REFERENCES employees (organization_id, id)
);

CREATE TABLE workplace_members (
  organization_id integer NOT NULL,
  workplace_id integer NOT NULL,
  user_id integer NOT NULL,
  permission text NOT NULL CHECK (permission IN ('member', 'safety', 'quality')),
  PRIMARY KEY (organization_id, workplace_id, user_id),
  FOREIGN KEY (organization_id, workplace_id) REFERENCES workplaces (organization_id, id),
  FOREIGN KEY (organization_id, user_id) REFERENCES organization_members
);

INSERT INTO organization_members SELECT 1, id, role, employee_id FROM users;
INSERT INTO workplace_members SELECT 1, 1, id, 'member' FROM users;

-- The legacy account creation path continues to provision the first institution.
CREATE FUNCTION portal_initial_membership() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE tenant integer := coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer;
BEGIN
  INSERT INTO organization_members VALUES (tenant, NEW.id, NEW.role, NEW.employee_id);
  IF tenant = 1 THEN INSERT INTO workplace_members VALUES (1, 1, NEW.id, 'member'); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER initial_membership AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION portal_initial_membership();

CREATE TABLE safety_reports (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL,
  workplace_id integer NOT NULL,
  reporter_id integer NOT NULL,
  operation_id uuid NOT NULL,
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  assessment text,
  reviewed_by integer,
  reviewed_at timestamptz,
  UNIQUE (organization_id, operation_id),
  UNIQUE (organization_id, workplace_id, id),
  FOREIGN KEY (organization_id, workplace_id) REFERENCES workplaces (organization_id, id),
  FOREIGN KEY (organization_id, reporter_id) REFERENCES organization_members,
  FOREIGN KEY (organization_id, reviewed_by) REFERENCES organization_members
);
CREATE TABLE quality_actions (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL,
  workplace_id integer NOT NULL,
  report_id integer NOT NULL UNIQUE,
  plan text NOT NULL,
  assignee_id integer NOT NULL,
  due_date date NOT NULL,
  created_by integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  evidence text,
  completed_at timestamptz,
  verification text,
  verified_by integer,
  verified_at timestamptz,
  FOREIGN KEY (organization_id, workplace_id, report_id) REFERENCES safety_reports (organization_id, workplace_id, id),
  FOREIGN KEY (organization_id, assignee_id) REFERENCES organization_members,
  FOREIGN KEY (organization_id, created_by) REFERENCES organization_members,
  FOREIGN KEY (organization_id, verified_by) REFERENCES organization_members
);
CREATE INDEX safety_workplace_idx ON safety_reports (organization_id, workplace_id, id DESC);
CREATE INDEX quality_workplace_idx ON quality_actions (organization_id, workplace_id, id DESC);

-- An API connection switches to this unprivileged role only for business queries.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'buray_portal_scoped') THEN
    CREATE ROLE buray_portal_scoped NOLOGIN;
  END IF;
  EXECUTE format('GRANT buray_portal_scoped TO %I', current_user);
END $$;
GRANT USAGE ON SCHEMA public TO buray_portal_scoped;
GRANT SELECT ON organizations, users, sessions TO buray_portal_scoped;
GRANT DELETE ON sessions TO buray_portal_scoped;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO buray_portal_scoped;
ALTER TABLE onboardings ADD UNIQUE (organization_id, id);
ALTER TABLE departments ADD UNIQUE (organization_id, id);
ALTER TABLE document_categories ADD UNIQUE (organization_id, id);
ALTER TABLE documents ADD UNIQUE (organization_id, id);
ALTER TABLE attendances ADD UNIQUE (organization_id, id);
ALTER TABLE document_versions ADD UNIQUE (organization_id, document_id, version);
ALTER TABLE leaves ADD FOREIGN KEY (organization_id, "employee_id") REFERENCES employees (organization_id, "id");
ALTER TABLE leaves ADD FOREIGN KEY (organization_id, "requested_by") REFERENCES organization_members;
ALTER TABLE leaves ADD FOREIGN KEY (organization_id, "decided_by") REFERENCES organization_members;
ALTER TABLE onboardings ADD FOREIGN KEY (organization_id, "employee_id") REFERENCES employees (organization_id, "id");
ALTER TABLE onboarding_tasks ADD FOREIGN KEY (organization_id, "onboarding_id") REFERENCES onboardings (organization_id, "id");
ALTER TABLE departments ADD FOREIGN KEY (organization_id, "parent_id") REFERENCES departments (organization_id, "id");
ALTER TABLE employees ADD FOREIGN KEY (organization_id, "department_id") REFERENCES departments (organization_id, "id");
ALTER TABLE documents ADD FOREIGN KEY (organization_id, "owner_id") REFERENCES organization_members;
ALTER TABLE documents ADD FOREIGN KEY (organization_id, "department_id") REFERENCES departments (organization_id, "id");
ALTER TABLE document_versions ADD FOREIGN KEY (organization_id, "document_id") REFERENCES documents (organization_id, "id");
ALTER TABLE document_versions ADD FOREIGN KEY (organization_id, "category_id") REFERENCES document_categories (organization_id, "id");
ALTER TABLE document_versions ADD FOREIGN KEY (organization_id, "author_id") REFERENCES organization_members;
ALTER TABLE document_versions ADD FOREIGN KEY (organization_id, "submitted_by") REFERENCES organization_members;
ALTER TABLE document_versions ADD FOREIGN KEY (organization_id, "decided_by") REFERENCES organization_members;
ALTER TABLE attendance_allocations ADD FOREIGN KEY (organization_id, "attendance_id") REFERENCES attendances (organization_id, "id");
ALTER TABLE employee_assignments ADD FOREIGN KEY (organization_id, "employee_id") REFERENCES employees (organization_id, "id");
ALTER TABLE employee_assignments ADD FOREIGN KEY (organization_id, "entered_by") REFERENCES organization_members;
ALTER TABLE employee_assignments ADD FOREIGN KEY (organization_id, "closed_by") REFERENCES organization_members;
ALTER TABLE attendances ADD FOREIGN KEY (organization_id, "employee_id") REFERENCES employees (organization_id, "id");
ALTER TABLE attendances ADD FOREIGN KEY (organization_id, "updated_by") REFERENCES organization_members;
ALTER TABLE hr_blacklist ADD FOREIGN KEY (organization_id, "entered_by") REFERENCES organization_members;
ALTER TABLE hr_blacklist ADD FOREIGN KEY (organization_id, "lifted_by") REFERENCES organization_members;
ALTER TABLE sgk_checks ADD FOREIGN KEY (organization_id, "employee_id") REFERENCES employees (organization_id, "id");
ALTER TABLE sgk_checks ADD FOREIGN KEY (organization_id, "entered_by") REFERENCES organization_members;
ALTER TABLE document_deliveries ADD FOREIGN KEY (organization_id, "recipient_id") REFERENCES organization_members;
ALTER TABLE document_deliveries ADD FOREIGN KEY (organization_id, "sender_id") REFERENCES organization_members;
ALTER TABLE document_deliveries ADD FOREIGN KEY (organization_id, "document_id","version") REFERENCES document_versions (organization_id, "document_id","version");
ALTER TABLE online_archive ADD FOREIGN KEY (organization_id, "category_id") REFERENCES document_categories (organization_id, "id");
ALTER TABLE online_archive ADD FOREIGN KEY (organization_id, "owner_id") REFERENCES organization_members;
ALTER TABLE online_archive ADD FOREIGN KEY (organization_id, "department_id") REFERENCES departments (organization_id, "id");
ALTER TABLE document_signatures ADD FOREIGN KEY (organization_id, "recorded_by") REFERENCES organization_members;
ALTER TABLE document_signatures ADD FOREIGN KEY (organization_id, "document_id","version") REFERENCES document_versions (organization_id, "document_id","version");

DO $$ DECLARE tbl text; BEGIN
  FOREACH tbl IN ARRAY ARRAY['leaves', 'onboardings', 'onboarding_tasks', 'departments', 'employees', 'document_categories', 'documents', 'document_versions', 'attendance_allocations', 'employee_assignments', 'attendances', 'hr_blacklist', 'sgk_checks', 'document_deliveries', 'online_archive', 'document_signatures', 'workplaces', 'organization_members', 'workplace_members', 'safety_reports', 'quality_actions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('CREATE POLICY organization_scope ON %I TO buray_portal_scoped USING (organization_id = current_setting(''portal.organization'')::integer)', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO buray_portal_scoped', tbl);
  END LOOP;
END $$;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY member_directory ON users TO buray_portal_scoped USING
  (EXISTS (SELECT FROM organization_members m WHERE m.user_id = users.id));
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY current_organization ON organizations TO buray_portal_scoped USING (id = current_setting('portal.organization')::integer);
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY organization_sessions ON sessions TO buray_portal_scoped USING
  (EXISTS (SELECT FROM organization_members m WHERE m.user_id = sessions.user_id));
